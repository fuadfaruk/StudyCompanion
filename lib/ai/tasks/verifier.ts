import { verificationSchema, type QuestionItem } from "../schemas";
import { runTaskJson } from "../provider";
import { assertBudget, estimateCostCents } from "../cost";
import { JSON_ONLY_SYSTEM, verifierPrompt } from "./prompts";

export type VerificationResult = {
  verdict: "pass" | "fix" | "reject";
  notes: string;
  corrected_item?: QuestionItem;
};

export async function verifyItem(input: {
  item: QuestionItem;
  conceptName: string;
  topicTitle: string;
}): Promise<VerificationResult> {
  assertBudget(estimateCostCents(3000, 1200), "Item verification");
  return runTaskJson(
    "verifier",
    {
      system: JSON_ONLY_SYSTEM,
      prompt: verifierPrompt(input),
      temperature: 0.1,
      maxTokens: 3000,
    },
    verificationSchema,
    "item verification",
  );
}
