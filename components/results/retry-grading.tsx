"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { StopAiButton } from "@/components/stop-ai-button";
import { apiFetch } from "@/lib/client";

export function RetryGrading({ runId }: { runId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stoppedRef = useRef(false);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          onClick={async () => {
            setBusy(true);
            setError(null);
            stoppedRef.current = false;
            const controller = new AbortController();
            abortRef.current = controller;
            try {
              await apiFetch(`/api/runs/${runId}/submit`, {
                method: "POST",
                signal: controller.signal,
                body: JSON.stringify({ miniGamePoints: 0 }),
              });
              router.refresh();
            } catch (caught) {
              if (!stoppedRef.current && !controller.signal.aborted) {
                setError(caught instanceof Error ? caught.message : "Retry failed.");
              }
              setBusy(false);
            } finally {
              if (abortRef.current === controller) abortRef.current = null;
            }
          }}
          disabled={busy}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
          Retry grading
        </Button>
        {busy ? (
          <StopAiButton
            runId={runId}
            label="Stop grading"
            onStopped={() => {
              stoppedRef.current = true;
              abortRef.current?.abort();
              setBusy(false);
              setError("Stopped. Graded items are kept; retry when ready.");
            }}
          />
        ) : null}
      </div>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}

export function RetryGeneration({ runId }: { runId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stoppedRef = useRef(false);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          onClick={async () => {
            setBusy(true);
            setError(null);
            stoppedRef.current = false;
            const controller = new AbortController();
            abortRef.current = controller;
            try {
              await apiFetch(`/api/runs/${runId}/prepare`, {
                method: "POST",
                signal: controller.signal,
              });
              router.push(`/runs/${runId}`);
            } catch (caught) {
              if (!stoppedRef.current && !controller.signal.aborted) {
                setError(caught instanceof Error ? caught.message : "Retry failed.");
              }
              setBusy(false);
            } finally {
              if (abortRef.current === controller) abortRef.current = null;
            }
          }}
          disabled={busy}
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
          Retry generation
        </Button>
        {busy ? (
          <StopAiButton
            runId={runId}
            label="Stop generation"
            onStopped={() => {
              stoppedRef.current = true;
              abortRef.current?.abort();
              setBusy(false);
              setError("Stopped. No more AI requests are being sent.");
            }}
          />
        ) : null}
      </div>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}
