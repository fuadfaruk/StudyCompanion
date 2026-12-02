"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/client";

export function RetryGrading({ runId }: { runId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <Button
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await apiFetch(`/api/runs/${runId}/submit`, {
              method: "POST",
              body: JSON.stringify({ miniGamePoints: 0 }),
            });
            router.refresh();
          } catch (caught) {
            setError(caught instanceof Error ? caught.message : "Retry failed.");
            setBusy(false);
          }
        }}
        disabled={busy}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
        Retry grading
      </Button>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}

export function RetryGeneration({ runId }: { runId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-2">
      <Button
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await apiFetch(`/api/runs/${runId}/prepare`, { method: "POST" });
            router.push(`/runs/${runId}`);
          } catch (caught) {
            setError(caught instanceof Error ? caught.message : "Retry failed.");
            setBusy(false);
          }
        }}
        disabled={busy}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RotateCcw className="h-4 w-4" />}
        Retry generation
      </Button>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}
