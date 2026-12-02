import { getProgressData } from "@/lib/services/progress";
import { jsonError } from "@/lib/api";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(getProgressData());
  } catch (error) {
    return jsonError(error);
  }
}
