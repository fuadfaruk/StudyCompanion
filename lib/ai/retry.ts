export class AiError extends Error {
  status?: number;
  code?: string;
  /** Provider-requested wait before retrying (from a Retry-After header). */
  retryAfterMs?: number;

  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = "AiError";
    this.status = status;
    this.code = code;
  }
}

export function isRateLimitError(error: unknown): error is AiError {
  if (!(error instanceof AiError)) return false;
  if (error.status === 429) return true;
  return error.code === "rate_limit_exceeded" || /rate.?limit/i.test(error.message);
}

/** Parses Retry-After (seconds or HTTP date) into a bounded millisecond delay. */
export function retryAfterMs(response: Response, capMs = 60_000): number | undefined {
  const header = response.headers.get("retry-after") ?? response.headers.get("x-ratelimit-reset-requests");
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds >= 0) {
    // x-ratelimit-reset-* may report a duration like "1s" or "200ms"; Number() rejects those.
    return Math.min(capMs, Math.max(0, seconds * 1000));
  }
  const duration = /^(\d+(?:\.\d+)?)(ms|s|m)$/i.exec(header.trim());
  if (duration) {
    const value = Number(duration[1]);
    const unit = duration[2].toLowerCase();
    const ms = unit === "ms" ? value : unit === "m" ? value * 60_000 : value * 1000;
    return Math.min(capMs, Math.max(0, ms));
  }
  const date = Date.parse(header);
  if (Number.isFinite(date)) return Math.min(capMs, Math.max(0, date - Date.now()));
  return undefined;
}

/**
 * Extracts a provider-suggested wait from an error body when no Retry-After
 * header is present, e.g. "Please try again in 9.5025s."
 */
export function retryHintFromMessage(message: string, capMs = 60_000): number | undefined {
  const match = /(?:try again|retry)(?:\s+after|\s+in)?\s+(\d+(?:\.\d+)?)\s*(ms|s|m)\b/i.exec(
    message,
  );
  if (!match) return undefined;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return undefined;
  const unit = match[2].toLowerCase();
  const ms = unit === "ms" ? value : unit === "m" ? value * 60_000 : value * 1000;
  return Math.min(capMs, Math.max(0, ms));
}

export class AiHaltedError extends AiError {
  constructor(message = "AI requests were stopped.") {
    super(message, 499, "halted");
    this.name = "AiHaltedError";
  }
}

export function isRetryable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error instanceof AiHaltedError) return false;
  const status = (error as AiError).status;
  if (status && (status === 408 || status === 409 || status === 429 || status >= 500)) return true;
  return /timeout|network|fetch failed|econnreset|etimedout|rate limit/i.test(error.message);
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withRetry<T>(
  fn: () => Promise<T>,
  options: {
    attempts?: number;
    baseDelayMs?: number;
    maxDelayMs?: number;
    onRetry?: (attempt: number, error: unknown) => void;
  } = {},
): Promise<T> {
  const attempts = options.attempts ?? 3;
  const baseDelay = options.baseDelayMs ?? 600;
  const maxDelay = options.maxDelayMs ?? 30_000;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isRetryable(error)) throw error;
      options.onRetry?.(attempt, error);
      const exponential = baseDelay * 2 ** (attempt - 1);
      const requested = isRateLimitError(error) ? (error.retryAfterMs ?? 0) : 0;
      const delay = Math.min(
        maxDelay,
        Math.max(exponential, requested) + Math.floor(Math.random() * 250),
      );
      await sleep(delay);
    }
  }
  throw lastError;
}
