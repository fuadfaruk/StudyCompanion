import { BudgetError } from "@/lib/ai/cost";
import { AiError, AiHaltedError } from "@/lib/ai/retry";
import { debugLog } from "@/lib/debug/server";

export class HttpError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

function safeMessage(message: string): string {
  return message
    .replace(/sk-[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/gsk_[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]");
}

function errorResponse(message: string, status: number, error: unknown): Response {
  const safe = safeMessage(message);
  debugLog({
    level: status >= 500 ? "error" : "warn",
    scope: "api",
    event: "error.response",
    message: safe,
    error,
    data: { status },
  });
  return Response.json({ error: safe }, { status });
}

export function jsonError(error: unknown): Response {
  if (error instanceof HttpError) {
    return errorResponse(error.message, error.status, error);
  }
  if (error instanceof AiHaltedError) {
    return errorResponse(error.message, 409, error);
  }
  if (error instanceof AiError && error.status === 429) {
    return errorResponse(
      error.message ||
        "The AI provider is rate limiting requests. Wait a moment, then retry.",
      429,
      error,
    );
  }
  if (error instanceof BudgetError) {
    return errorResponse(error.message, 402, error);
  }
  if (error instanceof AiError) {
    return errorResponse(error.message, 502, error);
  }
  const message = error instanceof Error ? error.message : "Unexpected server error.";
  return errorResponse(message, 500, error);
}

export async function readJson<T>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    throw new HttpError("Request body must be valid JSON.", 400);
  }
}

export function requireString(value: unknown, field: string, max = 500): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new HttpError(`${field} is required.`, 400);
  }
  if (value.length > max) throw new HttpError(`${field} is too long.`, 400);
  return value.trim();
}
