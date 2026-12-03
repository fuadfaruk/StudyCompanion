"use client";

import { useState } from "react";
import { CircleStop, Loader2 } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { apiFetch } from "@/lib/client";

export function StopAiButton({
  runId,
  onStopped,
  label = "Stop AI requests",
  variant = "danger",
  size = "sm",
  className,
}: {
  runId?: string;
  onStopped?: () => void;
  label?: string;
  variant?: ButtonProps["variant"];
  size?: ButtonProps["size"];
  className?: string;
}) {
  const [stopping, setStopping] = useState(false);

  async function stop() {
    setStopping(true);
    try {
      await apiFetch("/api/ai/stop", {
        method: "POST",
        body: JSON.stringify({ runId }),
      });
    } catch {
      // The UI should still recover even if the control request itself fails.
    } finally {
      setStopping(false);
      onStopped?.();
    }
  }

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      className={className}
      onClick={() => void stop()}
      disabled={stopping}
    >
      {stopping ? <Loader2 className="h-4 w-4 animate-spin" /> : <CircleStop className="h-4 w-4" />}
      {stopping ? "Stopping…" : label}
    </Button>
  );
}
