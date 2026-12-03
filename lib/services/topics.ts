import { and, asc, desc, eq, ne } from "drizzle-orm";
import { randomId } from "@/lib/crypto";
import { assertAiActive } from "@/lib/ai/control";
import { generateConceptGraph } from "@/lib/ai/tasks/planner";
import { getDb } from "@/lib/db/client";
import {
  conceptEdges,
  conceptState,
  concepts,
  events,
  runs,
  settings,
  topics,
  type ConceptRow,
  type ConceptStateRow,
  type TopicRow,
} from "@/lib/db/schema";

export type TopicBundle = {
  topic: TopicRow;
  concepts: Array<ConceptRow & { state: ConceptStateRow | null }>;
  edges: Array<{ id: string; from_concept_id: string; to_concept_id: string; kind: string }>;
};

export type GraphInputNode = {
  id?: string;
  temp_id?: string;
  name: string;
  description: string;
  difficulty_band: number;
};

export type GraphInputEdge = {
  from: string;
  to: string;
  kind: "prerequisite" | "related";
};

export async function createTopicWithGraph(input: {
  title: string;
  focusPrompt?: string;
  notes?: string;
  goalType?: string;
  dailyMinutes?: number;
  targetDate?: string;
}): Promise<TopicBundle> {
  const graph = await generateConceptGraph({
    title: input.title,
    focusPrompt: input.focusPrompt,
    notes: input.notes,
    goalType: input.goalType,
  });
  assertAiActive();

  const db = getDb();
  const now = Date.now();
  const topicId = randomId("top_");
  const idMap = new Map<string, string>();
  for (const node of graph.nodes) idMap.set(node.temp_id, randomId("con_"));

  db.transaction((tx) => {
    tx.insert(topics)
      .values({
        id: topicId,
        title: input.title,
        scope_summary: graph.scope_summary,
        focus_prompt: input.focusPrompt || null,
        notes_md: input.notes || null,
        goal_type: input.goalType || null,
        daily_minutes: input.dailyMinutes ?? null,
        target_date: input.targetDate || null,
        status: "draft",
        graph_confirmed: false,
        created_at: now,
        updated_at: now,
      })
      .run();
    for (const node of graph.nodes) {
      const id = idMap.get(node.temp_id)!;
      tx.insert(concepts)
        .values({
          id,
          topic_id: topicId,
          name: node.name,
          description: node.description,
          difficulty_band: node.difficulty_band,
          origin: "initial",
          created_at: now,
        })
        .run();
      tx.insert(conceptState).values({ concept_id: id, status: "unseen" }).run();
    }
    for (const edge of graph.edges) {
      const from = idMap.get(edge.from);
      const to = idMap.get(edge.to);
      if (!from || !to) continue;
      tx.insert(conceptEdges)
        .values({ id: randomId("edge_"), topic_id: topicId, from_concept_id: from, to_concept_id: to, kind: edge.kind })
        .run();
    }
    tx.insert(events)
      .values({
        id: randomId("evt_"),
        type: "topic_created",
        payload_json: { topic_id: topicId, title: input.title, nodes: graph.nodes.length },
        created_at: now,
      })
      .run();
  });

  const bundle = getTopicBundle(topicId);
  if (!bundle) throw new Error("Topic creation failed");
  return bundle;
}

export function getTopicBundle(topicId: string): TopicBundle | null {
  const db = getDb();
  const topic = db.select().from(topics).where(eq(topics.id, topicId)).get();
  if (!topic) return null;
  const conceptRows = db
    .select()
    .from(concepts)
    .where(eq(concepts.topic_id, topicId))
    .orderBy(asc(concepts.difficulty_band), asc(concepts.name))
    .all();
  const ids = new Set(conceptRows.map((row) => row.id));
  const stateMap = new Map(
    db
      .select()
      .from(conceptState)
      .all()
      .filter((state) => ids.has(state.concept_id))
      .map((state) => [state.concept_id, state]),
  );
  const edgeRows = db
    .select()
    .from(conceptEdges)
    .where(eq(conceptEdges.topic_id, topicId))
    .all();
  return {
    topic,
    concepts: conceptRows.map((row) => ({ ...row, state: stateMap.get(row.id) ?? null })),
    edges: edgeRows.map((edge) => ({
      id: edge.id,
      from_concept_id: edge.from_concept_id,
      to_concept_id: edge.to_concept_id,
      kind: edge.kind,
    })),
  };
}

export function listTopicSummaries(): Array<
  TopicRow & { conceptCount: number; masteredCount: number; runCount: number }
> {
  const db = getDb();
  const topicRows = db.select().from(topics).orderBy(desc(topics.updated_at)).all();
  return topicRows.map((topic) => {
    const conceptRows = db.select().from(concepts).where(eq(concepts.topic_id, topic.id)).all();
    const states = conceptRows.length
      ? db
          .select()
          .from(conceptState)
          .all()
          .filter((state) => conceptRows.some((concept) => concept.id === state.concept_id))
      : [];
    const runCount = db.select().from(runs).where(eq(runs.topic_id, topic.id)).all().length;
    return {
      ...topic,
      conceptCount: conceptRows.length,
      masteredCount: states.filter((state) => state.mastery >= 0.7).length,
      runCount,
    };
  });
}

export function saveTopicGraph(
  topicId: string,
  input: {
    scopeSummary?: string;
    nodes: GraphInputNode[];
    edges: GraphInputEdge[];
    confirm: boolean;
  },
): TopicBundle {
  const db = getDb();
  const existingTopic = db.select().from(topics).where(eq(topics.id, topicId)).get();
  if (!existingTopic) throw new Error("Topic not found");
  if (input.nodes.length < 8) throw new Error("Keep at least 8 concepts in the graph.");
  if (input.nodes.length > 40) throw new Error("Keep the graph to 40 concepts or fewer.");

  const existingConcepts = db.select().from(concepts).where(eq(concepts.topic_id, topicId)).all();
  const existingIds = new Set(existingConcepts.map((concept) => concept.id));
  const runCount = db.select().from(runs).where(eq(runs.topic_id, topicId)).all().length;
  const now = Date.now();
  const mapping = new Map<string, string>();

  db.transaction((tx) => {
    for (const [index, node] of input.nodes.entries()) {
      const key = node.id ?? node.temp_id ?? `new_${index}`;
      if (node.id && existingIds.has(node.id)) {
        mapping.set(key, node.id);
        mapping.set(node.id, node.id);
        tx.update(concepts)
          .set({
            name: node.name,
            description: node.description,
            difficulty_band: Math.max(1, Math.min(5, Math.round(node.difficulty_band))),
          })
          .where(eq(concepts.id, node.id))
          .run();
      } else {
        const id = randomId("con_");
        mapping.set(key, id);
        if (node.temp_id) mapping.set(node.temp_id, id);
        tx.insert(concepts)
          .values({
            id,
            topic_id: topicId,
            name: node.name,
            description: node.description,
            difficulty_band: Math.max(1, Math.min(5, Math.round(node.difficulty_band))),
            origin: input.confirm ? "initial" : "user",
            created_at: now,
          })
          .run();
        tx.insert(conceptState).values({ concept_id: id, status: "unseen" }).run();
      }
    }

    const kept = new Set([...mapping.values()]);
    if (runCount === 0) {
      for (const concept of existingConcepts) {
        if (!kept.has(concept.id)) {
          tx.delete(concepts).where(eq(concepts.id, concept.id)).run();
        }
      }
    }

    tx.delete(conceptEdges).where(eq(conceptEdges.topic_id, topicId)).run();
    const seenEdges = new Set<string>();
    for (const edge of input.edges) {
      const from = mapping.get(edge.from) ?? edge.from;
      const to = mapping.get(edge.to) ?? edge.to;
      if (!from || !to || from === to || !kept.has(from) || !kept.has(to)) continue;
      const key = `${from}|${to}`;
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      tx.insert(conceptEdges)
        .values({ id: randomId("edge_"), topic_id: topicId, from_concept_id: from, to_concept_id: to, kind: edge.kind })
        .run();
    }

    if (input.confirm) {
      tx.update(topics)
        .set({
          status: "active",
          graph_confirmed: true,
          scope_summary: input.scopeSummary?.trim() || existingTopic.scope_summary,
          updated_at: now,
        })
        .where(eq(topics.id, topicId))
        .run();
      tx.update(topics)
        .set({ status: "archived", updated_at: now })
        .where(and(ne(topics.id, topicId), eq(topics.status, "active")))
        .run();
      tx.update(settings).set({ active_topic_id: topicId, updated_at: now }).where(eq(settings.id, 1)).run();
    } else if (input.scopeSummary) {
      tx.update(topics)
        .set({ scope_summary: input.scopeSummary, updated_at: now })
        .where(eq(topics.id, topicId))
        .run();
    }
  });

  const bundle = getTopicBundle(topicId);
  if (!bundle) throw new Error("Topic not found");
  return bundle;
}

export function getActiveTopic(): TopicRow | null {
  const db = getDb();
  const config = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (config?.active_topic_id) {
    const active = db.select().from(topics).where(eq(topics.id, config.active_topic_id)).get();
    if (active) return active;
  }
  return db.select().from(topics).where(eq(topics.status, "active")).get() ?? null;
}

export function archiveTopic(topicId: string): void {
  const db = getDb();
  const now = Date.now();
  db.update(topics).set({ status: "archived", updated_at: now }).where(eq(topics.id, topicId)).run();
  const config = db.select().from(settings).where(eq(settings.id, 1)).get();
  if (config?.active_topic_id === topicId) {
    db.update(settings).set({ active_topic_id: null, updated_at: now }).where(eq(settings.id, 1)).run();
  }
}

export function activateTopic(topicId: string): void {
  const db = getDb();
  const topic = db.select().from(topics).where(eq(topics.id, topicId)).get();
  if (!topic || !topic.graph_confirmed) throw new Error("Confirm a graph before activating a topic.");
  const now = Date.now();
  db.transaction((tx) => {
    tx.update(topics).set({ status: "archived", updated_at: now }).where(eq(topics.status, "active")).run();
    tx.update(topics).set({ status: "active", updated_at: now }).where(eq(topics.id, topicId)).run();
    tx.update(settings).set({ active_topic_id: topicId, updated_at: now }).where(eq(settings.id, 1)).run();
  });
}

export function deleteTopic(topicId: string): void {
  const db = getDb();
  const config = db.select().from(settings).where(eq(settings.id, 1)).get();
  db.delete(topics).where(eq(topics.id, topicId)).run();
  if (config?.active_topic_id === topicId) {
    db.update(settings).set({ active_topic_id: null, updated_at: Date.now() }).where(eq(settings.id, 1)).run();
  }
}
