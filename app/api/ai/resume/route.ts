import { resumeAiRequests } from "@/lib/ai/control";
import { jsonError } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function POST() {
  try {
    resumeAiRequests("Resumed by the learner.");
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
