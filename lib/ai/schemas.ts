import { z } from "zod";

export const QUESTION_KINDS = [
  "mcq",
  "multi",
  "numeric",
  "short",
  "ordering",
  "conceptual",
  "coding",
] as const;

export const questionKindSchema = z.enum(QUESTION_KINDS);
export const languageSchema = z.enum(["js", "ts", "python"]);

export const rubricCriterionSchema = z
  .object({
    criterion: z.string().min(1),
    // Models frequently collapse the rubric label and its explanation into
    // `criterion`. Treat a missing description as the criterion text instead of
    // rejecting the whole batch.
    description: z.string().min(1).optional(),
    weight: z.number().min(0).max(10).optional(),
  })
  .strict()
  .transform((value) => ({
    ...value,
    description: value.description ?? value.criterion,
  }));

export const optionSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
  })
  .strict();

const itemObjectSchema = z
  .object({
    concept_id: z.string().min(1),
    kind: questionKindSchema,
    difficulty: z.number().int().min(1).max(5),
    est_seconds: z.number().int().min(20).max(1800),
    stem: z.string().min(8),
    payload: z.record(z.string(), z.unknown()),
    answer_key: z.record(z.string(), z.unknown()),
    rationale: z.string().min(1),
    explanation: z.string().min(1),
    rubric: z.array(rubricCriterionSchema).default([]),
    misconceptions: z.array(z.string()).default([]),
    language: languageSchema.nullable().default(null),
  })
  .strict();

export type QuestionItem = z.infer<typeof itemObjectSchema>;

function optionList(value: unknown): Array<{ id: string; label: string }> | null {
  const parsed = z.array(optionSchema).min(2).max(8).safeParse(value);
  return parsed.success ? parsed.data : null;
}

export const questionItemSchema = itemObjectSchema.superRefine((item, ctx) => {
  const options = optionList(item.payload.options);
  switch (item.kind) {
    case "mcq": {
      if (!options) {
        ctx.addIssue({ code: "custom", path: ["payload", "options"], message: "MCQ needs 2-8 options" });
        return;
      }
      const answer = z.string().safeParse(item.answer_key.option_id);
      if (!answer.success || !options.some((option) => option.id === answer.data)) {
        ctx.addIssue({
          code: "custom",
          path: ["answer_key", "option_id"],
          message: "MCQ answer must reference an option id",
        });
      }
      break;
    }
    case "multi": {
      if (!options) {
        ctx.addIssue({ code: "custom", path: ["payload", "options"], message: "Multi needs 2-8 options" });
        return;
      }
      const answer = z.array(z.string()).min(2).safeParse(item.answer_key.option_ids);
      if (!answer.success) {
        ctx.addIssue({
          code: "custom",
          path: ["answer_key", "option_ids"],
          message: "Multi needs at least two correct option ids",
        });
        return;
      }
      const ids = new Set(options.map((option) => option.id));
      if (!answer.data.every((id) => ids.has(id))) {
        ctx.addIssue({ code: "custom", path: ["answer_key", "option_ids"], message: "Unknown option id" });
      }
      break;
    }
    case "numeric": {
      const value = z.number().safeParse(item.answer_key.value);
      if (!value.success) {
        ctx.addIssue({ code: "custom", path: ["answer_key", "value"], message: "Numeric answer needs value" });
      }
      if (item.answer_key.tolerance !== undefined) {
        const tolerance = z.number().min(0).safeParse(item.answer_key.tolerance);
        if (!tolerance.success) {
          ctx.addIssue({
            code: "custom",
            path: ["answer_key", "tolerance"],
            message: "Tolerance must be a non-negative number",
          });
        }
      }
      break;
    }
    case "short": {
      const accepted = z.array(z.string().min(1)).min(1).safeParse(item.answer_key.accepted);
      if (!accepted.success) {
        ctx.addIssue({
          code: "custom",
          path: ["answer_key", "accepted"],
          message: "Short answer needs accepted variants",
        });
      }
      break;
    }
    case "ordering": {
      const list = z.array(z.string().min(1)).min(3).safeParse(item.payload.items);
      const order = z.array(z.string().min(1)).min(3).safeParse(item.answer_key.order);
      if (!list.success) {
        ctx.addIssue({ code: "custom", path: ["payload", "items"], message: "Ordering needs 3+ items" });
        return;
      }
      if (!order.success) {
        ctx.addIssue({ code: "custom", path: ["answer_key", "order"], message: "Ordering needs an order" });
        return;
      }
      const sortedList = [...list.data].sort().join("|");
      const sortedOrder = [...order.data].sort().join("|");
      if (sortedList !== sortedOrder) {
        ctx.addIssue({
          code: "custom",
          path: ["answer_key", "order"],
          message: "Ordering answer must permute payload items",
        });
      }
      break;
    }
    case "conceptual": {
      if (item.rubric.length < 1) {
        ctx.addIssue({ code: "custom", path: ["rubric"], message: "Conceptual item needs a rubric" });
      }
      break;
    }
    case "coding": {
      if (item.rubric.length < 3) {
        ctx.addIssue({ code: "custom", path: ["rubric"], message: "Coding item needs 3+ rubric criteria" });
      }
      if (!item.language) {
        ctx.addIssue({ code: "custom", path: ["language"], message: "Coding item needs a language" });
      }
      const starter = z.string().safeParse(item.payload.starter);
      const reference = z.string().min(5).safeParse(item.answer_key.reference);
      if (!starter.success) {
        ctx.addIssue({ code: "custom", path: ["payload", "starter"], message: "Coding item needs starter code" });
      }
      if (!reference.success) {
        ctx.addIssue({
          code: "custom",
          path: ["answer_key", "reference"],
          message: "Coding item needs a reference solution",
        });
      }
      if (item.language === "js" || item.language === "ts" || item.language === "python") {
        break;
      }
      ctx.addIssue({ code: "custom", path: ["language"], message: "Unsupported coding language" });
      break;
    }
    default:
      break;
  }
});

export const batchSchema = z
  .object({
    items: z.array(questionItemSchema).min(1).max(12),
  })
  .strict();

export const graphNodeSchema = z
  .object({
    temp_id: z.string().min(1),
    name: z.string().min(2),
    description: z.string().min(4),
    difficulty_band: z.number().int().min(1).max(5),
  })
  .strict();

export const graphSchema = z
  .object({
    scope_summary: z.string().min(10),
    nodes: z.array(graphNodeSchema).min(15).max(30),
    edges: z
      .array(
        z
          .object({
            from: z.string().min(1),
            to: z.string().min(1),
            kind: z.enum(["prerequisite", "related"]),
          })
          .strict(),
      )
      .max(90)
      .default([]),
  })
  .strict()
  .superRefine((value, ctx) => {
    const ids = new Set(value.nodes.map((node) => node.temp_id));
    if (ids.size !== value.nodes.length) {
      ctx.addIssue({ code: "custom", path: ["nodes"], message: "Duplicate temp_id" });
    }
    for (const [index, edge] of value.edges.entries()) {
      if (!ids.has(edge.from) || !ids.has(edge.to) || edge.from === edge.to) {
        ctx.addIssue({ code: "custom", path: ["edges", index], message: "Edge references invalid nodes" });
      }
    }
  });

export const verificationSchema = z
  .object({
    verdict: z.enum(["pass", "fix", "reject"]),
    notes: z.string().min(1),
    corrected_item: questionItemSchema.optional(),
  })
  .strict();

export const gradeEntrySchema = z
  .object({
    item_id: z.string().min(1),
    grade: z.number().int().min(0).max(3),
    criteria: z
      .array(
        z
          .object({
            criterion: z.string().min(1),
            met: z.boolean(),
            note: z.string().default(""),
          })
          .strict(),
      )
      .default([]),
    misconceptions: z.array(z.string()).default([]),
    feedback: z.string().min(1),
  })
  .strict();

export const gradeBatchSchema = z
  .object({
    items: z.array(gradeEntrySchema).min(1).max(4),
  })
  .strict();

export const coachSchema = z
  .object({
    clicked: z.string().min(4),
    shaky: z.string().min(4),
    next_focus: z.string().min(4),
    search_queries: z.array(z.string()).max(5).default([]),
  })
  .strict();

export const resourceListSchema = z
  .object({
    resources: z
      .array(
        z
          .object({
            title: z.string().min(2),
            url: z.string().url(),
            snippet: z.string().min(4),
            concept_name: z.string().min(1),
          })
          .strict(),
      )
      .min(1)
      .max(6),
  })
  .strict();

export function parseQuestionItem(value: unknown): QuestionItem {
  return questionItemSchema.parse(value);
}

export function safeParseQuestionItem(value: unknown) {
  return questionItemSchema.safeParse(value);
}
