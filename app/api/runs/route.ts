import { desc } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { runs, type RunKind } from "@/lib/db/schema";
import { createRepairRun, createRun, findResumableRun } from "@/lib/runs/create";
import { resumeAiRequests } from "@/lib/ai/control";
import { HttpError, jsonError, readJson, requireString } from "@/lib/api";

export const maxDuration = 300;

const KINDS: RunKind[] = ["calibration_1", "calibration_2", "practice", "repair", "boss"];

export async function GET() {
  try {
    const db = getDb();
    return Response.json({
      runs: db.select().from(runs).orderBy(desc(runs.created_at)).limit(50).all(),
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    resumeAiRequests("Run requested.");
    const body = await readJson<{
      topicId?: unknown;
      kind?: unknown;
      sourceRunId?: unknown;
      resume?: unknown;
    }>(request);
    const kind = requireString(body.kind, "Run kind", 40) as RunKind;
    if (!KINDS.includes(kind)) throw new HttpError("Unknown run kind.", 400);
    if (kind === "repair") {
      const sourceRunId = requireString(body.sourceRunId, "Source run", 80);
      return Response.json({ run: createRepairRun(sourceRunId) });
    }
    const topicId = requireString(body.topicId, "Topic", 80);
    if (body.resume !== false) {
      const existing = findResumableRun(topicId);
      if (existing && (kind === "practice" || kind === existing.kind)) {
        return Response.json({ run: existing, resumed: true });
      }
    }
    const sourceRunId =
      typeof body.sourceRunId === "string" ? body.sourceRunId : undefined;
    const run = createRun({ topicId, kind, sourceRunId });
    return Response.json({ run });
  } catch (error) {
    return jsonError(error);
  }
}
