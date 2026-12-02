import { batchSchema, type QuestionItem } from "../schemas";
import { runTaskJson } from "../provider";
import { JSON_ONLY_SYSTEM, generatorPrompt, type GeneratorConcept, type GeneratorSlot } from "./prompts";

export async function generateItemBatch(input: {
  topicTitle: string;
  scopeSummary: string;
  focusPrompt?: string | null;
  notes?: string | null;
  concepts: GeneratorConcept[];
  slots: GeneratorSlot[];
  fingerprints: string[];
  languages: string[];
}): Promise<QuestionItem[]> {
  const batch = await runTaskJson(
    "generator",
    {
      system: JSON_ONLY_SYSTEM,
      prompt: generatorPrompt(input),
      temperature: 0.7,
      maxTokens: Math.min(8192, 900 + input.slots.length * 900),
    },
    batchSchema,
    "item batch",
  );
  return batch.items;
}
