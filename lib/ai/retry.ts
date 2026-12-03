export class AiError extends Error {
  status?: number;
  code?: string;

  constructor(message: string, status?: number, code?: string) {
    super(message);
    this.name = "AiError";
    this.status = status;
    this.code = code;
  }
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
  options: { attempts?: number; baseDelayMs?: number; onRetry?: (attempt: number, error: unknown) => void } = {},
): Promise<T> {
  const attempts = options.attempts ?? 3;
  const baseDelay = options.baseDelayMs ?? 600;
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (attempt >= attempts || !isRetryable(error)) throw error;
      options.onRetry?.(attempt, error);
      const delay = baseDelay * 2 ** (attempt - 1) + Math.floor(Math.random() * 250);
      await sleep(delay);
    }
  }
  throw lastError;
}
