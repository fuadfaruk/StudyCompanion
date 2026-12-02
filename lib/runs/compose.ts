import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  conceptEdges,
  conceptState,
  concepts,
  items,
  runItems,
  runs,
  type CompositionSlot,
  type ConceptRow,
  type ConceptStateRow,
  type ItemRow,
  type RunKind,
  type TopicRow,
} from "@/lib/db/schema";
import { pickTargetDifficulty } from "@/lib/scheduler/elo";
import { isDue } from "@/lib/scheduler/srs";

type ConceptWithState = ConceptRow & { state: ConceptStateRow };

const CODING_TOPIC = /(javascript|typescript|\bjs\b|\bts\b|python|react|node|web|software|programming|algorithm|data structure|backend|frontend|api|sql|database|system design|computer science|rust|java|go\b)/i;

export function codingLanguagesForTopic(topic: TopicRow): string[] {
  return CODING_TOPIC.test(`${topic.title} ${topic.scope_summary}`) ? ["js", "ts", "python"] : [];
}

function shuffle<T>(values: T[]): T[] {
  const output = [...values];
  for (let i = output.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [output[i], output[j]] = [output[j], output[i]];
  }
  return output;
}

function separateConcepts(slots: CompositionSlot[]): CompositionSlot[] {
  const buckets = new Map<string, CompositionSlot[]>();
  for (const slot of slots) {
    const bucket = buckets.get(slot.concept_id) ?? [];
    bucket.push(slot);
    buckets.set(slot.concept_id, bucket);
  }
  const output: CompositionSlot[] = [];
  let previous: string | null = null;
  while (output.length < slots.length) {
    const candidates = [...buckets.entries()]
      .filter(([, bucket]) => bucket.length > 0 && bucket[0].concept_id !== previous)
      .sort((a, b) => b[1].length - a[1].length);
    const fallback = [...buckets.entries()]
      .filter(([, bucket]) => bucket.length > 0)
      .sort((a, b) => b[1].length - a[1].length);
    const chosen = (candidates[0] ?? fallback[0])?.[1];
    if (!chosen || chosen.length === 0) break;
    const next = chosen.shift();
    if (!next) break;
    output.push(next);
    previous = next.concept_id;
  }
  return output;
}

function cycleAutoKind(index: number): CompositionSlot["kind"] {
  return (["mcq", "short", "numeric", "multi", "ordering"] as const)[index % 5];
}

function targetForBand(band: number): number {
  if (band <= 2) return 1 + Math.round((band - 1) * 0.5);
  if (band === 3) return 3;
  return 4 + Math.min(1, band - 4);
}

function bankItemFor(
  conceptId: string,
  difficulty: number,
  kind: CompositionSlot["kind"] | undefined,
  used: Set<string>,
): ItemRow | null {
  const db = getDb();
  const rows = db
    .select()
    .from(items)
    .where(and(eq(items.concept_id, conceptId), eq(items.verified, true)))
    .all()
    .filter((row) => !used.has(row.id))
    .filter((row) => (kind ? row.kind === kind : true))
    .sort((a, b) => {
      const aDistance = Math.abs(a.difficulty - difficulty);
      const bDistance = Math.abs(b.difficulty - difficulty);
      if (aDistance !== bDistance) return aDistance - bDistance;
      if (a.seen_count !== b.seen_count) return a.seen_count - b.seen_count;
      return (a.last_seen_at ?? 0) - (b.last_seen_at ?? 0);
    });
  return rows[0] ?? null;
}

function attachBankItems(slots: CompositionSlot[]): CompositionSlot[] {
  const used = new Set<string>();
  return slots.map((slot) => {
    const item = bankItemFor(slot.concept_id, slot.difficulty, slot.kind, used);
    if (!item) return slot;
    used.add(item.id);
    return { ...slot, bank_item_id: item.id, kind: item.kind, difficulty: item.difficulty };
  });
}

function loadConcepts(topicId: string): ConceptWithState[] {
  const db = getDb();
  const conceptRows = db.select().from(concepts).where(eq(concepts.topic_id, topicId)).all();
  const states = db.select().from(conceptState).all();
  const stateMap = new Map(states.map((state) => [state.concept_id, state]));
  return conceptRows.map((concept) => ({
    ...concept,
    state:
      stateMap.get(concept.id) ??
      ({
        concept_id: concept.id,
        ability: 1000,
        mastery: 0,
        attempts: 0,
        correct: 0,
        avg_time_ratio: 1,
        confidence_brier: 0,
        leitner_box: 1,
        review_due_at: null,
        last_practiced_at: null,
        misconception_tags_json: [],
        status: "unseen",
      } satisfies ConceptStateRow),
  }));
}

function makeSlot(
  concept: ConceptWithState,
  difficulty: number,
  kind: CompositionSlot["kind"],
  reason: string,
): CompositionSlot {
  return {
    concept_id: concept.id,
    concept_name: concept.name,
    difficulty: Math.max(1, Math.min(5, Math.round(difficulty))),
    kind,
    reason,
  };
}

function weakConcepts(all: ConceptWithState[]): ConceptWithState[] {
  return [...all].sort((a, b) => {
    const aWeak = a.state.status === "weak" ? 0 : 1;
    const bWeak = b.state.status === "weak" ? 0 : 1;
    if (aWeak !== bWeak) return aWeak - bWeak;
    return a.state.ability - b.state.ability;
  });
}

function relatedConcepts(all: ConceptWithState[], topicId: string, concept: ConceptWithState): ConceptWithState[] {
  const db = getDb();
  const edges = db.select().from(conceptEdges).where(eq(conceptEdges.topic_id, topicId)).all();
  const ids = new Set<string>();
  const parents = new Set<string>();
  for (const edge of edges) {
    if (edge.to_concept_id === concept.id) {
      ids.add(edge.from_concept_id);
      parents.add(edge.from_concept_id);
    }
    if (edge.from_concept_id === concept.id) ids.add(edge.to_concept_id);
  }
  for (const edge of edges) {
    if (parents.has(edge.from_concept_id)) ids.add(edge.to_concept_id);
  }
  ids.delete(concept.id);
  return all.filter((candidate) => ids.has(candidate.id));
}

function practicePlan(
  topic: TopicRow,
  all: ConceptWithState[],
  languages: string[],
): CompositionSlot[] {
  const targetSize = 5 + Math.floor(Math.random() * 4);
  const now = Date.now();
  const slots: CompositionSlot[] = [];
  const perConcept = new Map<string, number>();
  const add = (slot: CompositionSlot) => {
    const count = perConcept.get(slot.concept_id) ?? 0;
    if (count >= 2) return false;
    slots.push(slot);
    perConcept.set(slot.concept_id, count + 1);
    return true;
  };

  const due = all
    .filter((concept) => isDue(concept.state.review_due_at, now))
    .sort((a, b) => (a.state.review_due_at ?? 0) - (b.state.review_due_at ?? 0));
  const dueBank = due
    .map((concept) => ({ concept, item: bankItemFor(concept.id, targetForBand(concept.difficulty_band), undefined, new Set()) }))
    .find((entry) => entry.item);
  if (dueBank?.item) {
    add({
      concept_id: dueBank.concept.id,
      concept_name: dueBank.concept.name,
      difficulty: dueBank.item.difficulty,
      kind: dueBank.item.kind,
      reason: "due review",
      bank_item_id: dueBank.item.id,
    });
  } else if (due[0]) {
    add({ ...makeSlot(due[0], targetForBand(due[0].difficulty_band), "mcq", "due review"), difficulty: targetForBand(due[0].difficulty_band) });
  }

  const weak = weakConcepts(all).filter((concept) => concept.id !== due[0]?.id);
  for (const concept of weak.slice(0, 2)) {
    add(makeSlot(concept, targetForBand(concept.difficulty_band) - 0.2, cycleAutoKind(slots.length), "weak concept"));
  }

  const baseWeak = weak[0];
  if (baseWeak && slots.length < targetSize) {
    const related = relatedConcepts(all, topic.id, baseWeak);
    if (related[0]) {
      add(makeSlot(related[0], targetForBand(related[0].difficulty_band), cycleAutoKind(slots.length), "related concept"));
    }
  }

  if (slots.length < targetSize) {
    const stretch = [...all].sort((a, b) => b.state.ability - a.state.ability)[0];
    if (stretch) {
      add(
        makeSlot(
          stretch,
          pickTargetDifficulty(stretch.state.ability, 150),
          cycleAutoKind(slots.length),
          "stretch",
        ),
      );
    }
  }

  if (slots.length < targetSize) {
    const strong = all.filter((concept) => concept.state.mastery >= 0.6);
    const novelty = (strong.length ? strong : all)[Math.floor(Math.random() * Math.max(1, (strong.length ? strong : all).length))];
    if (novelty) {
      add(makeSlot(novelty, targetForBand(novelty.difficulty_band), "mcq", "interleaving"));
    }
  }

  const aiItemCount = slots.filter((slot) => slot.kind === "conceptual" || slot.kind === "coding").length;
  if (slots.length < targetSize && aiItemCount < 2) {
    const concept = weak[Math.min(1, weak.length - 1)] ?? all[0];
    if (concept) {
      const kind = languages.length > 0 && Math.random() > 0.35 ? "coding" : "conceptual";
      add(makeSlot(concept, targetForBand(concept.difficulty_band), kind, "non-MCQ"));
    }
  }

  let cursor = 0;
  while (slots.length < targetSize && all.length > 0) {
    const concept = weak[cursor % weak.length] ?? all[cursor % all.length];
    cursor += 1;
    if ((perConcept.get(concept.id) ?? 0) >= 2) continue;
    add(makeSlot(concept, targetForBand(concept.difficulty_band), cycleAutoKind(slots.length), "weak fill"));
    if (cursor > all.length * 2 + 10) break;
  }

  if (slots.length < 5 && all.length > 0) {
    for (const concept of weak) {
      if (slots.length >= 5) break;
      add(makeSlot(concept, targetForBand(concept.difficulty_band), cycleAutoKind(slots.length), "fill"));
    }
  }

  return attachBankItems(separateConcepts(shuffle(slots)).slice(0, 8));
}

function calibrationOnePlan(all: ConceptWithState[], languages: string[]): CompositionSlot[] {
  const sorted = [...all].sort((a, b) => a.difficulty_band - b.difficulty_band);
  const easy = sorted.slice(0, 2);
  const middle = sorted.slice(Math.floor(sorted.length / 2) - 1, Math.floor(sorted.length / 2) + 1);
  const hard = sorted.slice(-2);
  const chosen = [...easy, ...middle, ...hard];
  const difficulties = [1, 2, 3, 3, 4, 5];
  const kinds: CompositionSlot["kind"][] = ["mcq", "short", "mcq", "numeric", "conceptual", "ordering"];
  if (languages.length > 0 && chosen.length >= 6) kinds[4] = "coding";
  return chosen.slice(0, 6).map((concept, index) =>
    makeSlot(concept, difficulties[index] ?? 3, kinds[index] ?? "mcq", "calibration wave 1"),
  );
}

function calibrationTwoPlan(all: ConceptWithState[], languages: string[]): CompositionSlot[] {
  const sorted = [...all].sort((a, b) => {
    if (a.state.attempts !== b.state.attempts) return a.state.attempts - b.state.attempts;
    return a.state.ability - b.state.ability;
  });
  const chosen = sorted.slice(0, 6);
  const kinds: CompositionSlot["kind"][] = ["short", "mcq", "numeric", "ordering", "conceptual", "multi"];
  if (languages.length > 0) kinds[5] = "coding";
  return chosen.map((concept, index) =>
    makeSlot(
      concept,
      pickTargetDifficulty(concept.state.ability, index % 2 === 0 ? 0 : 100),
      kinds[index] ?? "mcq",
      "calibration wave 2",
    ),
  );
}

function repairPlan(
  topic: TopicRow,
  all: ConceptWithState[],
  sourceRunId: string,
  languages: string[],
): CompositionSlot[] {
  const db = getDb();
  const sourceItems = db
    .select({ runItem: runItems, item: items })
    .from(runItems)
    .innerJoin(items, eq(runItems.item_id, items.id))
    .where(eq(runItems.run_id, sourceRunId))
    .all();
  const missed = sourceItems.filter((entry) => (entry.runItem.grade ?? 0) < 2);
  const missedConcepts = new Set(missed.map((entry) => entry.item.concept_id));
  const sourceConceptRows = all.filter((concept) => missedConcepts.has(concept.id));
  const candidates: ConceptWithState[] = [];
  for (const concept of sourceConceptRows) {
    for (const related of relatedConcepts(all, topic.id, concept)) {
      if (!missedConcepts.has(related.id) && !candidates.some((entry) => entry.id === related.id)) {
        candidates.push(related);
      }
    }
  }
  const fallback = all
    .filter(
      (concept) =>
        !missedConcepts.has(concept.id) &&
        !candidates.some((candidate) => candidate.id === concept.id),
    )
    .sort((a, b) => a.state.ability - b.state.ability);
  const pool = [...candidates, ...fallback, ...sourceConceptRows];
  const uniquePool = pool.filter(
    (concept, index) => pool.findIndex((candidate) => candidate.id === concept.id) === index,
  );
  const chosen = uniquePool.slice(0, 4);
  const kinds: CompositionSlot["kind"][] = ["conceptual", "mcq", "short", "numeric"];
  if (languages.length > 0) kinds[0] = "coding";
  return chosen.map((concept, index) =>
    makeSlot(
      concept,
      pickTargetDifficulty(concept.state.ability, 0),
      kinds[index] ?? "mcq",
      "repair: related concept",
    ),
  );
}

function bossPlan(all: ConceptWithState[]): CompositionSlot[] {
  const weak = weakConcepts(all);
  const due = all
    .filter((concept) => isDue(concept.state.review_due_at))
    .sort((a, b) => (a.state.review_due_at ?? 0) - (b.state.review_due_at ?? 0));
  const slots: CompositionSlot[] = [];
  const seen = new Map<string, number>();
  const add = (concept: ConceptWithState, reason: string, offset = 100) => {
    const count = seen.get(concept.id) ?? 0;
    if (count >= 2 || slots.length >= 8) return;
    seen.set(concept.id, count + 1);
    slots.push(makeSlot(concept, pickTargetDifficulty(concept.state.ability, offset), cycleAutoKind(slots.length), reason));
  };
  weak.slice(0, 4).forEach((concept) => add(concept, "boss weak", 50));
  due.slice(0, 2).forEach((concept) => add(concept, "boss review", 100));
  weak.slice(4, 8).forEach((concept) => add(concept, "boss mix", 150));
  let cursor = 0;
  while (slots.length < 8 && all.length > 0) {
    add(all[cursor % all.length], "boss mix", 100);
    cursor += 1;
  }
  return attachBankItems(separateConcepts(shuffle(slots)));
}

export function composeRunPlan(input: {
  topic: TopicRow;
  kind: RunKind;
  sourceRunId?: string;
}): { slots: CompositionSlot[]; languages: string[]; note?: string } {
  const all = loadConcepts(input.topic.id);
  if (all.length === 0) throw new Error("This topic has no concepts.");
  const languages = codingLanguagesForTopic(input.topic);
  switch (input.kind) {
    case "calibration_1":
      return { slots: calibrationOnePlan(all, languages), languages, note: "Calibration wave 1" };
    case "calibration_2": {
      if (!input.sourceRunId) throw new Error("Wave 2 needs the wave 1 run id.");
      return { slots: calibrationTwoPlan(all, languages), languages, note: "Calibration wave 2" };
    }
    case "repair": {
      if (!input.sourceRunId) throw new Error("Repair needs a completed source run.");
      const source = getDb().select().from(runs).where(eq(runs.id, input.sourceRunId)).get();
      if (!source) throw new Error("Source run not found.");
      return { slots: repairPlan(input.topic, all, input.sourceRunId, languages), languages, note: "Repair run" };
    }
    case "boss":
      return { slots: bossPlan(all), languages, note: "Boss run" };
    case "practice":
    default:
      return { slots: practicePlan(input.topic, all, languages), languages, note: "Practice run" };
  }
}
