import { afterEach, describe, expect, it } from "vitest";
import {
  AiError,
  AiHaltedError,
  isRateLimitError,
  isRetryable,
  retryAfterMs,
  retryHintFromMessage,
  withRetry,
} from "@/lib/ai/retry";
import {
  assertAiActive,
  beginAiRequest,
  haltAiRequests,
  isAiHalted,
  resumeAiRequests,
} from "@/lib/ai/control";

afterEach(() => {
  resumeAiRequests();
  delete process.env.STUDYCOMPANION_AI_REQUEST_GAP_MS;
});

describe("AI request control", () => {
  it("halts, aborts in-flight requests, and resumes", async () => {
    resumeAiRequests();
    const handle = await beginAiRequest();
    expect(isAiHalted()).toBe(false);

    haltAiRequests("Stopped in a test.");
    expect(isAiHalted()).toBe(true);
    expect(handle.signal.aborted).toBe(true);
    expect(() => assertAiActive()).toThrow(AiHaltedError);

    handle.cleanup();
    resumeAiRequests();
    expect(isAiHalted()).toBe(false);
    expect(() => assertAiActive()).not.toThrow();
  });

  it("does not retry a halted request", () => {
    expect(isRetryable(new AiHaltedError("Stopped."))).toBe(false);
    expect(isRetryable(new Error("rate limit"))).toBe(true);
  });

  it("recognizes rate limit failures and parses Retry-After", () => {
    const seconds = new AiError("slow down", 429, "rate_limit_exceeded");
    expect(isRateLimitError(seconds)).toBe(true);
    expect(
      retryAfterMs(new Response(null, { status: 429, headers: { "retry-after": "2" } })),
    ).toBe(2_000);
    expect(
      retryAfterMs(new Response(null, { status: 429, headers: { "retry-after": "250ms" } })),
    ).toBe(250);
    expect(isRateLimitError(new AiError("bad request", 400))).toBe(false);
  });

  it("parses a retry hint from a provider error body", () => {
    expect(
      retryHintFromMessage(
        "Rate limit reached ... Please try again in 9.5025s. Need more tokens?",
      ),
    ).toBe(9_502.5);
    expect(retryHintFromMessage("retry after 250ms")).toBe(250);
    expect(retryHintFromMessage("no hint here")).toBeUndefined();
  });

  it("waits out Retry-After before retrying a rate limit", async () => {
    const error = new AiError("rate limited", 429, "rate_limit_exceeded");
    error.retryAfterMs = 250;
    const started = Date.now();
    let attempts = 0;
    const result = await withRetry(
      async () => {
        attempts += 1;
        if (attempts === 1) throw error;
        return "ok";
      },
      { attempts: 2, baseDelayMs: 1, maxDelayMs: 5_000 },
    );
    expect(result).toBe("ok");
    expect(attempts).toBe(2);
    expect(Date.now() - started).toBeGreaterThanOrEqual(200);
  });

  it("spaces consecutive request starts", async () => {
    process.env.STUDYCOMPANION_AI_REQUEST_GAP_MS = "60";
    const first = await beginAiRequest();
    first.cleanup();

    const started = Date.now();
    const second = await beginAiRequest();
    second.cleanup();

    expect(Date.now() - started).toBeGreaterThanOrEqual(40);
  });
});
