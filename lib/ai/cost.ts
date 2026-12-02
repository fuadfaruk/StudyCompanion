import { and, eq, gte } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { events, settings } from "@/lib/db/schema";
import { randomId } from "@/lib/crypto";

export class BudgetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BudgetError";
  }
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function estimateCostCents(inputTokens: number, outputTokens: number, model = ""): number {
  const strong = /opus|gpt-5|gpt-4\.1|sonnet|pro|o3|o4/i.test(model);
  const inputPer1k = strong ? 0.3 : 0.05;
  const outputPer1k = strong ? 1.2 : 0.2;
  const cents = (inputTokens / 1000) * inputPer1k + (outputTokens / 1000) * outputPer1k;
  return Math.max(0, Math.ceil(cents * 100) / 100);
}

export function estimateGenerationCost(prompt: string, itemCount: number, model = ""): number {
  return estimateCostCents(estimateTokens(prompt), itemCount * 420, model);
}

export function spentCentsLast30Days(): number {
  const db = getDb();
  const since = Date.now() - 30 * 24 * 60 * 60 * 1000;
  const rows = db
    .select({ payload: events.payload_json })
    .from(events)
    .where(and(eq(events.type, "ai_usage"), gte(events.created_at, since)))
    .all();
  return rows.reduce((total, row) => {
    const cents = Number(row.payload?.cost_cents ?? 0);
    return total + (Number.isFinite(cents) ? cents : 0);
  }, 0);
}

export function checkBudget(estimatedCents: number): {
  allowed: boolean;
  remainingCents: number;
  budgetCents: number;
  override: boolean;
} {
  const db = getDb();
  const row = db.select().from(settings).where(eq(settings.id, 1)).get();
  const budgetCents = row?.budget_cents ?? 2000;
  const override = row?.budget_override ?? false;
  const remainingCents = Math.max(0, budgetCents - spentCentsLast30Days());
  return {
    allowed: override || estimatedCents <= remainingCents,
    remainingCents,
    budgetCents,
    override,
  };
}

export function assertBudget(estimatedCents: number, context: string): void {
  const check = checkBudget(estimatedCents);
  if (!check.allowed) {
    throw new BudgetError(
      `${context} is estimated at ${estimatedCents.toFixed(2)}¢, which exceeds the remaining ${check.remainingCents.toFixed(2)}¢ of the ${check.budgetCents}¢ monthly budget. Raise the cap or enable the override in Settings.`,
    );
  }
}

export function recordUsage(input: {
  task: string;
  model: string;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
  costCents?: number;
  ok?: boolean;
  errorCode?: string;
}): void {
  const db = getDb();
  const cost =
    input.costCents ??
    estimateCostCents(input.inputTokens ?? 0, input.outputTokens ?? 0, input.model);
  db.insert(events)
    .values({
      id: randomId("evt_"),
      type: "ai_usage",
      payload_json: {
        task: input.task,
        model: input.model,
        latency_ms: input.latencyMs,
        input_tokens: input.inputTokens ?? 0,
        output_tokens: input.outputTokens ?? 0,
        cost_cents: cost,
        ok: input.ok ?? true,
        error_code: input.errorCode ?? null,
      },
      created_at: Date.now(),
    })
    .run();
}
