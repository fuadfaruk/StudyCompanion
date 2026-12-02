"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Activity,
  Archive,
  CalendarClock,
  Flame,
  GitBranch,
  Layers,
  Medal,
  Play,
  Sparkles,
  Target,
  Trash2,
  Trophy,
} from "lucide-react";
import { apiFetch } from "@/lib/client";
import { cn, formatDate, formatDateTime, percent, runKindLabel } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { LevelRing } from "@/components/level-ring";
import { Progress } from "@/components/ui/progress";
import { StartRunButton } from "@/components/start-run-button";

type Concept = {
  id: string;
  topicId: string;
  name: string;
  description: string;
  difficultyBand: number;
  origin: string;
  ability: number;
  mastery: number;
  attempts: number;
  correct: number;
  accuracy: number;
  timeRatio: number;
  confidenceBrier: number;
  leitnerBox: number;
  reviewDueAt: number | null;
  status: string;
  misconceptions: string[];
};

type Data = {
  generatedAt: number;
  profile: {
    xp: number;
    level: number;
    levelProgress: number;
    toNext: number;
    streakCurrent: number;
    streakBest: number;
    freezes: number;
    totalMinutes: number;
    badges: Array<{ id: string; label: string; description: string }>;
  };
  activeTopic: { id: string; title: string; scopeSummary: string } | null;
  topics: Array<{ id: string; title: string; status: string; conceptCount: number; masteredCount: number }>;
  concepts: Concept[];
  edges: Array<{ from: string; to: string; kind: string }>;
  history: Array<{
    id: string;
    kind: string;
    score: number;
    maxScore: number;
    xp: number;
    completedAt: number | null;
    topicTitle: string;
  }>;
  heatmap: Array<{ date: string; count: number }>;
  boss: { ready: boolean; reason: string | null; runsUntilBoss: number; masteryNeeded: number };
  personalBests: { bestScoreRatio: number; bestRunLabel: string | null };
};

export function ProgressClient({ data }: { data: Data }) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const selected = data.concepts.find((concept) => concept.id === selectedId) ?? null;
  const mastered = data.concepts.filter((concept) => concept.mastery >= 0.7).length;
  const due = data.concepts.filter(
    (concept) => concept.reviewDueAt && concept.reviewDueAt <= data.generatedAt,
  );
  const treeConcepts = useMemo(
    () =>
      data.activeTopic
        ? data.concepts.filter((concept) => concept.topicId === data.activeTopic?.id)
        : data.concepts,
    [data.activeTopic, data.concepts],
  );
  const treeIds = useMemo(() => new Set(treeConcepts.map((concept) => concept.id)), [treeConcepts]);
  const treeEdges = useMemo(
    () => data.edges.filter((edge) => treeIds.has(edge.from) && treeIds.has(edge.to)),
    [data.edges, treeIds],
  );

  async function topicAction(id: string, action: "activate" | "archive" | "delete") {
    if (action === "delete" && !window.confirm("Delete this topic and all of its items and runs?")) return;
    setBusy(id);
    setError(null);
    try {
      if (action === "delete") {
        await apiFetch(`/api/topics/${id}`, { method: "DELETE" });
      } else {
        await apiFetch(`/api/topics/${id}`, {
          method: "PATCH",
          body: JSON.stringify({ action }),
        });
      }
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Topic action failed.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
        <div>
          <Badge tone="accent">Progress</Badge>
          <h1 className="mt-2 text-3xl font-bold tracking-tight">
            {data.activeTopic?.title ?? "Your learning map"}
          </h1>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-muted">
            This is the only place concept names, prerequisite links, mastery, and calibration
            signals appear. Runs deliberately hide them.
          </p>
        </div>
        {data.activeTopic ? (
          <div className="flex flex-wrap gap-2">
            <StartRunButton topicId={data.activeTopic.id} label="Practice run" resume={false} />
            <Link href={`/topics/${data.activeTopic.id}/calibrate`} className={buttonVariants({ variant: "ghost" })}>
              Calibration
            </Link>
          </div>
        ) : null}
      </div>

      {error ? <p className="rounded-lg border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p> : null}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat icon={<Flame className="h-4 w-4" />} label="Streak" value={`${data.profile.streakCurrent} days`} hint={`Best ${data.profile.streakBest} · ${data.profile.freezes} freeze`} />
        <Stat icon={<Layers className="h-4 w-4" />} label="Mastery" value={`${mastered}/${data.concepts.length}`} hint="At 0.7 or above" />
        <Stat icon={<CalendarClock className="h-4 w-4" />} label="Reviews due" value={String(due.length)} hint="Leitner boxes 1–4" />
        <Stat icon={<Trophy className="h-4 w-4" />} label="Personal best" value={percent(data.personalBests.bestScoreRatio)} hint={data.personalBests.bestRunLabel ?? "No complete run"} />
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.55fr_1fr]">
        <Card className="overflow-hidden">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-accent" /> Skill tree
            </CardTitle>
            <CardDescription>
              Click a node for its full drawer. Rings show mastery; arrows are prerequisites.
            </CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <SkillTree
              concepts={treeConcepts}
              edges={treeEdges}
              selectedId={selectedId}
              onSelect={setSelectedId}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{selected ? selected.name : "Stats drawer"}</CardTitle>
            <CardDescription>
              {selected
                ? "Internal numbers. They drive selection; they are not a grade."
                : "Select a concept, or read the run-shape summary below."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {selected ? <ConceptDrawer concept={selected} onClear={() => setSelectedId(null)} /> : (
              <>
                <div className="flex items-center gap-4">
                  <LevelRing level={data.profile.level} progress={data.profile.levelProgress} size={96} />
                  <div className="space-y-1 text-xs text-muted">
                    <div className="text-sm font-medium text-foreground">{data.profile.xp} XP</div>
                    <div>{data.profile.toNext} XP to next level</div>
                    <div>{data.profile.totalMinutes} focused minutes</div>
                  </div>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted">Boss readiness</span>
                    <Badge tone={data.boss.ready ? "success" : "neutral"}>
                      {data.boss.ready ? "Ready" : `${data.boss.runsUntilBoss} runs`}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted">
                    {data.boss.ready
                      ? data.boss.reason
                      : `${data.boss.masteryNeeded} more concepts at mastery 0.7, or five runs.`}
                  </p>
                </div>
                <div>
                  <div className="mb-2 text-[10px] uppercase tracking-wide text-muted">Badges</div>
                  {data.profile.badges.length === 0 ? (
                    <p className="text-xs text-muted">No badges yet.</p>
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      {data.profile.badges.map((badge) => (
                        <div key={badge.id} className="rounded-lg border border-line bg-background/40 p-2">
                          <div className="flex items-center gap-1 text-xs font-medium">
                            <Medal className="h-3.5 w-3.5 text-warning" /> {badge.label}
                          </div>
                          <div className="mt-0.5 text-[10px] leading-4 text-muted">{badge.description}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Activity className="h-4 w-4 text-accent" /> Activity heatmap
            </CardTitle>
            <CardDescription>Completed runs by local date. Streaks are derived from this, not a scheduler.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="flex gap-1 overflow-x-auto pb-2">
              <div className="grid grid-rows-7 gap-1 text-[9px] text-muted">
                <span>Mon</span>
                <span />
                <span>Wed</span>
                <span />
                <span>Fri</span>
                <span />
                <span>Sun</span>
              </div>
              <div
                className="grid grid-flow-col grid-rows-7 gap-1"
                role="img"
                aria-label="90-day activity heatmap"
              >
                {data.heatmap.map((day) => (
                  <span
                    key={day.date}
                    title={`${day.date}: ${day.count} run${day.count === 1 ? "" : "s"}`}
                    className="h-3.5 w-3.5 rounded-[3px] border border-line/50"
                    style={{
                      backgroundColor:
                        day.count === 0
                          ? "var(--panel-strong)"
                          : day.count === 1
                            ? "color-mix(in srgb, var(--accent) 35%, transparent)"
                            : day.count === 2
                              ? "color-mix(in srgb, var(--accent) 60%, transparent)"
                              : "var(--accent)",
                    }}
                  />
                ))}
              </div>
            </div>
            <div className="mt-3 flex items-center gap-2 text-[10px] text-muted">
              Less
              <span className="h-3 w-3 rounded-[3px] bg-panel-strong" />
              <span className="h-3 w-3 rounded-[3px] bg-accent/40" />
              <span className="h-3 w-3 rounded-[3px] bg-accent/70" />
              <span className="h-3 w-3 rounded-[3px] bg-accent" />
              More
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Target className="h-4 w-4 text-accent" /> Retention queue
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {due.length === 0 ? (
              <p className="text-sm text-muted">Nothing due right now.</p>
            ) : (
              due.slice(0, 6).map((concept) => (
                <button
                  key={concept.id}
                  onClick={() => setSelectedId(concept.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg border border-line bg-background/40 px-3 py-2 text-left text-xs transition hover:border-accent/50"
                >
                  <span>{concept.name}</span>
                  <span className="text-muted">due {formatDate(concept.reviewDueAt)}</span>
                </button>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Run history</CardTitle>
            <CardDescription>Newest completed runs first. Personal bests replace leaderboards.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.history.length === 0 ? (
              <p className="text-sm text-muted">No completed runs yet.</p>
            ) : (
              data.history.map((run) => (
                <Link
                  key={run.id}
                  href={`/runs/${run.id}/results`}
                  className="flex items-center justify-between gap-3 rounded-lg border border-line bg-background/40 px-3 py-2 text-sm transition hover:border-accent/50"
                >
                  <div>
                    <div className="font-medium">{runKindLabel(run.kind)}</div>
                    <div className="text-[11px] text-muted">
                      {run.topicTitle} · {formatDateTime(run.completedAt)}
                    </div>
                  </div>
                  <div className="text-right text-xs">
                    <div className="font-mono">
                      {run.score}/{run.maxScore}
                    </div>
                    <div className="text-accent">+{run.xp} XP</div>
                  </div>
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-accent" /> Topics
            </CardTitle>
            <CardDescription>One active topic at a time. XP and streak stay global.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.topics.map((topic) => (
              <div key={topic.id} className="rounded-lg border border-line bg-background/40 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-medium">{topic.title}</div>
                    <div className="text-[11px] text-muted">
                      {topic.conceptCount} concepts · {topic.masteredCount} mastered
                    </div>
                  </div>
                  <Badge tone={topic.status === "active" ? "success" : "neutral"}>{topic.status}</Badge>
                </div>
                <div className="mt-2 flex flex-wrap gap-1">
                  {topic.status !== "active" ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy === topic.id}
                      onClick={() => topicAction(topic.id, "activate")}
                    >
                      <Play className="h-3.5 w-3.5" /> Activate
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy === topic.id}
                      onClick={() => topicAction(topic.id, "archive")}
                    >
                      <Archive className="h-3.5 w-3.5" /> Archive
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="text-danger hover:text-danger"
                    disabled={busy === topic.id}
                    onClick={() => topicAction(topic.id, "delete")}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </Button>
                </div>
              </div>
            ))}
            <Link href="/topics/new" className={cn(buttonVariants({ variant: "secondary", size: "sm" }), "w-full")}>
              <Sparkles className="h-3.5 w-3.5" /> New topic
            </Link>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Stat({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string; hint: string }) {
  return (
    <Card>
      <CardContent className="flex items-start gap-3 pt-5">
        <span className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-panel-strong text-accent">{icon}</span>
        <div className="min-w-0">
          <div className="text-[10px] uppercase tracking-wide text-muted">{label}</div>
          <div className="truncate text-lg font-semibold">{value}</div>
          <div className="truncate text-[11px] text-muted">{hint}</div>
        </div>
      </CardContent>
    </Card>
  );
}

function ConceptDrawer({ concept, onClear }: { concept: Concept; onClear: () => void }) {
  const statusTone =
    concept.status === "strong"
      ? "success"
      : concept.status === "weak"
        ? "danger"
        : concept.status === "learning"
          ? "accent"
          : "neutral";
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <Badge tone={statusTone}>{concept.status}</Badge>
        <Button variant="ghost" size="sm" onClick={onClear}>
          Clear
        </Button>
      </div>
      <p className="text-xs leading-5 text-muted">{concept.description}</p>
      <div className="space-y-2">
        <Metric label="Mastery" value={percent(concept.mastery)} progress={concept.mastery} />
        <Metric label="Ability (Elo)" value={String(Math.round(concept.ability))} />
        <Metric label="Accuracy" value={concept.attempts > 0 ? `${concept.correct}/${concept.attempts} · ${percent(concept.accuracy)}` : "No attempts yet"} />
        <Metric label="Time vs target" value={`${concept.timeRatio.toFixed(2)}×`} />
        <Metric label="Confidence calibration" value={concept.attempts > 0 ? `${concept.confidenceBrier.toFixed(2)} Brier` : "—"} />
        <Metric label="Leitner box" value={`${concept.leitnerBox} / 4`} />
        <Metric label="Review due" value={concept.reviewDueAt ? formatDate(concept.reviewDueAt) : "Not scheduled"} />
      </div>
      <div>
        <div className="mb-1 text-[10px] uppercase tracking-wide text-muted">Misconception tags</div>
        {concept.misconceptions.length === 0 ? (
          <p className="text-xs text-muted">None recorded.</p>
        ) : (
          <div className="flex flex-wrap gap-1">
            {concept.misconceptions.map((tag) => (
              <Badge key={tag} tone="warning">
                {tag}
              </Badge>
            ))}
          </div>
        )}
      </div>
      <p className="text-[10px] leading-4 text-muted">
        Time is a flow and frustration signal only. Slow-but-correct never lowers ability.
      </p>
    </div>
  );
}

function Metric({ label, value, progress }: { label: string; value: string; progress?: number }) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs">
        <span className="text-muted">{label}</span>
        <span className="font-medium">{value}</span>
      </div>
      {progress !== undefined ? <Progress value={progress} /> : null}
    </div>
  );
}

function SkillTree({
  concepts,
  edges,
  selectedId,
  onSelect,
}: {
  concepts: Concept[];
  edges: Array<{ from: string; to: string; kind: string }>;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  if (concepts.length === 0) {
    return <p className="py-8 text-center text-sm text-muted">No concepts yet.</p>;
  }
  const bands = [1, 2, 3, 4, 5];
  const byBand = new Map<number, Concept[]>();
  for (const band of bands) byBand.set(band, []);
  for (const concept of concepts) {
    const band = Math.max(1, Math.min(5, concept.difficultyBand));
    byBand.get(band)?.push(concept);
  }
  for (const band of bands) byBand.get(band)?.sort((a, b) => b.mastery - a.mastery);
  const positions = new Map<string, { x: number; y: number }>();
  const columnWidth = 176;
  const rowHeight = 92;
  const maxRows = Math.max(...bands.map((band) => byBand.get(band)?.length ?? 0));
  const width = 5 * columnWidth + 40;
  const height = Math.max(360, maxRows * rowHeight + 100);
  for (const band of bands) {
    const items = byBand.get(band) ?? [];
    items.forEach((concept, index) => {
      positions.set(concept.id, {
        x: 40 + (band - 1) * columnWidth + columnWidth / 2,
        y: 58 + index * rowHeight,
      });
    });
  }
  const statusColor = (concept: Concept) => {
    if (concept.status === "strong") return "var(--success)";
    if (concept.status === "weak") return "var(--danger)";
    if (concept.status === "learning") return "var(--accent)";
    return "var(--muted)";
  };
  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="min-w-[860px]"
      role="img"
      aria-label="Concept skill tree"
    >
      <defs>
        <marker id="arrow" viewBox="0 0 10 10" refX="28" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill="var(--line)" />
        </marker>
      </defs>
      {bands.map((band) => (
        <text
          key={band}
          x={40 + (band - 1) * columnWidth + columnWidth / 2}
          y={20}
          textAnchor="middle"
          className="fill-muted text-[9px] uppercase tracking-widest"
        >
          Band {band}
        </text>
      ))}
      {edges.map((edge, index) => {
        const from = positions.get(edge.from);
        const to = positions.get(edge.to);
        if (!from || !to) return null;
        return (
          <line
            key={index}
            x1={from.x}
            y1={from.y}
            x2={to.x}
            y2={to.y}
            stroke="var(--line)"
            strokeWidth={1}
            strokeDasharray={edge.kind === "related" ? "3 4" : undefined}
            markerEnd="url(#arrow)"
            opacity={0.7}
          />
        );
      })}
      {concepts.map((concept) => {
        const point = positions.get(concept.id);
        if (!point) return null;
        const radius = 23;
        const circumference = 2 * Math.PI * radius;
        const dash = circumference * concept.mastery;
        const selected = concept.id === selectedId;
        return (
          <g
            key={concept.id}
            transform={`translate(${point.x} ${point.y})`}
            className="cursor-pointer outline-none"
            role="button"
            tabIndex={0}
            aria-label={`${concept.name}, mastery ${Math.round(concept.mastery * 100)} percent`}
            onClick={() => onSelect(concept.id)}
            onKeyDown={(event) => {
              if (event.key === "Enter" || event.key === " ") onSelect(concept.id);
            }}
          >
            <circle r={radius + 4} fill={selected ? "var(--accent-soft)" : "transparent"} opacity={selected ? 0.8 : 0} />
            <circle r={radius} fill="var(--panel)" stroke="var(--line)" strokeWidth={4} />
            <circle
              r={radius}
              fill="none"
              stroke={statusColor(concept)}
              strokeWidth={4}
              strokeLinecap="round"
              strokeDasharray={`${dash} ${circumference - dash}`}
              transform="rotate(-90)"
            />
            <text textAnchor="middle" y={4} className="fill-foreground text-[9px] font-semibold">
              {concept.attempts > 0 ? Math.round(concept.mastery * 100) : "—"}
            </text>
            <text
              textAnchor="middle"
              y={radius + 15}
              className="fill-foreground text-[9px]"
            >
              {concept.name.length > 20 ? `${concept.name.slice(0, 19)}…` : concept.name}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
