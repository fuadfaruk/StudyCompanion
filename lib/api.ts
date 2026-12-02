import { BudgetError } from "@/lib/ai/cost";
import { AiError } from "@/lib/ai/retry";

export class HttpError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "HttpError";
    this.status = status;
  }
}

export function jsonError(error: unknown): Response {
  if (error instanceof HttpError) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof BudgetError) {
    return Response.json({ error: error.message }, { status: 402 });
  }
  if (error instanceof AiError) {
    return Response.json({ error: error.message }, { status: 502 });
  }
  const message = error instanceof Error ? error.message : "Unexpected server error.";
  const safe = message
    .replace(/sk-[A-Za-z0-9_-]+/g, "[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]");
  return Response.json({ error: safe }, { status: 500 });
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
