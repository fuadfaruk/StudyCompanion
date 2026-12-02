"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useSfx } from "../sfx";

export function OrbCatcher({
  active,
  reducedMotion,
  onPoints,
  onSkip,
  compact = false,
}: {
  active: boolean;
  reducedMotion: boolean;
  onPoints?: (points: number) => void;
  onSkip?: () => void;
  compact?: boolean;
}) {
  const sfx = useSfx();
  const [lane, setLane] = useState<number | null>(null);
  const [score, setScore] = useState(0);
  const [flash, setFlash] = useState<number | null>(null);
  const scoreRef = useRef(0);
  const activeRef = useRef(active);

  useEffect(() => {
    activeRef.current = active;
  }, [active]);

  useEffect(() => {
    if (!active || reducedMotion) return;
    const spawn = window.setInterval(() => {
      if (!activeRef.current) return;
      const nextLane = Math.floor(Math.random() * 3);
      setLane(nextLane);
      window.setTimeout(() => {
        setLane((current) => (current === nextLane ? null : current));
      }, 1250);
    }, 760);
    return () => window.clearInterval(spawn);
  }, [active, reducedMotion]);

  const catchOrb = useCallback(
    (selected: number) => {
      if (!activeRef.current) return;
      if (lane === selected) {
        const next = Math.min(15, scoreRef.current + 1);
        scoreRef.current = next;
        setScore(next);
        setFlash(selected);
        sfx("orb");
        window.setTimeout(() => setFlash(null), 220);
        setLane(null);
      }
    },
    [lane, sfx],
  );

  useEffect(() => {
    onPoints?.(score);
  }, [onPoints, score]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (!activeRef.current) return;
      if (event.key === "1" || event.key === "2" || event.key === "3") {
        catchOrb(Number(event.key) - 1);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [catchOrb]);

  if (reducedMotion) {
    return (
      <div className="rounded-2xl border border-line bg-background/50 p-5 text-center">
        <div className="mx-auto mb-3 flex w-fit gap-2">
          {[0, 1, 2].map((index) => (
            <span
              key={index}
              className="grid h-10 w-10 place-items-center rounded-full border border-accent/30 bg-accent/10 text-accent"
            >
              <Sparkles className="h-4 w-4" />
            </span>
          ))}
        </div>
        <p className="text-sm font-medium">Preparing your run</p>
        <p className="mt-1 text-xs text-muted">Reduced motion is on, so the catcher is static.</p>
        {onSkip ? (
          <Button variant="ghost" size="sm" className="mt-3" onClick={onSkip}>
            Continue in background
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div className={cn("rounded-2xl border border-line bg-background/50 p-4", compact ? "" : "p-5")}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium">Catch the orb while the run is built</p>
          <p className="text-[11px] text-muted">
            No death, no mastery effect. Capped at 15 bonus XP. Keys 1 / 2 / 3 work too.
          </p>
        </div>
        <div className="rounded-full border border-accent/40 bg-accent/10 px-3 py-1 text-xs font-semibold text-accent">
          {score}/15
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {[0, 1, 2].map((index) => (
          <button
            key={index}
            type="button"
            onClick={() => catchOrb(index)}
            className={cn(
              "relative h-24 overflow-hidden rounded-xl border transition",
              flash === index
                ? "border-success bg-success/15"
                : "border-line bg-panel-strong/60 hover:border-accent/50",
            )}
            aria-label={`Catch orb in lane ${index + 1}`}
          >
            {lane === index ? (
              <span className="orb-float absolute left-1/2 top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full bg-accent shadow-[0_0_30px_4px_var(--glow)]" />
            ) : (
              <span className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-line" />
            )}
            <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 text-[10px] text-muted">
              {index + 1}
            </span>
          </button>
        ))}
      </div>
      {onSkip ? (
        <Button variant="ghost" size="sm" className="mt-3 w-full" onClick={onSkip}>
          Skip the mini-game
        </Button>
      ) : null}
    </div>
  );
}
