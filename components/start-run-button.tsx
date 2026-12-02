"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Play } from "lucide-react";
import { Button, type ButtonProps } from "./ui/button";
import { apiFetch } from "@/lib/client";

export function StartRunButton({
  topicId,
  kind = "practice",
  sourceRunId,
  label = "Start run",
  variant = "default",
  size = "lg",
  resume = true,
}: {
  topicId?: string;
  kind?: "practice" | "boss" | "repair" | "calibration_1";
  sourceRunId?: string;
  label?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  resume?: boolean;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    setLoading(true);
    setError(null);
    try {
      const payload = await apiFetch<{ run: { id: string } }>("/api/runs", {
        method: "POST",
        body: JSON.stringify({ topicId, kind, sourceRunId, resume }),
      });
      router.push(`/runs/${payload.run.id}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not start the run.");
      setLoading(false);
    }
  }

  return (
    <div className="flex flex-col items-start gap-2">
      <Button variant={variant} size={size} onClick={start} disabled={loading}>
        {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
        {loading ? "Preparing…" : label}
      </Button>
      {error ? <p className="max-w-md text-xs text-danger">{error}</p> : null}
    </div>
  );
}
