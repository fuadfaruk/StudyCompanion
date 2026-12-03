import { and, eq, gte, ne } from "drizzle-orm";
import { randomId } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import {
  conceptState,
  concepts,
  events,
  items,
  profile,
  resources,
  runItems,
  runs,
  topics,
  type JsonRecord,
  type ProfileRow,
  type RunItemRow,
  type RunRow,
} from "@/lib/db/schema";
import { gradeResponses } from "@/lib/ai/tasks/grader";
import { writeCoachNote, type CoachNote } from "@/lib/ai/tasks/coach";
import { resolveResourceSuggestions } from "@/lib/ai/tasks/resources";
import { assertBudget, estimateCostCents } from "@/lib/ai/cost";
import { assertAiActive, isAiHalted } from "@/lib/ai/control";
import { AiHaltedError } from "@/lib/ai/retry";
import { gradeDeterministic, isAnswered } from "@/lib/grade/deterministic";
import {
  abilityUpdate,
  masteryFromAbility,
  updateBrier,
} from "@/lib/scheduler/elo";
import { nextLeitner } from "@/lib/scheduler/srs";
import { timeSignals } from "@/lib/scheduler/time";
import { runXp } from "@/lib/gamification/xp";
import { levelFromXp, levelProgress } from "@/lib/gamification/levels";
import { localDateKey, updateStreak } from "@/lib/gamification/streak";
import { evaluateBadges, BADGES } from "@/lib/gamification/badges";
import { bossStatus } from "@/lib/gamification/boss";
import { debugLog } from "@/lib/debug/server";
import { createRun } from "./create";

export type SubmitOptions = { miniGamePoints?: number };

export type SubmitSummary = {
  runId: string;
  status: string;
  score: number;
  maxScore: number;
  xpAwarded: number;
  level: number;
  levelProgress: number;
  toNextLevel: number;
  streak: number;
  freezeUsed: boolean;
  freezeEarned: boolean;
  newBadges: Array<{ id: string; label: string; description: string }>;
  coach: CoachNote;
  missed: number;
  repairAvailable: boolean;
  bossReady: boolean;
  bossReason: string | null;
  calibrationWave1: boolean;
  nextRunId: string | null;
};

function fallbackCoach(input: {
  topicTitle: string;
  items: Array<{ concept: string; grade: number | null }>;
}): CoachNote {
  const weak = input.items
    .filter((item) => (item.grade ?? 0) < 2)
    .map((item) => item.concept);
  const strong = input.items
    .filter((item) => (item.grade ?? 0) >= 2)
    .map((item) => item.concept);
  const unique = (values: string[]) => [...new Set(values)];
  const weakList = unique(weak);
  const strongList = unique(strong);
  return {
    clicked:
      strongList.length > 0
        ? `You were solid on ${strongList.slice(0, 2).join(" and ")}.`
        : "You completed the run and gave yourself real evidence to work from.",
    shaky:
      weakList.length > 0
        ? `The shakier ground was ${weakList.slice(0, 2).join(" and ")}. That is the useful part.`
        : "Nothing looked badly off in this run.",
    next_focus:
      weakList.length > 0
        ? `Next, revisit ${weakList[0]} with a short related drill, then retry a mixed run.`
        : "Keep the mix going and push the difficulty slightly higher next time.",
    search_queries: weakList.slice(0, 3).map((concept) => `${input.topicTitle} ${concept}`),
  };
}

function gradedCorrect(grade: number | null): boolean {
  return (grade ?? 0) >= 2;
}

export async function submitRun(runId: string, options: SubmitOptions = {}): Promise<SubmitSummary> {
  const db = getDb();
  const run = db.select().from(runs).where(eq(runs.id, runId)).get();
  if (!run) throw new Error("Run not found.");
  if (run.status === "complete") {
    return buildSummary(run);
  }
  if (run.status === "abandoned") throw new Error("This run was abandoned. Start a new one.");

  const rows = db
    .select({ runItem: runItems, item: items, concept: concepts })
    .from(runItems)
    .innerJoin(items, eq(runItems.item_id, items.id))
    .innerJoin(concepts, eq(items.concept_id, concepts.id))
    .where(eq(runItems.run_id, runId))
    .all();
  if (rows.length === 0) throw new Error("This run has no items.");

  debugLog({
    scope: "run",
    event: "submit.start",
    message: `Submitting ${run.kind} run ${run.id}`,
    data: {
      runId: run.id,
      topicId: run.topic_id,
      kind: run.kind,
      status: run.status,
      itemCount: rows.length,
      miniGamePoints: options.miniGamePoints ?? 0,
    },
  });

  const now = Date.now();
  const topic = db.select().from(topics).where(eq(topics.id, run.topic_id)).get();
  const claim = db
    .update(runs)
    .set({ status: "grading", submitted_at: now, error: null })
    .where(and(eq(runs.id, runId), ne(runs.status, "grading"), ne(runs.status, "complete")))
    .run();
  if (claim.changes === 0) {
    const latest = db.select().from(runs).where(eq(runs.id, runId)).get();
    if (latest?.status === "complete") return buildSummary(latest);
    throw new Error("This run is already being graded. Wait for it to finish before retrying.");
  }

  debugLog({
    scope: "run",
    event: "submit.claimed",
    message: `Run ${run.id} claimed for grading`,
    data: { runId: run.id, kind: run.kind },
  });

  try {
    const aiRows: typeof rows = [];
    for (const row of rows) {
      // A stopped grading pass may have finished some batches already. Keep those
      // grades so a retry only pays for the remaining items.
      if (row.runItem.grade !== null) continue;
      const auto = gradeDeterministic(row.item, row.runItem.answer_json ?? null, row.runItem.given_up);
      if (auto.auto) {
        db.update(runItems)
          .set({
            grade: auto.grade,
            grade_detail_json: auto.detail,
            feedback_text: null,
          })
          .where(eq(runItems.id, row.runItem.id))
          .run();
      } else if (
        row.runItem.given_up ||
        !isAnswered(row.item, row.runItem.answer_json ?? null)
      ) {
        db.update(runItems)
          .set({
            grade: 0,
            grade_detail_json: { reason: row.runItem.given_up ? "given up" : "blank" },
            feedback_text: row.runItem.given_up
              ? "Skipped. The explanation is still worth reading."
              : "No answer was submitted for this item.",
          })
          .where(eq(runItems.id, row.runItem.id))
          .run();
      } else {
        aiRows.push(row);
      }
    }

    debugLog({
      scope: "run",
      event: "submit.grading_plan",
      message: `${rows.length - aiRows.length} deterministic, ${aiRows.length} AI-graded item(s)`,
      data: {
        runId: run.id,
        total: rows.length,
        deterministic: rows.length - aiRows.length,
        ai: aiRows.length,
      },
    });

    for (let offset = 0; offset < aiRows.length; offset += 3) {
      assertAiActive();
      const batch = aiRows.slice(offset, offset + 3);
      assertBudget(estimateCostCents(2500, batch.length * 500), "AI grading");
      debugLog({
        scope: "run",
        event: "submit.grading_batch",
        message: `Grading batch ${Math.floor(offset / 3) + 1} (${batch.length} items)`,
        data: {
          runId: run.id,
          items: batch.map((row) => ({
            runItemId: row.runItem.id,
            kind: row.item.kind,
            difficulty: row.item.difficulty,
          })),
        },
      });
      const grades = await gradeResponses({
        topicTitle: topic?.title ?? "this topic",
        items: batch.map((row) => {
          const reference = row.item.answer_key_json?.reference;
          return {
            item_id: row.runItem.id,
            stem: row.item.stem,
            kind: row.item.kind,
            rubric: row.item.rubric_json,
            reference: typeof reference === "string" ? reference : undefined,
            answer: row.runItem.answer_json,
            confidence: row.runItem.confidence,
            given_up: row.runItem.given_up,
          };
        }),
      });
      const byId = new Map(grades.map((grade) => [grade.item_id, grade]));
      for (const row of batch) {
        const grade = byId.get(row.runItem.id);
        if (!grade) throw new Error("AI grading omitted one of the submitted items.");
        db.update(runItems)
          .set({
            grade: grade.grade,
            grade_detail_json: {
              criteria: grade.criteria,
              misconceptions: grade.misconceptions,
            },
            feedback_text: grade.feedback,
          })
          .where(eq(runItems.id, row.runItem.id))
          .run();
      }
    }

    const finalRows = db
      .select({ runItem: runItems, item: items, concept: concepts })
      .from(runItems)
      .innerJoin(items, eq(runItems.item_id, items.id))
      .innerJoin(concepts, eq(items.concept_id, concepts.id))
      .where(eq(runItems.run_id, runId))
      .all();
    if (finalRows.some((row) => row.runItem.grade === null)) {
      throw new Error("One or more items were not graded.");
    }
    debugLog({
      scope: "run",
      event: "submit.graded",
      message: `All ${finalRows.length} item(s) graded`,
      data: {
        runId: run.id,
        grades: finalRows.map((row) => ({
          runItemId: row.runItem.id,
          concept: row.concept.name,
          kind: row.item.kind,
          difficulty: row.item.difficulty,
          grade: row.runItem.grade,
        })),
      },
    });

    const score = finalRows.reduce((sum, row) => sum + (row.runItem.grade ?? 0), 0);
    const maxScore = finalRows.length * 3;
    const correctCount = finalRows.filter((row) => gradedCorrect(row.runItem.grade)).length;
    const perfect = finalRows.every((row) => (row.runItem.grade ?? 0) === 3);
    const missed = finalRows.length - correctCount;

    const profileRow = db.select().from(profile).where(eq(profile.id, 1)).get() ?? ensureProfile();

    for (const row of finalRows) {
      updateConceptFromResult(row, now);
    }

    const calibrationWaveOne = run.kind === "calibration_1";
    const gamePoints = Math.max(0, Math.min(15, Math.floor(options.miniGamePoints ?? 0)));
    const xpAwarded = calibrationWaveOne
      ? 0
      : runXp({
          correctCount,
          correctDifficulties: finalRows
            .filter((row) => gradedCorrect(row.runItem.grade))
            .map((row) => row.item.difficulty),
          hintFree: finalRows.every((row) => !row.runItem.hint_used),
          bossClear: run.kind === "boss",
          miniGamePoints: gamePoints,
        });

    const streak = updateStreak({
      current: profileRow.streak_current,
      best: profileRow.streak_best,
      freezes: profileRow.freezes,
      lastRunDate: profileRow.last_run_date,
      dateKey: localDateKey(new Date(now)),
    });
    const newXp = profileRow.xp + xpAwarded;
    const newLevel = levelFromXp(newXp);
    const levelUp = newLevel > profileRow.level;

    const codingHighGradeCount = db
      .select({ runItem: runItems, item: items })
      .from(runItems)
      .innerJoin(items, eq(runItems.item_id, items.id))
      .innerJoin(runs, eq(runItems.run_id, runs.id))
      .where(and(eq(items.kind, "coding"), gte(runItems.grade, 2)))
      .all().length;
    const allStates = db.select().from(conceptState).all();
    const masteredCount = allStates.filter((state) => state.mastery >= 0.7).length;
    const completedRuns = db.select().from(runs).where(eq(runs.status, "complete")).all();
    const bossCount =
      db
        .select()
        .from(runs)
        .where(and(eq(runs.status, "complete"), eq(runs.kind, "boss")))
        .all().length + (run.kind === "boss" ? 1 : 0);
    const runCount = completedRuns.length + 1;

    const newBadges = calibrationWaveOne
      ? []
      : evaluateBadges({
          runCount,
          bossCount,
          streakCurrent: streak.current,
          masteredCount,
          codingHighGradeCount,
          perfectRun: perfect,
          comeback: streak.comeback,
          existing: profileRow.badges_json,
        });

    const badgeRows = newBadges.map((id) => ({
      id,
      label: BADGES[id]?.label ?? id,
      description: BADGES[id]?.description ?? "",
    }));

    db.update(profile)
      .set({
        xp: newXp,
        level: newLevel,
        streak_current: streak.current,
        streak_best: streak.best,
        freezes: streak.freezes,
        last_run_date: streak.lastRunDate,
        total_minutes:
          profileRow.total_minutes +
          Math.round(finalRows.reduce((sum, row) => sum + row.runItem.elapsed_ms, 0) / 60_000),
        badges_json: [...profileRow.badges_json, ...newBadges],
      })
      .where(eq(profile.id, 1))
      .run();

    db.insert(events)
      .values({
        id: randomId("evt_"),
        type: "run_completed",
        payload_json: {
          run_id: run.id,
          topic_id: run.topic_id,
          kind: run.kind,
          score,
          max_score: maxScore,
          xp: xpAwarded,
          correct: correctCount,
          items: finalRows.length,
        },
        created_at: now,
      })
      .run();

    if (levelUp) {
      db.insert(events)
        .values({
          id: randomId("evt_"),
          type: "level_up",
          payload_json: { from: profileRow.level, to: newLevel, xp: newXp },
          created_at: now,
        })
        .run();
    }
    for (const badge of badgeRows) {
      db.insert(events)
        .values({
          id: randomId("evt_"),
          type: "badge",
          payload_json: { ...badge, run_id: run.id },
          created_at: now,
        })
        .run();
    }
    if (streak.freezeUsed) {
      db.insert(events)
        .values({
          id: randomId("evt_"),
          type: "freeze",
          payload_json: { used: true, streak: streak.current, run_id: run.id },
          created_at: now,
        })
        .run();
    }

    const evidence = finalRows.map((row) => ({
      concept: row.concept.name,
      kind: row.item.kind,
      grade: row.runItem.grade,
      confidence: row.runItem.confidence,
      givenUp: row.runItem.given_up,
      hintUsed: row.runItem.hint_used,
      timeRatio:
        row.item.est_seconds > 0 ? row.runItem.elapsed_ms / (row.item.est_seconds * 1000) : 1,
      feedback: row.runItem.feedback_text,
      misconceptions: Array.isArray(row.runItem.grade_detail_json?.misconceptions)
        ? (row.runItem.grade_detail_json?.misconceptions as string[])
        : [],
    }));

    let coach: CoachNote;
    if (run.kind === "calibration_1") {
      coach = {
        clicked: "Calibration wave one is complete.",
        shaky: "Wave two will target the gaps.",
        next_focus: "Finish the second wave to set your starting map.",
        search_queries: [],
      };
    } else {
      try {
        coach = await writeCoachNote({
          topicTitle: topic?.title ?? "this topic",
          score,
          maxScore,
          items: evidence,
        });
      } catch {
        coach = fallbackCoach({
          topicTitle: topic?.title ?? "this topic",
          items: evidence.map((entry) => ({ concept: entry.concept, grade: entry.grade })),
        });
      }
    }

    if (run.kind !== "calibration_1") {
      await storeResources({
        topicId: run.topic_id,
        topicTitle: topic?.title ?? "this topic",
        coach,
        finalRows,
        now,
      });
    }

    db.update(runs)
      .set({
        status: "complete",
        score,
        max_score: maxScore,
        xp_awarded: xpAwarded,
        mini_game_points: gamePoints,
        coach_json: coach as unknown as JsonRecord,
        completed_at: now,
        error: null,
      })
      .where(eq(runs.id, run.id))
      .run();

    let nextRunId: string | null = null;
    if (run.kind === "calibration_1") {
      debugLog({
        scope: "run",
        event: "calibration.wave2.create",
        message: "Wave 1 complete; creating calibration wave 2",
        data: { runId: run.id, topicId: run.topic_id },
      });
      const wave2 = createRun({
        topicId: run.topic_id,
        kind: "calibration_2",
        sourceRunId: run.id,
      });
      nextRunId = wave2.id;
      debugLog({
        scope: "run",
        event: "calibration.wave2.created",
        message: `Calibration wave 2 created: ${wave2.id}`,
        data: { runId: run.id, nextRunId: wave2.id },
      });
    }

    debugLog({
      scope: "run",
      event: "submit.complete",
      message: `Run ${run.id} complete`,
      data: {
        runId: run.id,
        kind: run.kind,
        score,
        maxScore,
        correctCount,
        xpAwarded,
        nextRunId,
      },
    });

    const refreshed = db.select().from(runs).where(eq(runs.id, run.id)).get()!;
    const summary = buildSummary(refreshed, {
      newBadges: badgeRows,
      freezeUsed: streak.freezeUsed,
      freezeEarned: streak.freezeEarned,
      streak: streak.current,
      nextRunId,
      coach,
      missed,
    });
    return summary;
  } catch (error) {
    const halted = error instanceof AiHaltedError || isAiHalted();
    const message = error instanceof Error ? error.message : "Grading failed.";
    debugLog({
      level: "error",
      scope: "run",
      event: "submit.error",
      message: `Run ${run.id} grading failed`,
      error,
      data: { runId: run.id, kind: run.kind, halted },
    });
    db.update(runs)
      .set({
        status: "failed",
        error: halted
          ? "Stopped. Graded items were kept; retry grading to finish the rest."
          : `Grading failed: ${message}. Your answers are saved; retry grading from the results screen.`,
      })
      .where(eq(runs.id, runId))
      .run();
    throw error;
  }
}

function ensureProfile(): ProfileRow {
  const db = getDb();
  db.insert(profile)
    .values({
      id: 1,
      xp: 0,
      level: 1,
      streak_current: 0,
      streak_best: 0,
      freezes: 0,
      total_minutes: 0,
      badges_json: [],
    })
    .onConflictDoNothing()
    .run();
  return db.select().from(profile).where(eq(profile.id, 1)).get()!;
}

function updateConceptFromResult(
  row: { runItem: RunItemRow; item: typeof items.$inferSelect; concept: typeof concepts.$inferSelect },
  now: number,
): void {
  const db = getDb();
  const state = db.select().from(conceptState).where(eq(conceptState.concept_id, row.item.concept_id)).get();
  if (!state) return;
  const grade = row.runItem.grade ?? 0;
  const correct = grade >= 2;
  const observed = Math.max(0, Math.min(1, grade / 3));
  const newAbility = abilityUpdate({
    ability: state.ability,
    difficulty: row.item.difficulty,
    observed,
    confidence: row.runItem.confidence,
    correct,
  });
  const mastery = masteryFromAbility(newAbility);
  const ratio = row.item.est_seconds > 0 ? row.runItem.elapsed_ms / (row.item.est_seconds * 1000) : 1;
  const signals = timeSignals({
    elapsedMs: row.runItem.elapsed_ms,
    estSeconds: row.item.est_seconds,
    correct,
    recentResults: [],
    sameConceptMisses: correct ? 0 : 1,
  });
  const attempts = state.attempts + 1;
  const correctCount = state.correct + (correct ? 1 : 0);
  const avgRatio = state.attempts > 0 ? (state.avg_time_ratio * state.attempts + ratio) / attempts : ratio;
  const brier = updateBrier(state.confidence_brier, state.attempts, row.runItem.confidence, correct);
  const leitner = nextLeitner({ box: state.leitner_box, grade, now });
  const misconceptions = Array.isArray(row.runItem.grade_detail_json?.misconceptions)
    ? (row.runItem.grade_detail_json?.misconceptions as string[])
    : [];
  const mergedMisconceptions = [...new Set([...state.misconception_tags_json, ...misconceptions])].slice(0, 12);
  let status = "learning";
  if (mastery >= 0.7) status = "strong";
  else if (grade <= 1 || (attempts >= 2 && correctCount / attempts < 0.5) || signals.guess) status = "weak";

  db.update(conceptState)
    .set({
      ability: newAbility,
      mastery,
      attempts,
      correct: correctCount,
      avg_time_ratio: avgRatio,
      confidence_brier: brier,
      leitner_box: leitner.box,
      review_due_at: leitner.dueAt,
      last_practiced_at: now,
      misconception_tags_json: mergedMisconceptions,
      status,
    })
    .where(eq(conceptState.concept_id, row.item.concept_id))
    .run();
}

async function storeResources(input: {
  topicId: string;
  topicTitle: string;
  coach: CoachNote;
  finalRows: Array<{ runItem: RunItemRow; item: typeof items.$inferSelect; concept: typeof concepts.$inferSelect }>;
  now: number;
}): Promise<void> {
  if (isAiHalted()) return;
  const db = getDb();
  const weak = input.finalRows
    .filter((row) => (row.runItem.grade ?? 0) < 2)
    .map((row) => row.concept);
  const unique = new Map(weak.map((concept) => [concept.id, concept]));
  if (unique.size === 0) return;
  const conceptsToFetch = [...unique.values()].slice(0, 2);
  const cachedCutoff = input.now - 14 * 86_400_000;
  const needsFetch = conceptsToFetch.filter((concept) => {
    const cached = db
      .select()
      .from(resources)
      .where(and(eq(resources.concept_id, concept.id), gte(resources.fetched_at, cachedCutoff)))
      .all();
    return cached.length === 0;
  });
  if (needsFetch.length === 0) return;
  try {
    const suggestions = await resolveResourceSuggestions({
      topicTitle: input.topicTitle,
      concepts: needsFetch.map((concept) => ({
        id: concept.id,
        name: concept.name,
        description: concept.description,
      })),
      queries: input.coach.search_queries,
    });
    for (const suggestion of suggestions) {
      const concept = needsFetch.find(
        (candidate) => candidate.name.toLowerCase() === suggestion.concept_name.toLowerCase(),
      );
      if (!concept) continue;
      db.insert(resources)
        .values({
          id: randomId("res_"),
          topic_id: input.topicId,
          concept_id: concept.id,
          url: suggestion.url,
          title: suggestion.title,
          domain: suggestion.domain,
          snippet: suggestion.snippet,
          source: suggestion.source,
          saved: false,
          rating: null,
          fetched_at: input.now,
        })
        .run();
    }
  } catch {
    return;
  }
}

function buildSummary(
  run: RunRow,
  overrides: {
    newBadges?: Array<{ id: string; label: string; description: string }>;
    freezeUsed?: boolean;
    freezeEarned?: boolean;
    streak?: number;
    nextRunId?: string | null;
    coach?: CoachNote;
    missed?: number;
  } = {},
): SubmitSummary {
  const db = getDb();
  const profileRow = db.select().from(profile).where(eq(profile.id, 1)).get();
  const progress = levelProgress(profileRow?.xp ?? 0);
  const rows = db
    .select({ runItem: runItems, item: items })
    .from(runItems)
    .innerJoin(items, eq(runItems.item_id, items.id))
    .where(eq(runItems.run_id, run.id))
    .all();
  const missed = overrides.missed ?? rows.filter((row) => (row.runItem.grade ?? 0) < 2).length;
  const allStates = db.select().from(conceptState).all();
  const completedRuns = db.select().from(runs).where(eq(runs.status, "complete")).all();
  const boss = bossStatus({
    completedRunsSinceBoss: runsSinceLastBoss(completedRuns),
    masteredCount: allStates.filter((state) => state.mastery >= 0.7).length,
    bossCount: completedRuns.filter((completed) => completed.kind === "boss").length,
  });
  const coach =
    overrides.coach ??
    (run.coach_json as unknown as CoachNote | null) ?? {
      clicked: "",
      shaky: "",
      next_focus: "",
      search_queries: [],
    };
  return {
    runId: run.id,
    status: run.status,
    score: run.score ?? 0,
    maxScore: run.max_score ?? 0,
    xpAwarded: run.xp_awarded,
    level: progress.level,
    levelProgress: progress.progress,
    toNextLevel: progress.toNext,
    streak: overrides.streak ?? profileRow?.streak_current ?? 0,
    freezeUsed: overrides.freezeUsed ?? false,
    freezeEarned: overrides.freezeEarned ?? false,
    newBadges: overrides.newBadges ?? [],
    coach,
    missed,
    repairAvailable: missed > 0,
    bossReady: boss.ready,
    bossReason: boss.reason,
    calibrationWave1: run.kind === "calibration_1",
    nextRunId: overrides.nextRunId ?? null,
  };
}

export function runsSinceLastBoss(allRuns: RunRow[]): number {
  const completed = allRuns
    .filter((run) => run.completed_at != null)
    .sort((a, b) => (a.completed_at ?? 0) - (b.completed_at ?? 0));
  const lastBossIndex = completed.map((run) => run.kind).lastIndexOf("boss");
  const slice = lastBossIndex >= 0 ? completed.slice(lastBossIndex + 1) : completed;
  return slice.filter((run) => run.kind !== "calibration_1" && run.kind !== "calibration_2").length;
}

export function getRunBadges(runId: string): Array<{ id: string; label: string; description: string }> {
  const db = getDb();
  return db
    .select()
    .from(events)
    .where(eq(events.type, "badge"))
    .all()
    .filter((event) => event.payload_json?.run_id === runId)
    .map((event) => ({
      id: String(event.payload_json?.id ?? ""),
      label: String(event.payload_json?.label ?? ""),
      description: String(event.payload_json?.description ?? ""),
    }));
}

export function retryGrading(runId: string, options: SubmitOptions = {}): Promise<SubmitSummary> {
  return submitRun(runId, options);
}
