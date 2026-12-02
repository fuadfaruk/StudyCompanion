import { gradeBatchSchema } from "../schemas";
import { runTaskJson } from "../provider";
import { JSON_ONLY_SYSTEM, graderPrompt, type GradeInputItem } from "./prompts";

export type GradeResultItem = {
  item_id: string;
  grade: number;
  criteria: Array<{ criterion: string; met: boolean; note: string }>;
  misconceptions: string[];
  feedback: string;
};

export async function gradeResponses(input: {
  topicTitle: string;
  items: GradeInputItem[];
}): Promise<GradeResultItem[]> {
  if (input.items.length === 0) return [];
  const result = await runTaskJson(
    "grader",
    {
      system: JSON_ONLY_SYSTEM,
      prompt: graderPrompt(input),
      temperature: 0,
      maxTokens: 2200,
    },
    gradeBatchSchema,
    "rubric grading",
  );
  return result.items;
}
