"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronRight,
  CircleCheck,
  Clock3,
  Lightbulb,
  Loader2,
  LogOut,
  RotateCcw,
  Sparkles,
} from "lucide-react";
import { apiFetch } from "@/lib/client";
import { recordClientDebug } from "@/lib/debug/client";
import { cn, formatDuration, runKindLabel } from "@/lib/utils";
import type { ActiveRun } from "@/lib/runs/serialize";
import { usePreferences } from "@/components/preferences-provider";
import { useSfx } from "@/components/sfx";
import { OrbCatcher } from "@/components/minigame/orb-catcher";
import { StopAiButton } from "@/components/stop-ai-button";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { QuestionInput, initialAnswer, isClientAnswered } from "@/components/run/question-input";

type Answer = Record<string, unknown>;
type Confidence = "guessing" | "unsure" | "confident" | null;
type ProgressEvent = { stage: string; message: string; percent: number; itemCount?: number };

const CONFIDENCE: Array<{ id: Exclude<Confidence, null>; label: string; hint: string }> = [
  { id: "guessing", label: "Guessing", hint: "A lucky hit should not move ability too much." },
  { id: "unsure", label: "Unsure", hint: "Some signal, not certain." },
  { id: "confident", label: "Confident", hint: "Overconfidence is corrected in the model." },
];

export function RunExperience({
  runId,
  initial,
  initialStatus,
  calibrationWave,
  boss,
  runKind,
}: {
  runId: string;
  initial: ActiveRun;
  initialStatus: string;
  calibrationWave: 1 | 2 | null;
  boss: boolean;
  runKind: string;
}) {
  const router = useRouter();
  const sfx = useSfx();
  const { reducedMotion } = usePreferences();
  const [run, setRun] = useState(initial);
  const [status, setStatus] = useState(initialStatus);
  const [hasStarted, setHasStarted] = useState(initial.items.length > 0);
  const [generationReady, setGenerationReady] = useState(initial.items.length > 0);
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [events, setEvents] = useState<ProgressEvent[]>([]);
  const [retryToken, setRetryToken] = useState(0);
  const [gameActive, setGameActive] = useState(initial.items.length === 0);
  const [gameHidden, setGameHidden] = useState(false);
  const [gamePoints, setGamePoints] = useState(0);

  const [index, setIndex] = useState(() => {
    const unanswered = initial.items.findIndex(
      (item) => !item.given_up && !isClientAnswered(item, item.answer),
    );
    return unanswered >= 0 ? unanswered : Math.max(0, initial.items.length - 1);
  });
  const [completedIds, setCompletedIds] = useState<Set<string>>(
    () =>
      new Set(
        initial.items
          .filter((item) => item.given_up || isClientAnswered(item, item.answer))
          .map((item) => item.run_item_id),
      ),
  );
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [confidence, setConfidence] = useState<Confidence>(null);
  const [hintUsed, setHintUsed] = useState(false);
  const [givenUp, setGivenUp] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [saving, setSaving] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submittingMessage, setSubmittingMessage] = useState("Grading your answers…");

  const current = run.items[index] ?? null;
  const currentRef = useRef(current);
  const stateRef = useRef({ answer, confidence, hintUsed, givenUp, elapsed });
  const initializedRef = useRef<string | null>(null);
  const submitRef = useRef(false);
  const eventSourceRef = useRef<EventSource | null>(null);
  const submitAbortRef = useRef<AbortController | null>(null);
  const submitStoppedRef = useRef(false);

  useEffect(() => {
    currentRef.current = current;
  }, [current]);

  useEffect(() => {
    stateRef.current = { answer, confidence, hintUsed, givenUp, elapsed };
  }, [answer, confidence, hintUsed, givenUp, elapsed]);

  const updateGamePoints = useCallback(
    (points: number) => {
      const capped = Math.max(0, Math.min(15, points));
      setGamePoints(capped);
      window.sessionStorage.setItem(`sc-minigame-${runId}`, String(capped));
    },
    [runId],
  );

  const loadRun = useCallback(async () => {
    const payload = await apiFetch<ActiveRun>(`/api/runs/${runId}`);
    setRun(payload);
    setStatus(payload.run.status);
    if (payload.items.length > 0) {
      setGenerationReady(true);
      setGameActive(false);
    }
  }, [runId]);

  function stopPreparation() {
    eventSourceRef.current?.close();
    eventSourceRef.current = null;
    setGameActive(false);
    setEvents((currentEvents) => [
      ...currentEvents,
      { stage: "error", message: "Stopped by you.", percent: 100 },
    ]);
    setGenerationError(
      "Stopped. No more AI requests are being sent. Retry generation when you are ready.",
    );
  }

  async function retryGeneration() {
    try {
      await apiFetch("/api/ai/resume", { method: "POST" });
      await apiFetch(`/api/runs/${runId}`, {
        method: "PATCH",
        body: JSON.stringify({ action: "retry-generation" }),
      });
      setStatus("generating");
      setGenerationError(null);
      setEvents([]);
      setRetryToken((value) => value + 1);
    } catch (error) {
      setGenerationError(
        error instanceof Error ? error.message : "Could not restart generation.",
      );
    }
  }

  useEffect(() => {
    if (initial.items.length > 0) return;
    if (status !== "generating" && status !== "ready") return;
    let closed = false;
    const streamUrl = `/api/runs/${runId}/stream`;
    const source = new EventSource(streamUrl);
    eventSourceRef.current = source;
    recordClientDebug({
      kind: "sse",
      label: "SSE open",
      url: streamUrl,
      ok: true,
      response: { event: "open" },
    });
    const onProgress = (event: MessageEvent) => {
      try {
        const parsed = JSON.parse(event.data) as ProgressEvent;
        recordClientDebug({
          kind: "sse",
          label: "SSE progress",
          url: streamUrl,
          ok: true,
          response: parsed,
        });
        setEvents((currentEvents) => [...currentEvents.slice(-5), parsed]);
      } catch {
        recordClientDebug({
          kind: "sse",
          label: "SSE progress (unreadable)",
          url: streamUrl,
          ok: false,
          responseText: event.data,
          error: "Received an unreadable generation update.",
        });
        setGenerationError("Received an unreadable generation update.");
      }
    };
    const onDone = () => {
      source.close();
      recordClientDebug({
        kind: "sse",
        label: "SSE done",
        url: streamUrl,
        ok: true,
        response: { event: "done" },
      });
      if (closed) return;
      setEvents((currentEvents) => [
        ...currentEvents,
        { stage: "done", message: "Run ready. Press start.", percent: 100 },
      ]);
      void loadRun().catch((error) => {
        setGenerationError(error instanceof Error ? error.message : "Could not load the run.");
      });
    };
    const onError = (event: Event) => {
      if (closed) return;
      // EventSource silently reconnects on error. That reconnect re-entered the
      // generation endpoint and launched new paid AI calls with no Stop button
      // on screen, so close the stream and require an explicit retry instead.
      closed = true;
      source.close();
      if (eventSourceRef.current === source) eventSourceRef.current = null;
      const messageEvent = event as MessageEvent;
      if (messageEvent.data) {
        try {
          const parsed = JSON.parse(messageEvent.data) as { message?: string };
          recordClientDebug({
            kind: "sse",
            label: "SSE error",
            url: streamUrl,
            ok: false,
            response: parsed,
            error: parsed.message ?? "Generation failed.",
          });
          setGenerationError(parsed.message ?? "Generation failed.");
        } catch {
          recordClientDebug({
            kind: "sse",
            label: "SSE error (unreadable)",
            url: streamUrl,
            ok: false,
            responseText: messageEvent.data,
            error: "Generation failed.",
          });
          setGenerationError("Generation failed.");
        }
      } else {
        recordClientDebug({
          kind: "sse",
          label: "SSE closed",
          url: streamUrl,
          ok: false,
          error: "The generation stream closed before the run was ready.",
        });
        setGenerationError("The generation stream closed before the run was ready.");
      }
    };
    source.addEventListener("progress", onProgress);
    source.addEventListener("done", onDone);
    source.addEventListener("error", onError);
    return () => {
      closed = true;
      source.close();
      if (eventSourceRef.current === source) eventSourceRef.current = null;
    };
  }, [initial.items.length, loadRun, retryToken, runId, status]);

  useEffect(() => {
    if (!current) return;
    if (initializedRef.current === current.run_item_id) return;
    initializedRef.current = current.run_item_id;
    const initial = initialAnswer(current);
    if (current.kind === "ordering" && !current.answer && Array.isArray(initial.order)) {
      const order = [...(initial.order as string[])];
      for (let i = order.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      initial.order = order;
    }
    setAnswer(initial);
    setConfidence((current.confidence as Confidence | null) ?? null);
    setHintUsed(current.hint_used);
    setGivenUp(current.given_up);
    setElapsed(Math.floor(current.elapsed_ms / 1000));
    setActionError(null);
  }, [current]);

  useEffect(() => {
    if (!hasStarted || !current || submitting) return;
    const timer = window.setInterval(() => setElapsed((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [current, hasStarted, submitting]);

  const persist = useCallback(
    async (silent: boolean) => {
      const item = currentRef.current;
      if (!item) return;
      const snapshot = stateRef.current;
      setSaving(true);
      try {
        await apiFetch(`/api/runs/${runId}/answer`, {
          method: "POST",
          body: JSON.stringify({
            runItemId: item.run_item_id,
            answer: snapshot.answer,
            confidence: snapshot.confidence,
            hintUsed: snapshot.hintUsed,
            givenUp: snapshot.givenUp,
            elapsedMs: snapshot.elapsed * 1000,
          }),
        });
        setLastSavedAt(Date.now());
        setSaveError(null);
      } catch (error) {
        if (!silent) setSaveError(error instanceof Error ? error.message : "Autosave failed.");
        else setSaveError("Autosave failed; your last change is still in this tab.");
      } finally {
        setSaving(false);
      }
    },
    [runId],
  );

  useEffect(() => {
    if (!hasStarted || !current) return;
    const timeout = window.setTimeout(() => void persist(true), 450);
    return () => window.clearTimeout(timeout);
  }, [answer, confidence, givenUp, hasStarted, hintUsed, current, persist]);

  useEffect(() => {
    if (!hasStarted || !current || submitting) return;
    const interval = window.setInterval(() => void persist(true), 5000);
    return () => window.clearInterval(interval);
  }, [current, hasStarted, persist, submitting]);

  function changeAnswer(next: Answer) {
    setAnswer(next);
    if (givenUp) setGivenUp(false);
    if (current) {
      setCompletedIds((currentIds) => {
        const nextIds = new Set(currentIds);
        if (isClientAnswered(current, next)) nextIds.add(current.run_item_id);
        else nextIds.delete(current.run_item_id);
        return nextIds;
      });
    }
    sfx("click");
  }

  async function next() {
    if (!current) return;
    if (!isClientAnswered(current, answer) && !givenUp) {
      setActionError("Answer the item or use Give up before moving on.");
      return;
    }
    setActionError(null);
    setCompletedIds((currentIds) => new Set(currentIds).add(current.run_item_id));
    await persist(true);
    if (index + 1 >= run.items.length) {
      await submit();
    } else {
      setIndex((value) => value + 1);
      sfx("click");
    }
  }

  function stopSubmitting() {
    submitStoppedRef.current = true;
    submitAbortRef.current?.abort();
    submitRef.current = false;
    setSubmitting(false);
    setActionError("Stopped. Graded items are kept; retry grading from the results screen.");
    router.push(`/runs/${runId}/results`);
  }

  async function submit() {
    if (submitRef.current) return;
    submitRef.current = true;
    submitStoppedRef.current = false;
    const controller = new AbortController();
    submitAbortRef.current = controller;
    setSubmitting(true);
    setSubmittingMessage(calibrationWave ? "Scoring this wave…" : "Grading and writing your coach note…");
    setActionError(null);
    try {
      await persist(true);
      const summary = await apiFetch<{ nextRunId: string | null; calibrationWave1: boolean }>(
        `/api/runs/${runId}/submit`,
        {
          method: "POST",
          signal: controller.signal,
          body: JSON.stringify({ miniGamePoints: gamePoints }),
        },
      );
      window.sessionStorage.removeItem(`sc-minigame-${runId}`);
      if (summary.nextRunId) {
        router.push(`/runs/${summary.nextRunId}`);
      } else {
        router.push(`/runs/${runId}/results`);
      }
    } catch (error) {
      const stopped = submitStoppedRef.current || controller.signal.aborted;
      submitRef.current = false;
      setSubmitting(false);
      if (!stopped) {
        setActionError(error instanceof Error ? error.message : "Submit failed. Your answers are saved.");
      }
    } finally {
      if (submitAbortRef.current === controller) submitAbortRef.current = null;
    }
  }

  if (!generationReady) {
    const lastEvent = events[events.length - 1];
    return (
      <div className="mx-auto max-w-3xl space-y-4 py-6">
        <div className="flex items-center justify-between gap-3">
          <div>
            <Badge tone="accent">{runKindLabel(runKind)}</Badge>
            <h1 className="mt-2 text-2xl font-bold tracking-tight">Preparing your run</h1>
            <p className="text-sm text-muted">
              Five to eight verified items. No concept labels, no answers before the end.
            </p>
          </div>
          <Link href="/" className="text-xs text-muted hover:text-foreground">
            Leave · autosave safe
          </Link>
        </div>
        {!generationError ? (
          <div className="flex flex-wrap items-center justify-center gap-2">
            <StopAiButton runId={runId} label="Stop generation" onStopped={stopPreparation} />
            <span className="text-[11px] text-muted">Stops every pending AI request.</span>
          </div>
        ) : null}
        {generationError ? (
          <Alert tone="danger" className="space-y-2">
            <div>{generationError}</div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={() => void retryGeneration()}>
                <RotateCcw className="h-3.5 w-3.5" /> Retry generation
              </Button>
              <StopAiButton
                runId={runId}
                label="Stop AI requests"
                onStopped={() => setGenerationError("AI requests stopped.")}
              />
              <Link href="/settings" className={buttonVariants({ size: "sm", variant: "ghost" })}>
                Check provider settings
              </Link>
            </div>
          </Alert>
        ) : null}
        {!generationError && !gameHidden ? (
          <OrbCatcher
            active={gameActive}
            reducedMotion={reducedMotion}
            onPoints={updateGamePoints}
            onSkip={() => {
              setGameHidden(true);
              setGameActive(false);
            }}
          />
        ) : !generationError ? (
          <Card>
            <CardContent className="flex items-center gap-3 pt-5 text-sm text-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent" />
              Building and verifying items in the background…
            </CardContent>
          </Card>
        ) : null}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm">Preparation log</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <Progress value={(lastEvent?.percent ?? 2) / 100} />
            <div className="space-y-1 text-xs text-muted">
              {events.length === 0 ? <p>Starting generation…</p> : null}
              {events.slice(-4).map((event, eventIndex) => (
                <p key={`${event.stage}-${eventIndex}`}>
                  <span className="text-accent">·</span> {event.message}
                </p>
              ))}
            </div>
            <p className="text-[11px] text-muted">
              Mini-game bonus so far: {gamePoints}/15 XP. It never affects mastery.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (!hasStarted) {
    return (
      <div className="mx-auto max-w-3xl space-y-4 py-8">
        <Badge tone="success">
          <CircleCheck className="h-3 w-3" /> Run ready
        </Badge>
        <h1 className="text-3xl font-bold tracking-tight">{runKindLabel(runKind)}</h1>
        <p className="max-w-xl text-sm leading-6 text-muted">
          {run.items.length} items are verified and queued. {calibrationWave ? "No feedback until both waves finish." : "No correctness feedback until results."}{" "}
          Answers autosave on every change and every few seconds.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            size="lg"
            onClick={() => {
              setGameActive(false);
              setHasStarted(true);
            }}
          >
            Start run <ArrowRight className="h-4 w-4" />
          </Button>
          <Link href="/" className={buttonVariants({ variant: "ghost", size: "lg" })}>
            Leave for now
          </Link>
        </div>
        {gamePoints > 0 ? (
          <p className="text-xs text-accent">+{gamePoints} XP mini-game bonus will be applied on submit.</p>
        ) : null}
      </div>
    );
  }

  if (!current) {
    return (
      <Alert tone="danger">
        This run has no items. Go back home and try again.
      </Alert>
    );
  }

  const answered = isClientAnswered(current, answer);
  const isLast = index === run.items.length - 1;
  const targetSeconds = current.est_seconds;
  const answeredCount = completedIds.size;
  const pinned = run.resources.slice(0, 2);

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Badge tone={boss ? "danger" : "accent"}>
            {boss ? "BOSS" : calibrationWave ? `CALIBRATION · WAVE ${calibrationWave}` : runKindLabel(runKind).toUpperCase()}
          </Badge>
          {boss ? <Badge tone="warning">No hints</Badge> : null}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted">
          <span className={cn("flex items-center gap-1", saving ? "text-accent" : "")}>
            {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
            {saving ? "Saving" : lastSavedAt ? "Saved" : "Autosave on"}
          </span>
          <Link href="/" className="flex items-center gap-1 hover:text-foreground">
            <LogOut className="h-3 w-3" /> Leave
          </Link>
        </div>
      </div>

      <Card>
        <CardContent className="space-y-5 pt-5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1">
              {run.items.map((item, itemIndex) => {
                const done = completedIds.has(item.run_item_id);
                const active = itemIndex === index;
                return (
                  <span
                    key={item.run_item_id}
                    className={cn(
                      "h-2 rounded-full transition-all",
                      active ? "w-7 bg-accent" : done ? "w-3 bg-success/70" : "w-3 bg-panel-strong",
                    )}
                    title={active ? "Current" : done ? "Answered" : "Not yet answered"}
                  />
                );
              })}
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="rounded-full border border-line bg-background/50 px-2.5 py-1 font-mono">
                {formatDuration(elapsed)}
              </span>
              <span className="flex items-center gap-1 text-muted">
                <Clock3 className="h-3.5 w-3.5" /> target ~{formatDuration(targetSeconds)}
              </span>
            </div>
          </div>

          <div className="flex items-center justify-between text-xs text-muted">
            <span>
              Item {index + 1} of {run.items.length}
            </span>
            <span>{answeredCount} answered</span>
          </div>

          {runKind === "repair" && pinned.length > 0 && index === 0 ? (
            <div className="rounded-xl border border-accent/30 bg-accent/5 p-3">
              <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-accent">
                <Sparkles className="h-3.5 w-3.5" /> Pinned for this repair
              </div>
              <div className="space-y-2">
                {pinned.map((resource) => (
                  <a
                    key={resource.id}
                    href={resource.url}
                    target="_blank"
                    rel="noreferrer"
                    className="block rounded-lg border border-line bg-background/40 p-2 text-xs transition hover:border-accent/50"
                  >
                    <span className="font-medium">{resource.title}</span>
                    <span className="ml-2 text-muted">{resource.domain}</span>
                    <p className="mt-0.5 line-clamp-2 text-muted">{resource.snippet}</p>
                  </a>
                ))}
              </div>
            </div>
          ) : null}

          <div>
            <h2 className="whitespace-pre-wrap text-lg font-medium leading-8">{current.stem}</h2>
          </div>

          <QuestionInput
            item={current}
            answer={answer ?? initialAnswer(current)}
            onChange={changeAnswer}
            disabled={submitting}
          />

          <div className="space-y-2 rounded-xl border border-line bg-background/40 p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted">How did that feel?</span>
              <span className="text-[10px] text-muted">Optional, but it improves adaptation</span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {CONFIDENCE.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  title={option.hint}
                  onClick={() => setConfidence(confidence === option.id ? null : option.id)}
                  className={cn(
                    "rounded-lg border px-2 py-2 text-xs transition",
                    confidence === option.id
                      ? "border-accent bg-accent/10 text-foreground"
                      : "border-line text-muted hover:border-accent/40 hover:text-foreground",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {hintUsed ? (
            <Alert tone="info" className="flex items-start gap-2">
              <Lightbulb className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{current.hint}</span>
            </Alert>
          ) : null}
          {givenUp ? (
            <Alert tone="warning" className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5">
                <AlertTriangle className="h-4 w-4" /> Skipped. The answer is revealed only at results.
              </span>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setGivenUp(false);
                  if (current) {
                    setCompletedIds((currentIds) => {
                      const nextIds = new Set(currentIds);
                      if (isClientAnswered(current, answer)) nextIds.add(current.run_item_id);
                      else nextIds.delete(current.run_item_id);
                      return nextIds;
                    });
                  }
                  setActionError(null);
                }}
              >
                Undo skip
              </Button>
            </Alert>
          ) : null}
          {saveError ? <Alert tone="warning">{saveError}</Alert> : null}
          {actionError ? <Alert tone="danger">{actionError}</Alert> : null}

          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
            {!boss ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  setHintUsed(true);
                  sfx("click");
                }}
                disabled={hintUsed || submitting}
              >
                <Lightbulb className="h-4 w-4" /> {hintUsed ? "Hint used" : "One hint"}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setGivenUp(true);
                if (current) {
                  setCompletedIds((currentIds) => new Set(currentIds).add(current.run_item_id));
                }
                sfx("wrong");
              }}
              disabled={givenUp || submitting}
            >
              <AlertTriangle className="h-4 w-4" /> Give up
            </Button>
            <div className="ml-auto flex items-center gap-2">
              <Button
                size="lg"
                onClick={() => void next()}
                disabled={submitting || (!answered && !givenUp)}
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> {submittingMessage}
                  </>
                ) : (
                  <>
                    {isLast ? "Submit run" : "Next"} <ChevronRight className="h-4 w-4" />
                  </>
                )}
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {submitting ? (
        <Card className="border-dashed">
          <CardContent className="space-y-3 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-sm font-medium">{submittingMessage}</p>
              <StopAiButton runId={runId} label="Stop grading" onStopped={stopSubmitting} />
            </div>
            <p className="text-xs text-muted">
              Deterministic items are scored locally. Conceptual and coding answers go to the grader
              slot; if grading fails, every answer is preserved for a retry.
            </p>
            <div className="space-y-2">
              <div className="h-2 w-full animate-pulse rounded-full bg-panel-strong" />
              <div className="h-2 w-4/5 animate-pulse rounded-full bg-panel-strong" />
            </div>
          </CardContent>
        </Card>
      ) : null}

      <CardFooter className="justify-between px-0 text-[11px] text-muted">
        <span>Target time is a flow signal, not a countdown.</span>
        <span>No concept labels during the run.</span>
      </CardFooter>
    </div>
  );
}
