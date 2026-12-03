import { createTopicWithGraph, listTopicSummaries } from "@/lib/services/topics";
import { resumeAiRequests } from "@/lib/ai/control";
import { HttpError, jsonError, readJson, requireString } from "@/lib/api";

export const maxDuration = 300;

export async function GET() {
  try {
    return Response.json({ topics: listTopicSummaries() });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    resumeAiRequests("Concept graph requested.");
    const body = await readJson<{
      title?: unknown;
      focusPrompt?: unknown;
      notes?: unknown;
      goalType?: unknown;
      dailyMinutes?: unknown;
      targetDate?: unknown;
    }>(request);
    const title = requireString(body.title, "Topic", 160);
    if (title.length < 2) throw new HttpError("Topic must be at least 2 characters.", 400);
    const bundle = await createTopicWithGraph({
      title,
      focusPrompt: typeof body.focusPrompt === "string" ? body.focusPrompt.slice(0, 2000) : undefined,
      notes: typeof body.notes === "string" ? body.notes.slice(0, 20000) : undefined,
      goalType: typeof body.goalType === "string" ? body.goalType.slice(0, 100) : undefined,
      dailyMinutes:
        typeof body.dailyMinutes === "number" && Number.isFinite(body.dailyMinutes)
          ? Math.max(5, Math.min(600, Math.round(body.dailyMinutes)))
          : undefined,
      targetDate: typeof body.targetDate === "string" ? body.targetDate.slice(0, 40) : undefined,
    });
    return Response.json({ topic: bundle.topic, concepts: bundle.concepts, edges: bundle.edges });
  } catch (error) {
    return jsonError(error);
  }
}
