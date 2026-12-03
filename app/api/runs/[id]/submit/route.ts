import { submitRun } from "@/lib/runs/submit";
import { resumeAiRequests } from "@/lib/ai/control";
import { jsonError, readJson } from "@/lib/api";

export const maxDuration = 300;

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    resumeAiRequests("Grading requested.");
    let body: { miniGamePoints?: unknown } = {};
    try {
      body = await readJson<{ miniGamePoints?: unknown }>(request);
    } catch {
      body = {};
    }
    const summary = await submitRun(id, {
      miniGamePoints:
        typeof body.miniGamePoints === "number" ? body.miniGamePoints : 0,
    });
    return Response.json(summary);
  } catch (error) {
    return jsonError(error);
  }
}
