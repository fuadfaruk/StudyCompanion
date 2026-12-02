import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { runItems, runs, type Confidence, type JsonRecord } from "@/lib/db/schema";
import { HttpError, jsonError, readJson } from "@/lib/api";

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id: runId } = await ctx.params;
    const body = await readJson<{
      runItemId?: unknown;
      answer?: unknown;
      confidence?: unknown;
      hintUsed?: unknown;
      givenUp?: unknown;
      elapsedMs?: unknown;
    }>(request);
    if (typeof body.runItemId !== "string") throw new HttpError("runItemId is required.", 400);
    const db = getDb();
    const run = db.select().from(runs).where(eq(runs.id, runId)).get();
    if (!run) throw new HttpError("Run not found.", 404);
    if (["complete", "failed", "abandoned", "grading"].includes(run.status)) {
      throw new HttpError("This run is no longer accepting answers.", 409);
    }
    const runItem = db.select().from(runItems).where(eq(runItems.id, body.runItemId)).get();
    if (!runItem || runItem.run_id !== runId) throw new HttpError("Run item not found.", 404);

    const confidence =
      body.confidence === "guessing" || body.confidence === "unsure" || body.confidence === "confident"
        ? (body.confidence as Confidence)
        : null;
    const answer =
      body.answer && typeof body.answer === "object" && !Array.isArray(body.answer)
        ? (body.answer as JsonRecord)
        : null;
    if (answer && JSON.stringify(answer).length > 60_000) {
      throw new HttpError("Answer is too large.", 413);
    }
    const elapsedMs =
      typeof body.elapsedMs === "number" && Number.isFinite(body.elapsedMs)
        ? Math.max(0, Math.min(24 * 60 * 60 * 1000, Math.round(body.elapsedMs)))
        : runItem.elapsed_ms;
    const now = Date.now();
    db.update(runItems)
      .set({
        answer_json: answer,
        confidence,
        hint_used: body.hintUsed === true,
        given_up: body.givenUp === true,
        elapsed_ms: elapsedMs,
        autosaved_at: now,
      })
      .where(eq(runItems.id, runItem.id))
      .run();
    if (run.status === "ready") {
      db.update(runs).set({ status: "active", started_at: run.started_at ?? now }).where(eq(runs.id, runId)).run();
    }
    return Response.json({ ok: true, autosavedAt: now });
  } catch (error) {
    return jsonError(error);
  }
}
