import { prepareRun } from "@/lib/runs/generate";
import { getActiveRun } from "@/lib/runs/serialize";
import { resumeAiRequests } from "@/lib/ai/control";
import { jsonError } from "@/lib/api";

export const maxDuration = 300;

export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    resumeAiRequests("Run generation retried.");
    await prepareRun(id);
    return Response.json(getActiveRun(id));
  } catch (error) {
    return jsonError(error);
  }
}
