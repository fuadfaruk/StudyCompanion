import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { runs } from "@/lib/db/schema";
import { haltAiRequests } from "@/lib/ai/control";
import { jsonError } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    let body: { runId?: unknown; reason?: unknown } = {};
    try {
      body = (await request.json()) as { runId?: unknown; reason?: unknown };
    } catch {
      body = {};
    }
    const reason =
      typeof body.reason === "string" && body.reason.trim()
        ? body.reason.trim().slice(0, 240)
        : "Stopped by you.";

    haltAiRequests(reason);

    if (typeof body.runId === "string") {
      const db = getDb();
      const run = db.select().from(runs).where(eq(runs.id, body.runId)).get();
      if (run && (run.status === "generating" || run.status === "grading")) {
        db.update(runs)
          .set({ status: "failed", error: reason })
          .where(eq(runs.id, run.id))
          .run();
      }
    }

    return Response.json({ ok: true, stoppedAt: Date.now() });
  } catch (error) {
    return jsonError(error);
  }
}
