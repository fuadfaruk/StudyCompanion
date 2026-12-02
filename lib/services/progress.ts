import { desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  conceptEdges,
  conceptState,
  concepts,
  profile,
  runs,
  topics,
} from "@/lib/db/schema";
import { levelProgress } from "@/lib/gamification/levels";
import { BADGES } from "@/lib/gamification/badges";
import { displayStreak, localDateKey } from "@/lib/gamification/streak";
import { bossStatus } from "@/lib/gamification/boss";
import { runsSinceLastBoss } from "@/lib/runs/submit";

export type ProgressData = {
  generatedAt: number;
  profile: {
    xp: number;
    level: number;
    levelProgress: number;
    toNext: number;
    streakCurrent: number;
    streakBest: number;
    freezes: number;
    totalMinutes: number;
    badges: Array<{ id: string; label: string; description: string }>;
  };
  activeTopic: { id: string; title: string; scopeSummary: string } | null;
  topics: Array<{ id: string; title: string; status: string; conceptCount: number; masteredCount: number }>;
  concepts: Array<{
    id: string;
    topicId: string;
    name: string;
    description: string;
    difficultyBand: number;
    origin: string;
    ability: number;
    mastery: number;
    attempts: number;
    correct: number;
    accuracy: number;
    timeRatio: number;
    confidenceBrier: number;
    leitnerBox: number;
    reviewDueAt: number | null;
    status: string;
    misconceptions: string[];
  }>;
  edges: Array<{ from: string; to: string; kind: string }>;
  history: Array<{
    id: string;
    kind: string;
    score: number;
    maxScore: number;
    xp: number;
    completedAt: number | null;
    topicTitle: string;
  }>;
  heatmap: Array<{ date: string; count: number }>;
  boss: ReturnType<typeof bossStatus>;
  personalBests: { bestScoreRatio: number; bestRunLabel: string | null };
};

export function getProgressData(): ProgressData {
  const db = getDb();
  const profileRow = db.select().from(profile).where(eq(profile.id, 1)).get();
  const level = levelProgress(profileRow?.xp ?? 0);
  const topicRows = db.select().from(topics).all();
  const activeTopic = topicRows.find((topic) => topic.status === "active") ?? null;
  const conceptRows = db.select().from(concepts).all();
  const states = db.select().from(conceptState).all();
  const stateMap = new Map(states.map((state) => [state.concept_id, state]));
  const edgeRows = db.select().from(conceptEdges).all();
  const runRows = db
    .select()
    .from(runs)
    .where(eq(runs.status, "complete"))
    .orderBy(desc(runs.completed_at))
    .all();
  const topicMap = new Map(topicRows.map((topic) => [topic.id, topic]));
  const heatCounts = new Map<string, number>();
  for (const run of runRows) {
    if (!run.completed_at) continue;
    const key = localDateKey(new Date(run.completed_at));
    heatCounts.set(key, (heatCounts.get(key) ?? 0) + 1);
  }
  const heatmap: Array<{ date: string; count: number }> = [];
  const today = new Date();
  for (let offset = 89; offset >= 0; offset -= 1) {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
    const key = localDateKey(date);
    heatmap.push({ date: key, count: heatCounts.get(key) ?? 0 });
  }
  const ratios = runRows.filter(
    (run) => run.kind !== "calibration_1" && run.max_score && run.max_score > 0,
  );
  const best = ratios.sort((a, b) => (b.score ?? 0) / b.max_score! - (a.score ?? 0) / a.max_score!)[0];
  const masteredCount = states.filter((state) => state.mastery >= 0.7).length;
  const streak = displayStreak({
    current: profileRow?.streak_current ?? 0,
    freezes: profileRow?.freezes ?? 0,
    lastRunDate: profileRow?.last_run_date ?? null,
    dateKey: localDateKey(),
  });

  return {
    generatedAt: Date.now(),
    profile: {
      xp: profileRow?.xp ?? 0,
      level: level.level,
      levelProgress: level.progress,
      toNext: level.toNext,
      streakCurrent: streak.current,
      streakBest: profileRow?.streak_best ?? 0,
      freezes: profileRow?.freezes ?? 0,
      totalMinutes: profileRow?.total_minutes ?? 0,
      badges: (profileRow?.badges_json ?? []).map((id) => ({
        id,
        label: BADGES[id]?.label ?? id,
        description: BADGES[id]?.description ?? "",
      })),
    },
    activeTopic: activeTopic
      ? { id: activeTopic.id, title: activeTopic.title, scopeSummary: activeTopic.scope_summary }
      : null,
    topics: topicRows.map((topic) => {
      const topicConcepts = conceptRows.filter((concept) => concept.topic_id === topic.id);
      return {
        id: topic.id,
        title: topic.title,
        status: topic.status,
        conceptCount: topicConcepts.length,
        masteredCount: topicConcepts.filter((concept) => (stateMap.get(concept.id)?.mastery ?? 0) >= 0.7).length,
      };
    }),
    concepts: conceptRows.map((concept) => {
      const state = stateMap.get(concept.id);
      const attempts = state?.attempts ?? 0;
      const correct = state?.correct ?? 0;
      return {
        id: concept.id,
        topicId: concept.topic_id,
        name: concept.name,
        description: concept.description,
        difficultyBand: concept.difficulty_band,
        origin: concept.origin,
        ability: state?.ability ?? 1000,
        mastery: state?.mastery ?? 0,
        attempts,
        correct,
        accuracy: attempts > 0 ? correct / attempts : 0,
        timeRatio: state?.avg_time_ratio ?? 1,
        confidenceBrier: state?.confidence_brier ?? 0,
        leitnerBox: state?.leitner_box ?? 1,
        reviewDueAt: state?.review_due_at ?? null,
        status: state?.status ?? "unseen",
        misconceptions: state?.misconception_tags_json ?? [],
      };
    }),
    edges: edgeRows.map((edge) => ({
      from: edge.from_concept_id,
      to: edge.to_concept_id,
      kind: edge.kind,
    })),
    history: runRows
      .filter((run) => run.kind !== "calibration_1")
      .slice(0, 30)
      .map((run) => ({
        id: run.id,
        kind: run.kind,
        score: run.score ?? 0,
        maxScore: run.max_score ?? 0,
        xp: run.xp_awarded,
        completedAt: run.completed_at,
        topicTitle: topicMap.get(run.topic_id)?.title ?? "",
      })),
    heatmap,
    boss: bossStatus({
      completedRunsSinceBoss: runsSinceLastBoss(runRows),
      masteredCount,
      bossCount: runRows.filter((run) => run.kind === "boss").length,
    }),
    personalBests: {
      bestScoreRatio: best && best.max_score ? (best.score ?? 0) / best.max_score : 0,
      bestRunLabel: best ? `${best.kind} · ${best.score}/${best.max_score}` : null,
    },
  };
}
