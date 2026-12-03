import { createRepairRun } from "@/lib/runs/create";
import { resumeAiRequests } from "@/lib/ai/control";
import { jsonError } from "@/lib/api";

export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    resumeAiRequests("Repair run requested.");
    const run = createRepairRun(id);
    return Response.json({ run });
  } catch (error) {
    return jsonError(error);
  }
}
