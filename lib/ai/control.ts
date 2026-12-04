import { debugLog } from "@/lib/debug/server";
import { AiError, AiHaltedError } from "./retry";

const DEFAULT_REQUEST_GAP_MS = 6_000;
const DEFAULT_TIMEOUT_MS = 180_000;

type AiControlState = {
  halted: boolean;
  haltedAt: number | null;
  reason: string | null;
  controllers: Set<AbortController>;
  gate: Promise<void>;
  lastStartedAt: number;
  lastFinishedAt: number;
  rateLimitedUntil: number;
};

const globalForControl = globalThis as typeof globalThis & {
  __studyCompanionAiControl?: AiControlState;
};

function state(): AiControlState {
  if (!globalForControl.__studyCompanionAiControl) {
    globalForControl.__studyCompanionAiControl = {
      halted: false,
      haltedAt: null,
      reason: null,
      controllers: new Set(),
      gate: Promise.resolve(),
      lastStartedAt: 0,
      lastFinishedAt: 0,
      rateLimitedUntil: 0,
    };
  }
  return globalForControl.__studyCompanionAiControl;
}

export function aiRequestGapMs(): number {
  const raw = process.env.STUDYCOMPANION_AI_REQUEST_GAP_MS;
  if (raw !== undefined && raw.trim() !== "") {
    const value = Number(raw);
    if (Number.isFinite(value) && value >= 0) return value;
  }
  if (process.env.NODE_ENV === "test") return 0;
  return DEFAULT_REQUEST_GAP_MS;
}

export function isAiHalted(): boolean {
  return state().halted;
}

export function aiHaltReason(): string | null {
  return state().reason;
}

/**
 * Records a provider rate-limit response so every queued request waits at least
 * that long before starting. Prevents a 429 from turning into a retry storm.
 */
export function noteRateLimit(delayMs = 5_000): void {
  const current = state();
  const until = Date.now() + Math.max(1_000, Math.min(delayMs, 60_000));
  if (until > current.rateLimitedUntil) {
    current.rateLimitedUntil = until;
  }
}

export function assertAiActive(): void {
  const current = state();
  if (current.halted) {
    throw new AiHaltedError(current.reason ?? "AI requests were stopped.");
  }
}

export function haltAiRequests(reason = "Stopped by you."): void {
  const current = state();
  current.halted = true;
  current.haltedAt = Date.now();
  current.reason = reason;
  const controllers = [...current.controllers];
  current.controllers.clear();
  for (const controller of controllers) {
    try {
      controller.abort(new AiHaltedError(reason));
    } catch {
      // An already-aborted request needs no further work.
    }
  }
  debugLog({
    level: "warn",
    scope: "ai",
    event: "control.halted",
    message: reason,
    data: { abortedRequests: controllers.length },
  });
}

export function resumeAiRequests(reason = "AI requests resumed."): void {
  const current = state();
  const wasHalted = current.halted;
  current.halted = false;
  current.haltedAt = null;
  current.reason = null;
  if (wasHalted) {
    debugLog({
      scope: "ai",
      event: "control.resumed",
      message: reason,
    });
  }
}

export function registerHaltController(controller: AbortController): () => void {
  const current = state();
  current.controllers.add(controller);
  return () => current.controllers.delete(controller);
}

function abortReason(signal: AbortSignal): Error {
  if (isAiHalted()) return new AiHaltedError(aiHaltReason() ?? "AI requests were stopped.");
  const reason = signal.reason;
  if (reason instanceof AiHaltedError) return reason;
  if (reason instanceof Error) return reason;
  return new AiError("Provider request was aborted.");
}

export function normalizeRequestError(error: unknown, signal: AbortSignal): Error {
  if (isAiHalted()) {
    return new AiHaltedError(aiHaltReason() ?? "AI requests were stopped.");
  }
  if (error instanceof AiHaltedError) return error;
  if (signal.aborted) return abortReason(signal);
  if (error instanceof Error) return error;
  return new AiError("Provider request failed.");
}

function abortableDelay(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(abortReason(signal));
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    const onAbort = () => {
      cleanup();
      reject(abortReason(signal));
    };
    const cleanup = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

async function awaitRequestSlot(signal: AbortSignal): Promise<void> {
  const current = state();
  const previous = current.gate;
  let release!: () => void;
  current.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  try {
    await previous;
    assertAiActive();
    if (signal.aborted) throw abortReason(signal);
    // Measure the gap from whichever happened most recently: the last request
    // start or its completion. Long-running completions no longer consume the
    // entire gap, which is what caused back-to-back calls to trip TPM limits.
    const lastActivityAt = Math.max(current.lastStartedAt, current.lastFinishedAt);
    const waitMs = Math.max(
      lastActivityAt + aiRequestGapMs() - Date.now(),
      current.rateLimitedUntil - Date.now(),
    );
    if (waitMs > 0) {
      debugLog({
        scope: "ai",
        event: "control.spacing",
        message: `Waiting ${Math.round(waitMs)}ms before the next AI request`,
        data: { waitMs },
      });
      await abortableDelay(waitMs, signal);
    }
    assertAiActive();
    if (signal.aborted) throw abortReason(signal);
    current.lastStartedAt = Date.now();
  } finally {
    release();
  }
}

export type AiRequestHandle = {
  signal: AbortSignal;
  cleanup: () => void;
};

/**
 * Waits for the global AI request slot (2.5s between request starts) and returns
 * an abort signal that is cancelled by either a timeout or a global stop.
 */
export async function beginAiRequest(
  timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<AiRequestHandle> {
  assertAiActive();
  const controller = new AbortController();
  const unregister = registerHaltController(controller);
  const timeout = setTimeout(() => {
    controller.abort(
      new AiError(`Provider request timed out after ${Math.round(timeoutMs / 1000)}s.`),
    );
  }, timeoutMs);
  const cleanup = () => {
    clearTimeout(timeout);
    unregister();
    state().lastFinishedAt = Date.now();
  };
  try {
    await awaitRequestSlot(controller.signal);
    if (controller.signal.aborted) throw abortReason(controller.signal);
    return { signal: controller.signal, cleanup };
  } catch (error) {
    cleanup();
    throw normalizeRequestError(error, controller.signal);
  }
}
