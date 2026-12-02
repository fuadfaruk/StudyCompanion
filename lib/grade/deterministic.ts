import type { ItemRow, JsonRecord, QuestionKind } from "@/lib/db/schema";

export type DeterministicResult =
  | {
      auto: true;
      grade: 0 | 1 | 2 | 3;
      correct: boolean;
      detail: JsonRecord;
    }
  | { auto: false };

export const AUTO_GRADED_KINDS: QuestionKind[] = [
  "mcq",
  "multi",
  "numeric",
  "short",
  "ordering",
];

export function normalizeShort(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/[.!?]+$/g, "")
    .trim();
}

function normalizeMulti(value: string[] | undefined): string[] {
  return [...new Set((value ?? []).map((entry) => entry.trim()))].sort();
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value !== "string") return null;
  const cleaned = value.replaceAll(",", "").trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : null;
}

export function gradeDeterministic(
  item: Pick<ItemRow, "kind" | "payload_json" | "answer_key_json">,
  answer: JsonRecord | null,
  givenUp: boolean,
): DeterministicResult {
  if (!AUTO_GRADED_KINDS.includes(item.kind)) return { auto: false };
  if (givenUp || !answer) {
    return { auto: true, grade: 0, correct: false, detail: { reason: givenUp ? "given up" : "blank" } };
  }

  const key = item.answer_key_json;
  switch (item.kind) {
    case "mcq": {
      const correct = typeof key.option_id === "string" && answer.option_id === key.option_id;
      return {
        auto: true,
        grade: correct ? 3 : 0,
        correct,
        detail: { expected: key.option_id, received: answer.option_id ?? null },
      };
    }
    case "multi": {
      const expected = normalizeMulti(Array.isArray(key.option_ids) ? (key.option_ids as string[]) : []);
      const received = normalizeMulti(
        Array.isArray(answer.option_ids) ? (answer.option_ids as string[]) : [],
      );
      const correct = expected.length > 0 && expected.join("|") === received.join("|");
      return {
        auto: true,
        grade: correct ? 3 : 0,
        correct,
        detail: { expected, received },
      };
    }
    case "numeric": {
      const expected = toNumber(key.value);
      const received = toNumber(answer.value);
      const tolerance = Math.max(0, toNumber(key.tolerance) ?? 1e-9);
      if (expected === null || received === null) {
        return {
          auto: true,
          grade: 0,
          correct: false,
          detail: { expected: key.value ?? null, received: answer.value ?? null },
        };
      }
      const correct = Math.abs(expected - received) <= tolerance;
      return {
        auto: true,
        grade: correct ? 3 : 0,
        correct,
        detail: { expected, received, tolerance },
      };
    }
    case "short": {
      const accepted = Array.isArray(key.accepted)
        ? (key.accepted as string[]).map(normalizeShort)
        : [];
      const received = typeof answer.text === "string" ? normalizeShort(answer.text) : "";
      const correct = received.length > 0 && accepted.includes(received);
      return {
        auto: true,
        grade: correct ? 3 : 0,
        correct,
        detail: { accepted, received },
      };
    }
    case "ordering": {
      const expected = Array.isArray(key.order) ? (key.order as string[]) : [];
      const received = Array.isArray(answer.order) ? (answer.order as string[]) : [];
      const correct =
        expected.length === received.length &&
        expected.every((entry, index) => entry === received[index]);
      return {
        auto: true,
        grade: correct ? 3 : 0,
        correct,
        detail: { expected, received },
      };
    }
    default:
      return { auto: false };
  }
}

export function isAnswered(item: Pick<ItemRow, "kind" | "payload_json">, answer: JsonRecord | null): boolean {
  if (!answer) return false;
  switch (item.kind) {
    case "mcq":
      return typeof answer.option_id === "string";
    case "multi":
      return Array.isArray(answer.option_ids) && answer.option_ids.length > 0;
    case "numeric":
      return answer.value !== undefined && answer.value !== null && String(answer.value).trim() !== "";
    case "short":
    case "conceptual":
    case "coding":
      return typeof answer.text === "string" && answer.text.trim().length > 0;
    case "ordering":
      return Array.isArray(answer.order) && answer.order.length > 0;
    default:
      return false;
  }
}
