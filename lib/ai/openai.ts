import type {
  AiProvider,
  CompletionChunk,
  CompletionRequest,
  CompletionResult,
} from "./provider";
import { AiError } from "./retry";

function endpoint(baseUrl: string, suffix: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${suffix}`;
}

type OpenAiResponse = {
  model?: string;
  choices?: Array<{ message?: { content?: string | null } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string; code?: string };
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
    const response = await fetch(endpoint(this.config.baseUrl, "/chat/completions"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify(this.body(request, false)),
      signal: AbortSignal.timeout(180_000),
    });
    const text = await response.text();
    if (!response.ok) {
      let message = `Provider returned HTTP ${response.status}`;
      try {
        const parsed = JSON.parse(text) as OpenAiResponse;
        if (parsed.error?.message) message = parsed.error.message;
      } catch {
        message = `Provider returned HTTP ${response.status}`;
      }
      throw new AiError(message, response.status);
    }
    let parsed: OpenAiResponse;
    try {
      parsed = JSON.parse(text) as OpenAiResponse;
    } catch {
      throw new AiError("Provider returned a non-JSON response", response.status);
    }
    const content = parsed.choices?.[0]?.message?.content ?? "";
    if (!content.trim()) throw new AiError("Provider returned an empty completion", response.status);
    return {
      text: content,
      model: parsed.model ?? request.model ?? this.config.model,
      latencyMs: Date.now() - started,
      inputTokens: parsed.usage?.prompt_tokens,
      outputTokens: parsed.usage?.completion_tokens,
    };
  }

  async *stream(request: CompletionRequest): AsyncIterable<CompletionChunk> {
    const response = await fetch(endpoint(this.config.baseUrl, "/chat/completions"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${this.config.apiKey}`,
      },
      body: JSON.stringify(this.body(request, true)),
      signal: AbortSignal.timeout(180_000),
    });
    if (!response.ok || !response.body) {
      const text = await response.text().catch(() => "");
      throw new AiError(`Provider stream failed (${response.status}): ${text.slice(0, 180)}`, response.status);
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
