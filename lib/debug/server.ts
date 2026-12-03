import fs from "node:fs";
import path from "node:path";
import type {
  DebugEntry,
  DebugError,
  DebugLogInput,
} from "./types";

const MAX_BUFFER = 500;
const MAX_STRING = 120_000;
const MAX_ARRAY = 200;
const MAX_DEPTH = 10;

// Header/field names that should never be written verbatim to a debug log.
const SECRET_KEY =
  /^(authorization|api[-_]?key|x-api-key|secret|password|token|ciphertext|key_iv|key_tag|search_api_key_ciphertext|search_key_iv|search_key_tag|.*_ciphertext|.*_iv|.*_tag)$/i;

type DebugState = {
  buffer: DebugEntry[];
  hydrated: boolean;
  seq: number;
};

const globalForDebug = globalThis as typeof globalThis & {
  __studyCompanionDebug?: DebugState;
};

function state(): DebugState {
  if (!globalForDebug.__studyCompanionDebug) {
    globalForDebug.__studyCompanionDebug = { buffer: [], hydrated: false, seq: 0 };
  }
  return globalForDebug.__studyCompanionDebug;
}

/**
 * The inspector (server-side capture) is on in development by default. Set
 * STUDYCOMPANION_DEBUG=1 to force it on in a production build, or
 * STUDYCOMPANION_DEBUG=0 to turn it off in development.
 */
export function debugEnabled(): boolean {
  const flag = process.env.STUDYCOMPANION_DEBUG;
  if (flag === "0") return false;
  if (flag === "1") return true;
  if (process.env.NODE_ENV === "test") return false;
  return process.env.NODE_ENV !== "production";
}

export function debugLogDir(): string {
  return process.env.STUDYCOMPANION_LOG_DIR
    ? path.resolve(process.env.STUDYCOMPANION_LOG_DIR)
    : path.join(process.cwd(), "logs");
}

export function debugLogPath(): string {
  return path.join(debugLogDir(), "debug.jsonl");
}

function scrubSecrets(value: string): string {
  return value
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, "[redacted]")
    .replace(/gsk_[A-Za-z0-9_-]{8,}/g, "[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]");
}

function truncate(value: string): string {
  if (value.length <= MAX_STRING) return value;
  return `${value.slice(0, MAX_STRING)}\n…[truncated ${value.length - MAX_STRING} chars]`;
}

export function serializeError(error: unknown): DebugError {
  if (error instanceof Error) {
    const extra = error as Error & { status?: unknown; code?: unknown };
    return {
      name: error.name,
      message: truncate(scrubSecrets(error.message)),
      stack: error.stack ? truncate(error.stack) : undefined,
      status: typeof extra.status === "number" ? extra.status : undefined,
      code: typeof extra.code === "string" ? extra.code : undefined,
    };
  }
  if (typeof error === "string") {
    return { name: "Error", message: truncate(scrubSecrets(error)) };
  }
  try {
    return { name: "UnknownError", message: truncate(scrubSecrets(JSON.stringify(error))) };
  } catch {
    return { name: "UnknownError", message: String(error) };
  }
}

function sanitize(value: unknown, depth = 0): unknown {
  if (depth > MAX_DEPTH) return "[max depth]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") return truncate(scrubSecrets(value));
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return `${value.toString()}n`;
  if (typeof value === "function") return "[function]";
  if (value instanceof Error) return serializeError(value);
  if (Array.isArray(value)) {
    return value.slice(0, MAX_ARRAY).map((entry) => sanitize(entry, depth + 1));
  }
  if (typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      output[key] = SECRET_KEY.test(key) ? "[redacted]" : sanitize(entry, depth + 1);
    }
    return output;
  }
  return String(value);
}

function hydrate(): void {
  const current = state();
  if (current.hydrated) return;
  current.hydrated = true;
  if (!debugEnabled()) return;
  try {
    const file = debugLogPath();
    if (!fs.existsSync(file)) return;
    const stat = fs.statSync(file);
    if (stat.size === 0) return;
    const length = Math.min(stat.size, 512 * 1024);
    const start = Math.max(0, stat.size - length);
    const buffer = Buffer.alloc(length);
    const fd = fs.openSync(file, "r");
    try {
      fs.readSync(fd, buffer, 0, length, start);
    } finally {
      fs.closeSync(fd);
    }
    for (const line of buffer.toString("utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        const entry = JSON.parse(line) as DebugEntry;
        if (entry && typeof entry.id === "string" && typeof entry.ts === "number") {
          current.buffer.push(entry);
        }
      } catch {
        // A partial first line can happen when tailing a large file.
      }
    }
    if (current.buffer.length > MAX_BUFFER) {
      current.buffer.splice(0, current.buffer.length - MAX_BUFFER);
    }
  } catch {
    // Debug logging must never break the app.
  }
}

export function debugLog(input: DebugLogInput): DebugEntry | null {
  if (!debugEnabled()) return null;
  hydrate();
  const current = state();
  const ts = Date.now();
  const entry: DebugEntry = {
    id: `dbg_${ts}_${(current.seq += 1)}`,
    ts,
    iso: new Date(ts).toISOString(),
    level: input.level ?? "info",
    scope: input.scope,
    event: input.event,
    ...(input.message ? { message: truncate(scrubSecrets(input.message)) } : {}),
    ...(input.durationMs !== undefined
      ? { durationMs: Math.max(0, Math.round(input.durationMs)) }
      : {}),
    ...(input.data !== undefined ? { data: sanitize(input.data) } : {}),
    ...(input.request !== undefined ? { request: sanitize(input.request) } : {}),
    ...(input.response !== undefined ? { response: sanitize(input.response) } : {}),
    ...(input.responseText !== undefined
      ? { responseText: truncate(scrubSecrets(input.responseText)) }
      : {}),
    ...(input.error !== undefined ? { error: serializeError(input.error) } : {}),
  };

  current.buffer.push(entry);
  if (current.buffer.length > MAX_BUFFER) {
    current.buffer.splice(0, current.buffer.length - MAX_BUFFER);
  }

  try {
    fs.mkdirSync(debugLogDir(), { recursive: true });
    fs.appendFileSync(debugLogPath(), `${JSON.stringify(entry)}\n`, "utf8");
  } catch {
    // Disk errors must not take down a run; the in-memory ring still works.
  }

  return entry;
}

export function debugLogError(
  scope: string,
  event: string,
  error: unknown,
  data?: unknown,
): void {
  debugLog({ level: "error", scope, event, error, data });
}

export function readDebugLogs(limit = 300): DebugEntry[] {
  if (!debugEnabled()) return [];
  hydrate();
  const current = state();
  const capped = Math.max(1, Math.min(1000, limit));
  return current.buffer.slice(-capped);
}

export function clearDebugLogs(): void {
  const current = state();
  current.buffer.length = 0;
  current.hydrated = true;
  try {
    fs.mkdirSync(debugLogDir(), { recursive: true });
    fs.writeFileSync(debugLogPath(), "", "utf8");
  } catch {
    // Ignore.
  }
}
