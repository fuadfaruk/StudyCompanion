import type {
  ClientDebugEntry,
  ClientDebugInput,
} from "./types";

const MAX_ENTRIES = 150;
const MAX_STRING = 60_000;
const MAX_ARRAY = 150;
const MAX_DEPTH = 8;
const STORAGE_KEY = "sc-debug-client-entries";

const SECRET_KEY =
  /^(authorization|api[-_]?key|x-api-key|secret|password|token|searchApiKey|search_api_key|key|credential|credentials)$/i;

type Listener = () => void;

const listeners = new Set<Listener>();
let entries: ClientDebugEntry[] = [];
let hydrated = false;

export function clientDebugEnabled(): boolean {
  if (process.env.NEXT_PUBLIC_STUDYCOMPANION_DEBUG === "0") return false;
  if (process.env.NEXT_PUBLIC_STUDYCOMPANION_DEBUG === "1") return true;
  return process.env.NODE_ENV !== "production";
}

function newId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === "function") {
    return `cdbg_${cryptoApi.randomUUID()}`;
  }
  return `cdbg_${Date.now()}_${Math.random().toString(16).slice(2)}`;
}

function scrubSecrets(value: string): string {
  return value
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, "[redacted]")
    .replace(/gsk_[A-Za-z0-9_-]{8,}/g, "[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, "Bearer [redacted]");
}

function safeValue(value: unknown, seen = new WeakSet<object>(), depth = 0): unknown {
  if (depth > MAX_DEPTH) return "[max depth]";
  if (value === null || value === undefined) return value;
  if (typeof value === "string") {
    const scrubbed = scrubSecrets(value);
    return scrubbed.length > MAX_STRING
      ? `${scrubbed.slice(0, MAX_STRING)}\n…[truncated ${scrubbed.length - MAX_STRING} chars]`
      : scrubbed;
  }
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (typeof value === "bigint") return `${value.toString()}n`;
  if (typeof value === "function") return "[function]";
  if (value instanceof Error) {
    return { name: value.name, message: value.message, stack: value.stack };
  }
  if (typeof value === "object") {
    if (seen.has(value)) return "[circular]";
    seen.add(value);
    if (Array.isArray(value)) {
      return value.slice(0, MAX_ARRAY).map((entry) => safeValue(entry, seen, depth + 1));
    }
    const output: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      output[key] = SECRET_KEY.test(key) ? "[redacted]" : safeValue(entry, seen, depth + 1);
    }
    return output;
  }
  return String(value);
}

function persist(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  } catch {
    // Session storage can be full or disabled; the in-memory list still works.
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}

export function hydrateClientDebug(): void {
  if (hydrated || typeof window === "undefined") return;
  hydrated = true;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as ClientDebugEntry[];
    if (Array.isArray(parsed)) {
      entries = parsed.slice(-MAX_ENTRIES);
    }
  } catch {
    // Ignore malformed or unavailable storage.
  }
}

export function recordClientDebug(input: ClientDebugInput): void {
  if (!clientDebugEnabled()) return;
  hydrateClientDebug();
  const ts = Date.now();
  const entry: ClientDebugEntry = {
    id: newId(),
    ts,
    iso: new Date(ts).toISOString(),
    ...input,
    ...(input.request !== undefined ? { request: safeValue(input.request) } : {}),
    ...(input.response !== undefined ? { response: safeValue(input.response) } : {}),
    ...(input.responseText !== undefined
      ? { responseText: safeValue(input.responseText) as string }
      : {}),
  };
  entries = [...entries, entry].slice(-MAX_ENTRIES);
  persist();
  emit();
}

export function getClientDebugEntries(): ClientDebugEntry[] {
  hydrateClientDebug();
  return entries;
}

export function subscribeClientDebug(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function clearClientDebug(): void {
  entries = [];
  persist();
  emit();
}
