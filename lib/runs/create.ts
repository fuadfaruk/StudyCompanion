import { and, desc, eq, inArray } from "drizzle-orm";
import { randomId } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { runs, topics, type RunKind } from "@/lib/db/schema";
import { composeRunPlan } from "./compose";
import { debugLog } from "@/lib/debug/server";

export function createRun(input: {
  topicId: string;
  kind: RunKind;
  sourceRunId?: string;
}) {
  try {
    const db = getDb();
    debugLog({
      scope: "run",
      event: "create.start",
      message: `Creating ${input.kind} run`,
      data: input,
    });
    const topic = db.select().from(topics).where(eq(topics.id, input.topicId)).get();
    if (!topic) throw new Error("Topic not found.");
    if (!topic.graph_confirmed) throw new Error("Confirm the topic graph before starting a run.");
    if (topic.status === "archived") throw new Error("Activate this topic before starting a run.");
    const plan = composeRunPlan({ topic, kind: input.kind, sourceRunId: input.sourceRunId });
    if (plan.slots.length === 0) throw new Error("Could not build a run plan for this topic.");
    debugLog({
      scope: "run",
      event: "create.plan",
      message: `${plan.slots.length} slot(s) planned`,
      data: {
        topicId: topic.id,
        kind: input.kind,
        languages: plan.languages,
        note: plan.note,
        slots: plan.slots,
      },
    });
    const now = Date.now();
    const runId = randomId("run_");
    db.insert(runs)
      .values({
        id: runId,
        topic_id: topic.id,
        kind: input.kind,
        status: "generating",
        batch_meta_json: {},
        config_json: {
          slots: plan.slots,
          allowed_languages: plan.languages,
          source_run_id: input.sourceRunId,
          note: plan.note,
          boss: input.kind === "boss",
        },
        created_at: now,
      })
      .run();
    debugLog({
      scope: "run",
      event: "create.done",
      message: `Created run ${runId}`,
      data: { runId, topicId: topic.id, kind: input.kind, slots: plan.slots.length },
    });
    return db.select().from(runs).where(eq(runs.id, runId)).get()!;
  } catch (error) {
    debugLog({
      level: "error",
      scope: "run",
      event: "create.error",
      message: `Could not create ${input.kind} run`,
      error,
      data: input,
    });
    throw error;
  }
}

export function createRepairRun(sourceRunId: string) {
  const db = getDb();
  const source = db.select().from(runs).where(eq(runs.id, sourceRunId)).get();
  if (!source) throw new Error("Run not found.");
  if (source.status !== "complete") throw new Error("Finish grading before starting a repair run.");
  return createRun({ topicId: source.topic_id, kind: "repair", sourceRunId });
}

export function findResumableRun(topicId: string) {
  const db = getDb();
  return (
    db
      .select()
      .from(runs)
      .where(and(eq(runs.topic_id, topicId), inArray(runs.status, ["generating", "ready", "active"])))
      .orderBy(desc(runs.created_at))
      .get() ?? null
  );
}

export function markRunActive(runId: string): void {
  const db = getDb();
  const run = db.select().from(runs).where(eq(runs.id, runId)).get();
  if (!run) return;
  if (run.status === "ready") {
    db.update(runs)
      .set({ status: "active", started_at: Date.now() })
      .where(eq(runs.id, runId))
      .run();
  }
}

export function abandonRun(runId: string): void {
  const db = getDb();
  const run = db.select().from(runs).where(eq(runs.id, runId)).get();
  if (!run || run.status === "complete" || run.status === "failed") return;
  db.update(runs).set({ status: "abandoned", completed_at: Date.now() }).where(eq(runs.id, runId)).run();
}
