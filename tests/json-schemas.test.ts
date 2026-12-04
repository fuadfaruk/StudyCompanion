import { describe, expect, it } from "vitest";
import { parseJsonLoose, parseWithSchema } from "@/lib/ai/json";
import { batchSchema, graphSchema, questionItemSchema } from "@/lib/ai/schemas";

const mcq = {
  concept_id: "c1",
  kind: "mcq",
  difficulty: 2,
  est_seconds: 60,
  stem: "Which value does Array.prototype.map return?",
  payload: {
    options: [
      { id: "a", label: "A new array" },
      { id: "b", label: "The original array" },
    ],
  },
  answer_key: { option_id: "a" },
  rationale: "map always allocates a new array.",
  explanation: "map returns a new array with each element transformed.",
  rubric: [],
  misconceptions: ["map mutates in place"],
  language: null,
};

describe("JSON extraction", () => {
  it("parses fenced JSON with prose around it", () => {
    const result = parseJsonLoose<{ ok: boolean }>(
      "Here is the result:\n```json\n{\"ok\":true}\n```\nDone.",
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.ok).toBe(true);
  });

  it("parses balanced JSON after leading prose", () => {
    const result = parseJsonLoose<{ items: number[] }>("Sure: {\"items\":[1,2,3]} trailing");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.items).toEqual([1, 2, 3]);
  });

  it("removes trailing commas without touching strings", () => {
    const result = parseJsonLoose<{ text: string; value: number }>(
      '{"text":"a,b,","value":1,}',
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ text: "a,b,", value: 1 });
  });

  it("rejects non-JSON", () => {
    expect(parseJsonLoose("not json at all").ok).toBe(false);
  });
});

describe("Zod schemas", () => {
  it("accepts a valid MCQ", () => {
    expect(questionItemSchema.safeParse(mcq).success).toBe(true);
  });

  it("rejects extra fields", () => {
    expect(questionItemSchema.safeParse({ ...mcq, extra: true }).success).toBe(false);
  });

  it("rejects an MCQ key that does not match an option", () => {
    expect(
      questionItemSchema.safeParse({ ...mcq, answer_key: { option_id: "z" } }).success,
    ).toBe(false);
  });

  it("fills a missing rubric description from the criterion", () => {
    const parsed = questionItemSchema.safeParse({
      ...mcq,
      rubric: [{ criterion: "correctness", weight: 1 }],
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.rubric[0].description).toBe("correctness");
    }
  });

  it("requires three rubric criteria for coding", () => {
    const coding = {
      ...mcq,
      kind: "coding",
      language: "python",
      payload: { starter: "def add(a, b):\n    pass" },
      answer_key: { reference: "def add(a, b):\n    return a + b" },
      rubric: [{ criterion: "correctness", description: "returns the sum" }],
    };
    expect(questionItemSchema.safeParse(coding).success).toBe(false);
    expect(
      questionItemSchema.safeParse({
        ...coding,
        rubric: [
          { criterion: "correctness", description: "returns the sum" },
          { criterion: "edge cases", description: "handles negatives" },
          { criterion: "clarity", description: "readable" },
        ],
      }).success,
    ).toBe(true);
  });

  it("rejects duplicate graph node ids", () => {
    const graph = {
      scope_summary: "A deliberately long scope summary.",
      nodes: Array.from({ length: 15 }, (_, index) => ({
        temp_id: index < 14 ? `c${index}` : "c0",
        name: `Concept ${index}`,
        description: "A concept description.",
        difficulty_band: 3,
      })),
      edges: [],
    };
    expect(graphSchema.safeParse(graph).success).toBe(false);
  });

  it("validates a batch through parseWithSchema", () => {
    const parsed = parseWithSchema(JSON.stringify({ items: [mcq] }), batchSchema);
    expect(parsed.ok).toBe(true);
  });
});
