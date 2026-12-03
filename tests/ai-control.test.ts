import { afterEach, describe, expect, it } from "vitest";
import { AiHaltedError, isRetryable } from "@/lib/ai/retry";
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
