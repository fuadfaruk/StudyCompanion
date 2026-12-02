"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Loader2, RefreshCcw, ShieldQuestion } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { apiFetch } from "@/lib/client";
import { StartRunButton } from "@/components/start-run-button";

export function RepairButton({ runId }: { runId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <Button
        variant="secondary"
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            const payload = await apiFetch<{ run: { id: string } }>(`/api/runs/${runId}/repair`, {
              method: "POST",
            });
            router.push(`/runs/${payload.run.id}`);
          } catch (caught) {
            setError(caught instanceof Error ? caught.message : "Could not start repair.");
            setBusy(false);
          }
        }}
        disabled={busy}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCcw className="h-4 w-4" />}
        Repair related concepts
      </Button>
      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}

export function ResultsActions({
  runId,
  topicId,
  missed,
  bossReady,
  calibration,
  failed,
}: {
  runId: string;
  topicId: string;
  missed: number;
  bossReady: boolean;
  calibration: boolean;
  failed: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {!failed && missed > 0 ? <RepairButton runId={runId} /> : null}
      {!failed ? (
        <StartRunButton
          topicId={topicId}
          kind={calibration ? "practice" : "practice"}
          label={calibration ? "Start your first practice run" : "Next practice run"}
          resume={false}
        />
      ) : null}
      {!failed && bossReady ? (
        <StartRunButton topicId={topicId} kind="boss" label="Boss run" variant="secondary" resume={false} />
      ) : null}
      <Link href="/progress" className={buttonVariants({ variant: "ghost" })}>
        <ShieldQuestion className="h-4 w-4" /> Progress
      </Link>
      <Link href="/" className={buttonVariants({ variant: "ghost" })}>
        Home <ArrowRight className="h-4 w-4" />
      </Link>
    </div>
  );
}
