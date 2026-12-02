import { asc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import {
  concepts,
  items,
  resources,
  runItems,
  runs,
  topics,
  type ItemRow,
  type RunItemRow,
  type RunRow,
} from "@/lib/db/schema";

export type ActiveRunItem = {
  run_item_id: string;
  position: number;
  kind: string;
  stem: string;
  payload: Record<string, unknown>;
  language: string | null;
  est_seconds: number;
  hint: string;
  answer: Record<string, unknown> | null;
  confidence: string | null;
  hint_used: boolean;
  given_up: boolean;
  elapsed_ms: number;
};

export type ActiveRun = {
  run: {
    id: string;
    kind: string;
    status: string;
    topic_id: string;
    topic_title: string;
    created_at: number;
    boss: boolean;
  };
  items: ActiveRunItem[];
  resources: Array<{
    id: string;
    title: string;
    url: string;
    domain: string;
    snippet: string;
    source: string;
    saved: boolean;
    concept_name: string;
  }>;
};

function hintFor(item: ItemRow): string {
  const hint = item.payload_json?.hint;
  if (typeof hint === "string" && hint.trim()) return hint.trim();
  switch (item.kind) {
    case "mcq":
      return "Eliminate the options that contradict a definition or a constraint in the stem.";
    case "multi":
      return "Check each option independently; more than one may be true.";
    case "numeric":
      return "Write down the units and the order of operations before calculating.";
    case "short":
      return "Name the mechanism precisely rather than describing a vague outcome.";
    case "ordering":
      return "Look for the step that must happen before any other step can succeed.";
    case "conceptual":
      return "Define the core term, then explain the trade-off or failure mode.";
    case "coding":
      return "Start with the smallest correct case, then handle empty and boundary inputs.";
    default:
      return "Re-read the stem and separate what is given from what is being asked.";
  }
}

function shuffledItems(items: string[]): string[] {
  if (items.length < 2) return [...items];
  const original = items.join("\u0000");
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const shuffled = [...items];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    if (shuffled.join("\u0000") !== original) return shuffled;
  }
  return [...items].reverse();
}

function publicPayload(item: ItemRow): Record<string, unknown> {
  if (item.kind !== "ordering") return item.payload_json;
  const items = item.payload_json.items;
  if (!Array.isArray(items) || !items.every((entry) => typeof entry === "string")) {
    return item.payload_json;
  }
  return { ...item.payload_json, items: shuffledItems(items) };
}

export function publicRunItem(runItem: RunItemRow, item: ItemRow): ActiveRunItem {
  return {
    run_item_id: runItem.id,
    position: runItem.position,
    kind: item.kind,
    stem: item.stem,
    payload: publicPayload(item),
    language: item.language,
    est_seconds: item.est_seconds,
    hint: hintFor(item),
    answer: runItem.answer_json ?? null,
    confidence: runItem.confidence ?? null,
    hint_used: runItem.hint_used,
    given_up: runItem.given_up,
    elapsed_ms: runItem.elapsed_ms,
  };
}

export function getActiveRun(runId: string, includeResources = true): ActiveRun | null {
  const db = getDb();
  const run = db.select().from(runs).where(eq(runs.id, runId)).get();
  if (!run) return null;
  const topic = db.select().from(topics).where(eq(topics.id, run.topic_id)).get();
  const rows = db
    .select({ runItem: runItems, item: items })
    .from(runItems)
    .innerJoin(items, eq(runItems.item_id, items.id))
    .where(eq(runItems.run_id, runId))
    .orderBy(asc(runItems.position))
    .all();
  const resourceRows = includeResources
    ? db
        .select({
          id: resources.id,
          title: resources.title,
          url: resources.url,
          domain: resources.domain,
          snippet: resources.snippet,
          source: resources.source,
          saved: resources.saved,
          concept_name: concepts.name,
        })
        .from(resources)
        .innerJoin(concepts, eq(resources.concept_id, concepts.id))
        .where(eq(resources.topic_id, run.topic_id))
        .limit(6)
        .all()
    : [];
  return {
    run: {
      id: run.id,
      kind: run.kind,
      status: run.status,
      topic_id: run.topic_id,
      topic_title: topic?.title ?? "",
      created_at: run.created_at,
      boss: run.kind === "boss",
    },
    items: rows.map((row) => publicRunItem(row.runItem, row.item)),
    resources: resourceRows.map((row) => ({
      id: row.id,
      title: row.title,
      url: row.url,
      domain: row.domain,
      snippet: row.snippet,
      source: row.source,
      saved: Boolean(row.saved),
      concept_name: row.concept_name,
    })),
  };
}

export type ResultItemView = {
  run_item_id: string;
  position: number;
  kind: string;
  stem: string;
  concept_name: string;
  difficulty: number;
  est_seconds: number;
  payload: Record<string, unknown>;
  answer: Record<string, unknown> | null;
  answer_key: Record<string, unknown>;
  explanation: string;
  rationale: string;
  rubric: Record<string, unknown>[];
  language: string | null;
  grade: number | null;
  grade_detail: Record<string, unknown> | null;
  feedback_text: string | null;
  confidence: string | null;
  hint_used: boolean;
  given_up: boolean;
  elapsed_ms: number;
  reference: string | null;
};

export function getResultRun(runId: string): {
  run: RunRow & { topic_title: string };
  items: ResultItemView[];
} | null {
  const db = getDb();
  const run = db.select().from(runs).where(eq(runs.id, runId)).get();
  if (!run) return null;
  const topic = db.select().from(topics).where(eq(topics.id, run.topic_id)).get();
  const rows = db
    .select({ runItem: runItems, item: items, concept: concepts })
    .from(runItems)
    .innerJoin(items, eq(runItems.item_id, items.id))
    .innerJoin(concepts, eq(items.concept_id, concepts.id))
    .where(eq(runItems.run_id, runId))
    .orderBy(asc(runItems.position))
    .all();
  return {
    run: { ...run, topic_title: topic?.title ?? "" },
    items: rows.map((row) => {
      const reference = row.item.answer_key_json?.reference;
      return {
        run_item_id: row.runItem.id,
        position: row.runItem.position,
        kind: row.item.kind,
        stem: row.item.stem,
        concept_name: row.concept.name,
        difficulty: row.item.difficulty,
        est_seconds: row.item.est_seconds,
        payload: row.item.payload_json,
        answer: row.runItem.answer_json ?? null,
        answer_key: row.item.answer_key_json,
        explanation: row.item.explanation,
        rationale: row.item.rationale,
        rubric: row.item.rubric_json,
        language: row.item.language,
        grade: row.runItem.grade,
        grade_detail: row.runItem.grade_detail_json ?? null,
        feedback_text: row.runItem.feedback_text ?? null,
        confidence: row.runItem.confidence ?? null,
        hint_used: row.runItem.hint_used,
        given_up: row.runItem.given_up,
        elapsed_ms: row.runItem.elapsed_ms,
        reference: typeof reference === "string" ? reference : null,
      };
    }),
  };
}
