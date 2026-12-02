import { eq } from "drizzle-orm";
import type { z } from "zod";
import { decryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import {
  providers,
  taskSlots,
  type AiTask,
  type ProviderRow,
} from "@/lib/db/schema";
import { AnthropicProvider } from "./anthropic";
import { OpenAiProvider } from "./openai";
import { recordUsage } from "./cost";
import { parseWithSchema } from "./json";
import { AiError, withRetry } from "./retry";

export type CompletionRequest = {
  prompt: string;
  system?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  jsonSchema?: { name: string; schema: Record<string, unknown> };
};

export type CompletionResult = {
  text: string;
  model: string;
  latencyMs: number;
  inputTokens?: number;
  outputTokens?: number;
};

export type CompletionChunk = { text: string };

export interface AiProvider {
  complete(request: CompletionRequest): Promise<CompletionResult>;
  stream(request: CompletionRequest): AsyncIterable<CompletionChunk>;
  testConnection(): Promise<{ ok: boolean; model: string; error?: string }>;
}

export function createProvider(row: ProviderRow, apiKey: string, model: string): AiProvider {
  const config = { baseUrl: row.base_url, apiKey, model };
  return row.kind === "anthropic" ? new AnthropicProvider(config) : new OpenAiProvider(config);
}

export function decryptProviderKey(row: ProviderRow): string {
  return decryptSecret({
    ciphertext: row.api_key_ciphertext,
    iv: row.key_iv,
    tag: row.key_tag,
  });
}

export type ResolvedProvider = {
  row: ProviderRow;
  provider: AiProvider;
  model: string;
  temperature: number;
  maxTokens: number;
  via: AiTask;
};

export function resolveProviders(task: AiTask): ResolvedProvider[] {
  const db = getDb();
  const slots = db.select().from(taskSlots).all();
  const providerRows = db.select().from(providers).all();
  if (providerRows.length === 0) {
    throw new AiError("No AI provider is configured. Add one in Settings.");
  }
  const slotMap = new Map(slots.map((slot) => [slot.task, slot]));
  const target = slotMap.get(task) ?? slotMap.get("planner");
  const planner = slotMap.get("planner");
  const orderedIds: Array<string | null | undefined> = [
    target?.provider_id,
    planner?.provider_id,
    ...providerRows.map((row) => row.id),
  ];
  const seen = new Set<string>();
  const result: ResolvedProvider[] = [];
  for (const id of orderedIds) {
    if (!id || seen.has(id)) continue;
    const row = providerRows.find((candidate) => candidate.id === id);
    if (!row) continue;
    seen.add(id);
    const model = target?.model_override || row.model;
    const apiKey = decryptProviderKey(row);
    result.push({
      row,
      provider: createProvider(row, apiKey, model),
      model,
      temperature: target?.temperature ?? 0.7,
      maxTokens: target?.max_tokens ?? 4096,
      via: task,
    });
  }
  if (result.length === 0) {
    throw new AiError("The configured AI providers are unavailable. Check Settings.");
  }
  return result;
}

export async function runTask(task: AiTask, request: CompletionRequest): Promise<CompletionResult> {
  const candidates = resolveProviders(task);
  let lastError: unknown;
  for (const candidate of candidates) {
    try {
      const result = await withRetry(
        () =>
          candidate.provider.complete({
            ...request,
            model: request.model ?? candidate.model,
            temperature: request.temperature ?? candidate.temperature,
            maxTokens: request.maxTokens ?? candidate.maxTokens,
          }),
        { attempts: 2 },
      );
      recordUsage({
        task,
        model: result.model,
        latencyMs: result.latencyMs,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        ok: true,
      });
      return result;
    } catch (error) {
      lastError = error;
      recordUsage({
        task,
        model: candidate.model,
        latencyMs: 0,
        ok: false,
        errorCode: error instanceof Error ? error.name : "unknown",
      });
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new AiError("All configured AI providers failed.");
}

export async function runTaskJson<T>(
  task: AiTask,
  request: CompletionRequest,
  schema: z.ZodType<T>,
  context: string,
): Promise<T> {
  const base: CompletionRequest = { ...request, json: true };
  const first = await runTask(task, base);
  const parsed = parseWithSchema(first.text, schema);
  if (parsed.ok) return parsed.value;

  let lastText = first.text;
  let lastError = parsed.error;

  try {
    const repaired = await runTask(task, {
      ...base,
      prompt: `The previous response was invalid for ${context}.

Validation error: ${lastError}

Return ONLY a corrected JSON value that satisfies the schema. No prose, no markdown fences.

Previous response:
${lastText.slice(0, 24_000)}`,
      temperature: 0,
    });
    lastText = repaired.text;
    const repairedParsed = parseWithSchema(repaired.text, schema);
    if (repairedParsed.ok) return repairedParsed.value;
    lastError = repairedParsed.error;
  } catch {
    lastError = "Repair response was not valid JSON.";
  }

  const retried = await runTask(task, {
    ...base,
    prompt: request.prompt,
    temperature: 0,
  });
  const retriedParsed = parseWithSchema(retried.text, schema);
  if (retriedParsed.ok) return retriedParsed.value;

  throw new AiError(
    `${context} returned invalid JSON after repair and retry: ${retriedParsed.error}`,
  );
}

export async function testProviderConnection(providerId: string): Promise<{
  ok: boolean;
  model: string;
  latencyMs?: number;
  error?: string;
}> {
  const db = getDb();
  const row = db.select().from(providers).where(eq(providers.id, providerId)).get();
  if (!row) return { ok: false, model: "", error: "Provider not found" };
  const provider = createProvider(row, decryptProviderKey(row), row.model);
  const started = Date.now();
  const result = await provider.testConnection();
  return { ...result, latencyMs: Date.now() - started };
}
