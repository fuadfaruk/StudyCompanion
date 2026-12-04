import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { runs } from "@/lib/db/schema";
import { abandonRun, markRunActive } from "@/lib/runs/create";
import { getActiveRun } from "@/lib/runs/serialize";
import { HttpError, jsonError, readJson } from "@/lib/api";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const run = getActiveRun(id);
    if (!run) throw new HttpError("Run not found.", 404);
    return Response.json(run);
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = await readJson<{ action?: unknown }>(request);
    if (body.action === "start") {
      markRunActive(id);
      return Response.json({ ok: true });
    }
    if (body.action === "abandon") {
      abandonRun(id);
      return Response.json({ ok: true });
    }
    if (body.action === "retry-generation") {
      const db = getDb();
      const run = db.select().from(runs).where(eq(runs.id, id)).get();
      if (!run) throw new HttpError("Run not found.", 404);
      if (run.status !== "failed") {
        return Response.json({ ok: true, status: run.status });
      }
      db.update(runs).set({ status: "generating", error: null }).where(eq(runs.id, id)).run();
      return Response.json({ ok: true, status: "generating" });
    }
    throw new HttpError("Unknown action.", 400);
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const db = getDb();
    db.delete(runs).where(eq(runs.id, id)).run();
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
