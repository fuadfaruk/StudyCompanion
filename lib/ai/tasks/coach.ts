import { coachSchema } from "../schemas";
import { runTaskJson } from "../provider";
import { assertBudget, estimateCostCents } from "../cost";
import { JSON_ONLY_SYSTEM, coachPrompt } from "./prompts";

export type CoachNote = {
  clicked: string;
  shaky: string;
  next_focus: string;
  search_queries: string[];
};

export async function writeCoachNote(input: Parameters<typeof coachPrompt>[0]): Promise<CoachNote> {
  assertBudget(estimateCostCents(2000, 900), "Coach note");
  return runTaskJson(
    "coach",
    {
      system: JSON_ONLY_SYSTEM,
      prompt: coachPrompt(input),
      temperature: 0.5,
      maxTokens: 900,
    },
    coachSchema,
    "coach note",
  );
}
