import type {
  AiProvider,
  CompletionChunk,
  CompletionRequest,
  CompletionResult,
} from "./provider";
import { AiError } from "./retry";

function endpoint(baseUrl: string): string {
  const clean = baseUrl.replace(/\/+$/, "");
  return clean.endsWith("/v1") ? `${clean}/messages` : `${clean}/v1/messages`;
}

type AnthropicResponse = {
  model?: string;
  content?: Array<{ type?: string; text?: string }>;
  usage?: { input_tokens?: number; output_tokens?: number };
  error?: { message?: string };
};

export class AnthropicProvider implements AiProvider {
  constructor(
    private readonly config: {
      baseUrl: string;
      apiKey: string;
      model: string;
    },
  ) {}

  private headers() {
    return {
      "Content-Type": "application/json",
      "x-api-key": this.config.apiKey,
      "anthropic-version": "2023-06-01",
    };
  }

  private body(request: CompletionRequest, stream: boolean) {
    const system = request.json
      ? `${request.system ?? ""}\nReturn only valid JSON. Do not wrap it in Markdown fences or add prose.`.trim()
      : request.system;
    return {
      model: request.model ?? this.config.model,
      max_tokens: request.maxTokens ?? 4096,
      temperature: request.temperature ?? 0.7,
      stream,
      ...(system ? { system } : {}),
      messages: [{ role: "user", content: request.prompt }],
    };
  }

  async complete(request: CompletionRequest): Promise<CompletionResult> {
    const started = Date.now();
    const response = await fetch(endpoint(this.config.baseUrl), {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(this.body(request, false)),
      signal: AbortSignal.timeout(180_000),
    });
    const text = await response.text();
    if (!response.ok) {
      let message = `Provider returned HTTP ${response.status}`;
      try {
        const parsed = JSON.parse(text) as AnthropicResponse;
        if (parsed.error?.message) message = parsed.error.message;
      } catch {
        message = `Provider returned HTTP ${response.status}`;
      }
      throw new AiError(message, response.status);
    }
    let parsed: AnthropicResponse;
    try {
      parsed = JSON.parse(text) as AnthropicResponse;
    } catch {
      throw new AiError("Provider returned a non-JSON response", response.status);
    }
    const content = (parsed.content ?? [])
      .filter((part) => part.type === "text" && part.text)
      .map((part) => part.text)
      .join("");
    if (!content.trim()) throw new AiError("Provider returned an empty completion", response.status);
    return {
      text: content,
      model: parsed.model ?? request.model ?? this.config.model,
      latencyMs: Date.now() - started,
      inputTokens: parsed.usage?.input_tokens,
      outputTokens: parsed.usage?.output_tokens,
    };
  }

  async *stream(request: CompletionRequest): AsyncIterable<CompletionChunk> {
    const response = await fetch(endpoint(this.config.baseUrl), {
      method: "POST",
      headers: this.headers(),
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
        try {
          const parsed = JSON.parse(data) as {
            type?: string;
            delta?: { type?: string; text?: string };
          };
          if (parsed.type === "content_block_delta" && parsed.delta?.text) {
            yield { text: parsed.delta.text };
          }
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
