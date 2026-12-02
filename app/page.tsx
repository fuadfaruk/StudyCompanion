import Link from "next/link";
import { and, desc, eq, ne } from "drizzle-orm";
import {
  ArrowRight,
  Flame,
  Layers,
  Plus,
  Radar,
  ShieldCheck,
  Sparkles,
  Target,
  Trophy,
} from "lucide-react";
import { getDb } from "@/lib/db/client";
import {
  conceptState,
  concepts,
  profile,
  providers,
  runs,
} from "@/lib/db/schema";
import { getActiveTopic } from "@/lib/services/topics";
import { findResumableRun } from "@/lib/runs/create";
import { bossStatus } from "@/lib/gamification/boss";
import { levelProgress } from "@/lib/gamification/levels";
import { displayStreak, localDateKey } from "@/lib/gamification/streak";
import { runsSinceLastBoss } from "@/lib/runs/submit";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { LevelRing } from "@/components/level-ring";
import { StartRunButton } from "@/components/start-run-button";
import { runKindLabel, formatDateTime, cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default function HomePage() {
  const db = getDb();
  const providerRows = db.select().from(providers).all();
  const profileRow = db.select().from(profile).where(eq(profile.id, 1)).get();
  const activeTopic = getActiveTopic();
  const level = levelProgress(profileRow?.xp ?? 0);
  const resumable = activeTopic
    ? findResumableRun(activeTopic.id)
    : null;

  if (providerRows.length === 0) {
    return <SetupTakeover />;
  }

  const activeConcepts = activeTopic
    ? db.select().from(concepts).where(eq(concepts.topic_id, activeTopic.id)).all()
    : [];
  const states = activeConcepts.length
    ? db
        .select()
        .from(conceptState)
        .all()
        .filter((state) => activeConcepts.some((concept) => concept.id === state.concept_id))
    : [];
  const mastered = states.filter((state) => state.mastery >= 0.7).length;
  const completedRuns = db.select().from(runs).where(eq(runs.status, "complete")).all();
  const recentRuns = activeTopic
    ? db
        .select()
        .from(runs)
        .where(
          and(
            eq(runs.topic_id, activeTopic.id),
            eq(runs.status, "complete"),
            ne(runs.kind, "calibration_1"),
          ),
        )
        .orderBy(desc(runs.completed_at))
        .limit(3)
        .all()
    : [];
  const calibrated = activeTopic
    ? completedRuns.some(
        (run) => run.topic_id === activeTopic.id && run.kind === "calibration_2",
      )
    : false;
  const boss = bossStatus({
    completedRunsSinceBoss: runsSinceLastBoss(completedRuns),
    masteredCount: states.filter((state) => state.mastery >= 0.7).length,
    bossCount: completedRuns.filter((run) => run.kind === "boss").length,
  });
  const streak = displayStreak({
    current: profileRow?.streak_current ?? 0,
    freezes: profileRow?.freezes ?? 0,
    lastRunDate: profileRow?.last_run_date ?? null,
    dateKey: localDateKey(),
  });
  const avgMastery =
    states.length > 0 ? states.reduce((sum, state) => sum + state.mastery, 0) / states.length : 0;

  return (
    <div className="space-y-8">
      <section className="flex flex-col justify-between gap-6 rounded-3xl border border-line bg-panel/70 p-6 backdrop-blur md:flex-row md:items-center">
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="accent">Local · single-user</Badge>
            {streak.current > 0 ? (
              <Badge tone="warning">
                <Flame className="h-3 w-3" /> {streak.current}-day streak
              </Badge>
            ) : null}
            {streak.freezePending ? <Badge>Freeze covers the missed day</Badge> : null}
            {profileRow?.freezes ? <Badge>Freeze available</Badge> : null}
            {streak.atRisk ? <Badge tone="danger">Streak needs a run today</Badge> : null}
          </div>
          <h1 className="max-w-2xl text-3xl font-bold tracking-tight md:text-4xl">
            Productive struggle, packaged as short runs.
          </h1>
          <p className="max-w-2xl text-sm leading-6 text-muted">
            Mixed questions, one hint, no feedback until the end. The concept map stays behind
            the Progress tab so the run itself feels like a jump-cut practice session.
          </p>
        </div>
        <div className="flex items-center gap-5">
          <LevelRing level={level.level} progress={level.progress} />
          <div className="space-y-1 text-sm">
            <div className="font-semibold">{profileRow?.xp ?? 0} XP</div>
            <div className="text-xs text-muted">{level.toNext} XP to level {level.level + 1}</div>
            <div className="text-xs text-muted">{profileRow?.total_minutes ?? 0} focused minutes</div>
          </div>
        </div>
      </section>

      <section className="grid gap-4 md:grid-cols-3">
        <StatCard icon={<Target className="h-4 w-4" />} label="Active topic" value={activeTopic?.title ?? "None"} hint={activeTopic ? `${activeConcepts.length} concepts · ${mastered} mastered` : "Create your first topic"} />
        <StatCard icon={<Layers className="h-4 w-4" />} label="Average mastery" value={`${Math.round(avgMastery * 100)}%`} hint={`${completedRuns.length} completed runs`} />
        <StatCard icon={<Trophy className="h-4 w-4" />} label="Boss status" value={boss.ready ? "Ready" : `${boss.runsUntilBoss} runs`} hint={boss.ready ? boss.reason ?? "" : "Five runs or three mastered concepts"} />
      </section>

      {!activeTopic ? (
        <Card className="overflow-hidden">
          <div className="grid gap-6 p-6 md:grid-cols-[1.4fr_1fr] md:p-8">
            <div className="space-y-3">
              <Badge tone="accent">Step 1</Badge>
              <h2 className="text-2xl font-semibold tracking-tight">Pick something worth struggling with</h2>
              <p className="max-w-xl text-sm leading-6 text-muted">
                Enter a topic. Add focus notes if you have them. The AI proposes a scoped concept
                graph, and you keep only the nodes that matter before calibration starts.
              </p>
              <Link href="/topics/new" className={cn(buttonVariants({ size: "lg" }), "mt-2")}>
                <Plus className="h-4 w-4" /> Create a topic <ArrowRight className="h-4 w-4" />
              </Link>
            </div>
            <div className="rounded-2xl border border-dashed border-line bg-background/40 p-5 text-sm text-muted">
              <p className="mb-2 font-medium text-foreground">What v1 expects</p>
              <ul className="space-y-2">
                <li>• A free-text topic, optional focus prompt, optional pasted notes.</li>
                <li>• A 15–30 node graph you confirm or trim.</li>
                <li>• A two-wave calibration of six items each.</li>
                <li>• Runs of 5–8 verified questions, ten to fifteen minutes.</li>
              </ul>
            </div>
          </div>
        </Card>
      ) : (
        <section className="grid gap-4 lg:grid-cols-[1.35fr_1fr]">
          <Card className="overflow-hidden">
            <CardHeader>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <CardDescription>Current focus</CardDescription>
                  <CardTitle className="text-xl">{activeTopic.title}</CardTitle>
                </div>
                <Badge tone={calibrated ? "success" : "warning"}>
                  {calibrated ? "Calibrated" : "Calibration pending"}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="space-y-5">
              <p className="text-sm leading-6 text-muted">{activeTopic.scope_summary}</p>
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                <MiniStat label="Mastered" value={`${mastered}/${activeConcepts.length}`} />
                <MiniStat label="Runs" value={String(completedRuns.filter((run) => run.topic_id === activeTopic.id).length)} />
                <MiniStat label="Next review" value={`${states.filter((state) => state.review_due_at && state.review_due_at <= new Date().getTime()).length} due`} />
              </div>
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs text-muted">
                  <span>Concept mastery (hidden during runs)</span>
                  <span>{Math.round(avgMastery * 100)}%</span>
                </div>
                <Progress value={avgMastery} />
              </div>
            </CardContent>
            <CardFooter className="flex-wrap gap-2">
              {resumable ? (
                <Link href={`/runs/${resumable.id}`} className={buttonVariants({ size: "lg" })}>
                  Resume {runKindLabel(resumable.kind)}
                  <ArrowRight className="h-4 w-4" />
                </Link>
              ) : calibrated ? (
                <StartRunButton topicId={activeTopic.id} label="Start practice run" />
              ) : (
                <Link href={`/topics/${activeTopic.id}/calibrate`} className={buttonVariants({ size: "lg" })}>
                  Start calibration <ArrowRight className="h-4 w-4" />
                </Link>
              )}
              {calibrated && boss.ready ? (
                <StartRunButton
                  topicId={activeTopic.id}
                  kind="boss"
                  label="Start boss run"
                  variant="secondary"
                  size="lg"
                  resume={false}
                />
              ) : null}
              <Link href="/progress" className={buttonVariants({ variant: "ghost", size: "lg" })}>
                Open progress
              </Link>
            </CardFooter>
          </Card>

          <div className="space-y-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Radar className="h-4 w-4 text-accent" /> Recent runs
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {recentRuns.length === 0 ? (
                  <p className="text-sm text-muted">
                    No completed runs yet. Calibration will populate this list.
                  </p>
                ) : (
                  recentRuns.map((run) => (
                    <Link
                      key={run.id}
                      href={`/runs/${run.id}/results`}
                      className="flex items-center justify-between gap-3 rounded-lg border border-line bg-background/40 px-3 py-2 text-sm transition hover:border-accent/50"
                    >
                      <div>
                        <div className="font-medium">{runKindLabel(run.kind)}</div>
                        <div className="text-[11px] text-muted">{formatDateTime(run.completed_at)}</div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono text-xs">
                          {run.score ?? 0}/{run.max_score ?? 0}
                        </div>
                        <div className="text-[11px] text-accent">+{run.xp_awarded} XP</div>
                      </div>
                    </Link>
                  ))
                )}
              </CardContent>
            </Card>
            <Card className="border-dashed">
              <CardContent className="flex items-start gap-3 pt-5 text-sm text-muted">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                <p>
                  No leaderboard, no notifications. Streaks are recomputed from completed runs
                  whenever you open the app.
                </p>
              </CardContent>
            </Card>
          </div>
        </section>
      )}
    </div>
  );
}

function SetupTakeover() {
  return (
    <div className="mx-auto max-w-3xl py-10">
      <Card className="overflow-hidden">
        <div className="border-b border-line bg-gradient-to-br from-accent/10 via-transparent to-transparent p-8">
          <span className="grid h-12 w-12 place-items-center rounded-xl border border-accent/40 bg-accent/10 text-accent">
            <Sparkles className="h-5 w-5" />
          </span>
          <h1 className="mt-5 text-3xl font-bold tracking-tight">Connect a model first</h1>
          <p className="mt-3 max-w-xl text-sm leading-6 text-muted">
            StudyCompanion runs locally, but content generation and rubric grading need an AI
            provider. Add an OpenAI-compatible endpoint or an Anthropic key. Keys are encrypted
            on this machine and never reach the browser.
          </p>
        </div>
        <CardContent className="space-y-4 pt-6">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-background/40 p-4">
              <p className="text-sm font-medium">OpenAI-compatible</p>
              <p className="mt-1 text-xs leading-5 text-muted">
                Custom base URL, bearer key, model name. Works with gateways and local proxies.
              </p>
            </div>
            <div className="rounded-xl border border-line bg-background/40 p-4">
              <p className="text-sm font-medium">Anthropic</p>
              <p className="mt-1 text-xs leading-5 text-muted">
                Messages API with x-api-key. Use the model id available to your account.
              </p>
            </div>
          </div>
          <Link href="/settings" className={buttonVariants({ size: "lg" })}>
            Open provider settings <ArrowRight className="h-4 w-4" />
          </Link>
          <p className="text-[11px] text-muted">
            After a provider is saved, create a topic from the home screen.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  hint,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  hint: string;
}) {
  return (
    <Card>
      <CardContent className="flex items-start gap-3 pt-5">
        <span className="grid h-9 w-9 place-items-center rounded-lg border border-line bg-panel-strong text-accent">
          {icon}
        </span>
        <div className="min-w-0">
          <div className="text-[11px] uppercase tracking-wide text-muted">{label}</div>
          <div className="truncate text-lg font-semibold">{value}</div>
          <div className="truncate text-[11px] text-muted">{hint}</div>
        </div>
      </CardContent>
    </Card>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-background/40 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wide text-muted">{label}</div>
      <div className="text-sm font-semibold">{value}</div>
    </div>
  );
}
