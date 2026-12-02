import { getTopicBundle, saveTopicGraph, type GraphInputEdge, type GraphInputNode } from "@/lib/services/topics";
import { HttpError, jsonError, readJson } from "@/lib/api";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const bundle = getTopicBundle(id);
    if (!bundle) throw new HttpError("Topic not found.", 404);
    return Response.json(bundle);
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = await readJson<{
      scopeSummary?: string;
      nodes?: unknown;
      edges?: unknown;
      confirm?: boolean;
    }>(request);
    if (!Array.isArray(body.nodes)) throw new HttpError("nodes must be an array.", 400);
    const nodes: GraphInputNode[] = body.nodes.map((raw) => {
      const node = raw as Partial<GraphInputNode>;
      if (!node.name || typeof node.name !== "string") throw new HttpError("Every node needs a name.", 400);
      if (!node.description || typeof node.description !== "string") {
        throw new HttpError("Every node needs a description.", 400);
      }
      return {
        id: typeof node.id === "string" ? node.id : undefined,
        temp_id: typeof node.temp_id === "string" ? node.temp_id : undefined,
        name: node.name.trim().slice(0, 160),
        description: node.description.trim().slice(0, 1200),
        difficulty_band:
          typeof node.difficulty_band === "number"
            ? Math.max(1, Math.min(5, Math.round(node.difficulty_band)))
            : 3,
      };
    });
    const edges: GraphInputEdge[] = Array.isArray(body.edges)
      ? body.edges
          .map((raw) => raw as Partial<GraphInputEdge>)
          .filter((edge) => typeof edge.from === "string" && typeof edge.to === "string")
          .map((edge) => ({
            from: String(edge.from),
            to: String(edge.to),
            kind: edge.kind === "related" ? "related" : "prerequisite",
          }))
      : [];
    const bundle = saveTopicGraph(id, {
      scopeSummary: typeof body.scopeSummary === "string" ? body.scopeSummary : undefined,
      nodes,
      edges,
      confirm: body.confirm === true,
    });
    return Response.json({ topic: bundle.topic, concepts: bundle.concepts, edges: bundle.edges });
  } catch (error) {
    return jsonError(error);
  }
}
