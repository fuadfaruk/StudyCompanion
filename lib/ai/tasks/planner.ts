import { graphSchema } from "../schemas";
import { runTaskJson } from "../provider";
import { assertBudget, estimateCostCents } from "../cost";
import { JSON_ONLY_SYSTEM } from "./prompts";

export type PlannedGraph = {
  scope_summary: string;
  nodes: Array<{
    temp_id: string;
    name: string;
    description: string;
    difficulty_band: number;
  }>;
  edges: Array<{ from: string; to: string; kind: "prerequisite" | "related" }>;
};

export async function generateConceptGraph(input: {
  title: string;
  focusPrompt?: string | null;
  notes?: string | null;
  goalType?: string | null;
}): Promise<PlannedGraph> {
  assertBudget(estimateCostCents(2500, 5000), "Concept graph generation");
  const prompt = `Design a concept graph for a learner studying "${input.title}".

Focus: ${input.focusPrompt || "general software-engineering foundations"}
Goal: ${input.goalType || "practical understanding"}
Notes supplied by the learner:
${(input.notes ?? "").slice(0, 6000) || "none"}

Return 15-30 concepts that together form a coherent, scoped learning map. Software-engineering topics should
be concrete and testable; non-engineering subjects may be conceptual. Difficulty band 1 (easiest) to 5 (hardest).
Edges are prerequisite (from must come before to) or related. Keep the graph acyclic for prerequisites.

Return:
{"scope_summary":"2-3 sentences describing the scope","nodes":[{"temp_id":"c1","name":"...","description":"...","difficulty_band":1}],"edges":[{"from":"c1","to":"c2","kind":"prerequisite"}]}`;

  return runTaskJson(
    "planner",
    {
      system: JSON_ONLY_SYSTEM,
      prompt,
      temperature: 0.4,
      maxTokens: 5000,
    },
    graphSchema,
    "concept graph",
  );
}
