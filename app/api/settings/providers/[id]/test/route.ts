import { testProviderConnection } from "@/lib/ai/provider";
import { jsonError } from "@/lib/api";

export async function POST(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const result = await testProviderConnection(id);
    return Response.json(result, { status: result.ok ? 200 : 400 });
  } catch (error) {
    return jsonError(error);
  }
}
