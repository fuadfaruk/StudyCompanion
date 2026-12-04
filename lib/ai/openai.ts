import type {
  AiProvider,
  CompletionChunk,
  CompletionRequest,
  CompletionResult,
} from "./provider";
import { AiError, retryAfterMs, retryHintFromMessage } from "./retry";
import { beginAiRequest, noteRateLimit, normalizeRequestError } from "./control";
import { debugLog } from "@/lib/debug/server";

function endpoint(baseUrl: string, suffix: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${suffix}`;
}

type OpenAiResponse = {
  model?: string;
  choices?: Array<{ message?: { content?: string | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string; code?: string; type?: string };
};

export class OpenAiProvider implements AiProvider {
  constructor(
    private readonly config: {
      baseUrl: string;
      apiKey: string;
      model: string;
    },
  ) {}

  private body(request: CompletionRequest, stream: boolean) {
    const messages: Array<{ role: string; content: string }> = [];
    if (request.system) messages.push({ role: "system", content: request.system });
    messages.push({ role: "user", content: request.prompt });
    return {
      model: request.model ?? this.config.model,
      messages,
      temperature: request.temperature ?? 0.7,
      max_tokens: request.maxTokens ?? 4096,
      stream,
      ...(request.jsonSchema
        ? {
            response_format: {
              type: "json_schema",
              json_schema: {
                name: request.jsonSchema.name,
                strict: true,
                schema: request.jsonSchema.schema,
              },
            },
          }
        : request.json
          ? { response_format: { type: "json_object" } }
          : {}),
    };
  }

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    const started = Date.now();
    const url = endpoint(this.config.baseUrl, "/chat/completions");
    const requestBody = this.body(request, false);
    const logContext = {
      provider: "openai",
      baseUrl: this.config.baseUrl,
      endpoint: url,
      task: request.task ?? null,
      model: requestBody.model,
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer [redacted]",
      },
    };
    const handle = await beginAiRequest();
    try {
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.config.apiKey}`,
          },
          body: JSON.stringify(requestBody),
          signal: handle.signal,
        });
      } catch (error) {
        const normalized = normalizeRequestError(error, handle.signal);
        debugLog({
          level: "error",
          scope: "ai",
          event: "provider.network_error",
          message: `${request.task ?? "completion"} request could not be sent`,
          durationMs: Date.now() - started,
          error: normalized,
          data: logContext,
          request: requestBody,
        });
        throw normalized;
      }
      let text = "";
      try {
        text = await response.text();
      } catch (error) {
        const normalized = normalizeRequestError(error, handle.signal);
        debugLog({
          level: "error",
          scope: "ai",
          event: "provider.read_error",
          message: `${request.task ?? "completion"} response body could not be read`,
          durationMs: Date.now() - started,
          error: normalized,
          data: { ...logContext, status: response.status },
          request: requestBody,
        });
        throw normalized;
      }
      debugLog({
        level: response.ok ? "info" : "warn",
        scope: "ai",
        event: response.ok ? "provider.response" : "provider.http_error",
        message: `${request.task ?? "completion"} → HTTP ${response.status}`,
        durationMs: Date.now() - started,
        data: { ...logContext, status: response.status, ok: response.ok },
        request: requestBody,
        responseText: text,
      });
      if (!response.ok) {
        let message = `Provider returned HTTP ${response.status}`;
        let code: string | undefined;
        try {
          const parsed = JSON.parse(text) as OpenAiResponse;
          if (parsed.error?.message) message = parsed.error.message;
          code = parsed.error?.code ?? parsed.error?.type;
        } catch {
          message = `Provider returned HTTP ${response.status}`;
        }
        const error = new AiError(message, response.status, code);
        if (response.status === 429) {
          error.retryAfterMs = retryAfterMs(response) ?? retryHintFromMessage(message);
          noteRateLimit(error.retryAfterMs ?? 5_000);
          error.message = `Provider rate limit reached (429). ${message}`;
        }
        throw error;
      }
      let parsed: OpenAiResponse;
      try {
        parsed = JSON.parse(text) as OpenAiResponse;
      } catch {
        throw new AiError("Provider returned a non-JSON response", response.status);
      }
      const content = parsed.choices?.[0]?.message?.content ?? "";
      if (!content.trim()) {
        debugLog({
          level: "warn",
          scope: "ai",
          event: "provider.empty_content",
          message: `${request.task ?? "completion"} returned an empty message`,
          data: {
            ...logContext,
            status: response.status,
            finishReason: (parsed as { choices?: Array<{ finish_reason?: string }> }).choices?.[0]
              ?.finish_reason,
            responseKeys: Object.keys(parsed),
          },
        });
        throw new AiError("Provider returned an empty completion", response.status);
      }
      return {
        text: content,
        model: parsed.model ?? request.model ?? this.config.model,
        latencyMs: Date.now() - started,
        inputTokens: parsed.usage?.prompt_tokens,
        outputTokens: parsed.usage?.completion_tokens,
      };
    } finally {
      handle.cleanup();
    }
  }

  async *stream(request: CompletionRequest): AsyncIterable<CompletionChunk> {
    const started = Date.now();
    const url = endpoint(this.config.baseUrl, "/chat/completions");
    const requestBody = this.body(request, true);
    const handle = await beginAiRequest();
    try {
      let response: Response;
      try {
        response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${this.config.apiKey}`,
          },
          body: JSON.stringify(requestBody),
          signal: handle.signal,
        });
      } catch (error) {
        throw normalizeRequestError(error, handle.signal);
      }
      debugLog({
        level: response.ok ? "info" : "warn",
        scope: "ai",
        event: response.ok ? "provider.stream_open" : "provider.stream_error",
        message: `${request.task ?? "completion"} stream → HTTP ${response.status}`,
        durationMs: Date.now() - started,
        data: {
          provider: "openai",
          endpoint: url,
          task: request.task ?? null,
          model: requestBody.model,
          status: response.status,
          ok: response.ok,
        },
        request: requestBody,
      });
      if (!response.ok || !response.body) {
        const text = await response.text().catch(() => "");
        debugLog({
          level: "error",
          scope: "ai",
          event: "provider.stream_error_body",
          message: `${request.task ?? "completion"} stream failed`,
          data: { status: response.status },
          responseText: text,
        });
        const error = new AiError(
          `Provider stream failed (${response.status}): ${text.slice(0, 180)}`,
          response.status,
        );
        if (response.status === 429) {
          error.retryAfterMs = retryAfterMs(response) ?? retryHintFromMessage(text);
          noteRateLimit(error.retryAfterMs ?? 5_000);
          error.message = `Provider rate limit reached (429). ${text.slice(0, 180)}`;
        }
        throw error;
      }
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith("data:")) continue;
          const data = trimmed.slice(5).trim();
          if (data === "[DONE]") return;
          try {
            const parsed = JSON.parse(data) as {
              choices?: Array<{ delta?: { content?: string } }>;
            };
            const chunk = parsed.choices?.[0]?.delta?.content;
            if (chunk) yield { text: chunk };
          } catch {
            continue;
          }
        }
      }
    } finally {
      handle.cleanup();
    }
  }

  async testConnection(): Promise<{ ok: boolean; model: string; error?: string }> {
    try {
      const result = await this.complete({
        prompt: "Reply with exactly: OK",
        maxTokens: 8,
        temperature: 0,
      });
      return { ok: true, model: result.model };
    } catch (error) {
      return {
        ok: false,
        model: this.config.model,
        error: error instanceof Error ? error.message : "Unknown connection error",
      };
    }
  }
}
