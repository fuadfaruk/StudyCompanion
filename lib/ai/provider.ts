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
import { AiError, AiHaltedError, withRetry } from "./retry";
import { assertAiActive, isAiHalted } from "./control";
import { debugLog } from "@/lib/debug/server";

export type CompletionRequest = {
  prompt: string;
  system?: string;
  model?: string;
  temperature?: number;
  maxTokens?: number;
  json?: boolean;
  jsonSchema?: { name: string; schema: Record<string, unknown> };
  /** Set by runTask so the provider adapters can tag raw request/response logs. */
  task?: string;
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
    debugLog({
      level: "error",
      scope: "ai",
      event: "providers.none",
      message: "No AI provider is configured.",
      data: { task },
    });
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
    debugLog({
      level: "error",
      scope: "ai",
      event: "providers.unavailable",
      message: "No resolvable AI provider candidate.",
      data: { task, slot: target ?? null },
    });
    throw new AiError("The configured AI providers are unavailable. Check Settings.");
  }
  debugLog({
    scope: "ai",
    event: "providers.resolve",
    data: {
      task,
      slot: target ?? null,
      providers: providerRows.map((row) => ({
        id: row.id,
        label: row.label,
        kind: row.kind,
        baseUrl: row.base_url,
        model: row.model,
      })),
      candidates: result.map((candidate) => ({
        id: candidate.row.id,
        label: candidate.row.label,
        kind: candidate.row.kind,
        model: candidate.model,
        temperature: candidate.temperature,
        maxTokens: candidate.maxTokens,
      })),
    },
  });
  return result;
}

export async function runTask(task: AiTask, request: CompletionRequest): Promise<CompletionResult> {
  assertAiActive();
  const candidates = resolveProviders(task);
  debugLog({
    scope: "ai",
    event: "task.start",
    message: `${task} → ${candidates.length} candidate(s)`,
    data: {
      task,
      json: Boolean(request.json),
      promptChars: request.prompt.length,
      systemChars: request.system?.length ?? 0,
      requestedModel: request.model ?? null,
      requestedTemperature: request.temperature ?? null,
      requestedMaxTokens: request.maxTokens ?? null,
      candidates: candidates.map((candidate) => ({
        id: candidate.row.id,
        label: candidate.row.label,
        model: candidate.model,
      })),
    },
  });
  let lastError: unknown;
  for (const candidate of candidates) {
    assertAiActive();
    try {
      const result = await withRetry(
        () =>
          candidate.provider.complete({
            ...request,
            task,
            model: request.model ?? candidate.model,
            temperature: request.temperature ?? candidate.temperature,
            maxTokens: request.maxTokens ?? candidate.maxTokens,
          }),
        {
          attempts: 2,
          onRetry: (attempt, error) => {
            debugLog({
              level: "warn",
              scope: "ai",
              event: "task.retry",
              message: `${task} retry ${attempt} via ${candidate.row.label}`,
              error,
              data: { task, providerId: candidate.row.id, model: candidate.model },
            });
          },
        },
      );
      debugLog({
        scope: "ai",
        event: "task.success",
        message: `${task} via ${candidate.row.label}`,
        durationMs: result.latencyMs,
        data: {
          task,
          providerId: candidate.row.id,
          model: result.model,
          inputTokens: result.inputTokens ?? 0,
          outputTokens: result.outputTokens ?? 0,
          textChars: result.text.length,
        },
      });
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
      debugLog({
        level: "error",
        scope: "ai",
        event: "task.attempt.failed",
        message: `${task} failed via ${candidate.row.label}`,
        error,
        data: { task, providerId: candidate.row.id, model: candidate.model },
      });
      recordUsage({
        task,
        model: candidate.model,
        latencyMs: 0,
        ok: false,
        errorCode: error instanceof Error ? error.name : "unknown",
      });
      if (error instanceof AiHaltedError || isAiHalted()) {
        throw error instanceof AiHaltedError
          ? error
          : new AiHaltedError("AI requests were stopped.");
      }
    }
  }
  debugLog({
    level: "error",
    scope: "ai",
    event: "task.failed",
    message: `${task} failed on every configured provider`,
    error: lastError,
    data: { task, candidates: candidates.map((candidate) => candidate.row.id) },
  });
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
  if (parsed.ok) {
    debugLog({
      scope: "ai",
      event: "json.ok",
      message: `${context} matched the schema`,
      data: { task, context, strategy: parsed.strategy, textChars: first.text.length },
    });
    return parsed.value;
  }

  debugLog({
    level: "warn",
    scope: "ai",
    event: "json.invalid",
    message: `${context} did not match its schema`,
    data: {
      task,
      context,
      validationError: parsed.error,
      rawResponse: first.text,
    },
  });

  let lastText = first.text;
  let lastError = parsed.error;

  try {
    assertAiActive();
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
    if (repairedParsed.ok) {
      debugLog({
        scope: "ai",
        event: "json.repair.ok",
        message: `${context} repaired successfully`,
        data: { task, context, strategy: repairedParsed.strategy },
      });
      return repairedParsed.value;
    }
    lastError = repairedParsed.error;
    debugLog({
      level: "warn",
      scope: "ai",
      event: "json.repair.invalid",
      message: `${context} repair still did not match the schema`,
      data: { task, context, validationError: repairedParsed.error, rawResponse: repaired.text },
    });
  } catch (error) {
    if (error instanceof AiHaltedError || isAiHalted()) {
      throw error instanceof AiHaltedError
        ? error
        : new AiHaltedError("AI requests were stopped.");
    }
    lastError = "Repair response was not valid JSON.";
    debugLog({
      level: "warn",
      scope: "ai",
      event: "json.repair.error",
      message: `${context} repair request failed`,
      error,
      data: { task, context },
    });
  }

  assertAiActive();
  const retried = await runTask(task, {
    ...base,
    prompt: request.prompt,
    temperature: 0,
  });
  const retriedParsed = parseWithSchema(retried.text, schema);
  if (retriedParsed.ok) {
    debugLog({
      scope: "ai",
      event: "json.retry.ok",
      message: `${context} matched after a clean retry`,
      data: { task, context, strategy: retriedParsed.strategy },
    });
    return retriedParsed.value;
  }

  debugLog({
    level: "error",
    scope: "ai",
    event: "json.failed",
    message: `${context} returned invalid JSON after repair and retry`,
    data: {
      task,
      context,
      validationError: retriedParsed.error,
      rawResponse: retried.text,
    },
  });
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
