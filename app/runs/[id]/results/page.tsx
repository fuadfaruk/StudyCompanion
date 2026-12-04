import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  Flame,
  Sparkles,
  Target,
  Trophy,
  Zap,
} from "lucide-react";
import { getDb } from "@/lib/db/client";
import { conceptState, concepts, events, profile, resources, runs } from "@/lib/db/schema";
import { getResultRun, type ResultItemView } from "@/lib/runs/serialize";
import { getRunBadges, runsSinceLastBoss } from "@/lib/runs/submit";
import { levelProgress } from "@/lib/gamification/levels";
import { bossStatus } from "@/lib/gamification/boss";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { LevelRing } from "@/components/level-ring";
import { RetryGrading, RetryGeneration } from "@/components/results/retry-grading";
import { ResultsActions, RepairButton } from "@/components/results/result-actions";
import { ResourceList } from "@/components/results/resource-list";
import { buttonVariants } from "@/components/ui/button";
import { cn, formatDateTime, formatDuration, percent, runKindLabel } from "@/lib/utils";

export const dynamic = "force-dynamic";

type Coach = {
  clicked?: string;
  shaky?: string;
  next_focus?: string;
  search_queries?: string[];
};

export default async function ResultsPage({ params }: PageProps<"/runs/[id]/results">) {
  const { id } = await params;
  const result = getResultRun(id);
  if (!result) notFound();
  const { run, items } = result;
  if (run.status === "generating" || run.status === "ready" || run.status === "active") {
    redirect(`/runs/${id}`);
  }
  if (run.status === "abandoned") redirect("/");
  const db = getDb();
  const profileRow = db.select().from(profile).where(eq(profile.id, 1)).get();
  const level = levelProgress(profileRow?.xp ?? 0);
  const badges = getRunBadges(id);
  const freeze = db
    .select()
    .from(events)
    .where(eq(events.type, "freeze"))
    .all()
    .find((event) => event.payload_json?.run_id === id);
  const allRuns = db.select().from(runs).where(eq(runs.status, "complete")).all();
  const masteredCount = db
    .select()
    .from(conceptState)
    .all()
    .filter((state) => state.mastery >= 0.7).length;
  const boss = bossStatus({
    completedRunsSinceBoss: runsSinceLastBoss(allRuns),
    masteredCount,
    bossCount: allRuns.filter((run) => run.kind === "boss").length,
  });
  const resourceRows = db
    .select({
      id: resources.id,
      title: resources.title,
      url: resources.url,
      domain: resources.domain,
      snippet: resources.snippet,
      source: resources.source,
      saved: resources.saved,
      rating: resources.rating,
      conceptName: concepts.name,
    })
    .from(resources)
    .innerJoin(concepts, eq(resources.concept_id, concepts.id))
    .where(eq(resources.topic_id, run.topic_id))
    .orderBy(desc(resources.fetched_at))
    .limit(8)
    .all();

  if (run.status === "failed") {
    return (
      <div className="mx-auto max-w-2xl space-y-4 py-10">
        <Badge tone="danger">{items.length === 0 ? "Generation failed" : "Grading failed"}</Badge>
        <h1 className="text-3xl font-bold tracking-tight">
          {items.length === 0 ? "No verified run could be built" : "Your answers are safe"}
        </h1>
        <p className="text-sm leading-6 text-muted">
          {run.error ??
            "Something failed server-side. Nothing unverified was shown, and every response was preserved."}
        </p>
        <Card>
          <CardContent className="space-y-4 pt-5">
            {items.length === 0 ? <RetryGeneration runId={run.id} /> : <RetryGrading runId={run.id} />}
            <Link href="/" className={buttonVariants({ variant: "ghost" })}>
              Back home
            </Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (run.kind === "calibration_1") {
    const wave2 = db
      .select()
      .from(runs)
      .where(eq(runs.topic_id, run.topic_id))
      .orderBy(desc(runs.created_at))
      .all()
      .find((candidate) => candidate.kind === "calibration_2");
    return (
      <div className="mx-auto max-w-2xl space-y-4 py-10">
        <Badge tone="accent">Calibration · Wave 1</Badge>
        <h1 className="text-3xl font-bold tracking-tight">Wave one is in the books</h1>
        <p className="text-sm leading-6 text-muted">
          No feedback yet, by design. The second wave is generated from how wave one went and will
          mix the remaining under-sampled concepts.
        </p>
        <Card>
          <CardContent className="space-y-3 pt-5">
            {wave2 ? (
              <Link
                href={wave2.status === "complete" ? `/runs/${wave2.id}/results` : `/runs/${wave2.id}`}
                className={buttonVariants({ size: "lg" })}
              >
                {wave2.status === "complete" ? "View wave 2 summary" : "Continue to wave 2"}
              </Link>
            ) : (
              <Link href="/" className={buttonVariants({ size: "lg" })}>
                Back home
              </Link>
            )}
            <p className="text-xs text-muted">
              Score and item review unlock after wave two, when calibration is complete.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const coach = (run.coach_json ?? {}) as Coach;
  const score = run.score ?? 0;
  const maxScore = run.max_score ?? 0;
  const ratio = maxScore > 0 ? score / maxScore : 0;
  const correct = items.filter((item) => (item.grade ?? 0) >= 2).length;
  const missed = items.length - correct;
  const bossClear = run.kind === "boss";
  const difficultySum = items
    .filter((item) => (item.grade ?? 0) >= 2)
    .reduce((sum, item) => sum + item.difficulty, 0);
  const hintFree = items.every((item) => !item.hint_used);
  const miniGame = Math.min(15, run.mini_game_points);
  const xpParts = [
    { label: "Run completed", value: 10 },
    { label: `${correct} correct × 4`, value: correct * 4 },
    { label: "Difficulty of correct items", value: difficultySum },
    { label: "Hint-free bonus", value: hintFree ? 5 : 0 },
    { label: "Boss clear bonus", value: bossClear ? 10 : 0 },
    { label: "Mini-game bonus", value: miniGame },
  ];
  const xpTotal = xpParts.reduce((sum, part) => sum + part.value, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 md:flex-row md:items-start">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={run.kind === "boss" ? "danger" : "accent"}>{runKindLabel(run.kind)}</Badge>
            {run.kind === "calibration_2" ? <Badge tone="success">Calibration complete</Badge> : null}
            <Badge>{formatDateTime(run.completed_at)}</Badge>
          </div>
          <h1 className="mt-2 text-3xl font-bold tracking-tight">Results: {run.topic_title}</h1>
          <p className="mt-1 text-sm text-muted">
            Score and a three-part note up front. Concrete numbers live in Progress.
          </p>
        </div>
        <div className="flex items-center gap-4">
          <ScoreRing ratio={ratio} score={score} maxScore={maxScore} />
          <LevelRing level={level.level} progress={level.progress} size={92} />
        </div>
      </div>

      {freeze ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-warning">
          <Flame className="h-4 w-4" /> A streak freeze covered one missed day. Current streak:{" "}
          {profileRow?.streak_current ?? 0}.
        </div>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-accent" /> Coach note
            </CardTitle>
            <CardDescription>Plain language, no per-concept percentages.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <CoachRow
              icon={<CheckCircle2 className="h-4 w-4 text-success" />}
              title="What clicked"
              text={coach.clicked || "Finish another run to get a sharper read here."}
            />
            <CoachRow
              icon={<AlertTriangle className="h-4 w-4 text-warning" />}
              title="Where it wobbled"
              text={coach.shaky || "No obvious weak spot from this run."}
            />
            <CoachRow
              icon={<Target className="h-4 w-4 text-accent" />}
              title="What to do next"
              text={coach.next_focus || "A short related drill is the best next step."}
            />
          </CardContent>
          <CardFooter className="flex-wrap gap-2">
            <ResultsActions
              runId={run.id}
              topicId={run.topic_id}
              missed={missed}
              bossReady={boss.ready}
              calibration={run.kind === "calibration_2"}
              failed={false}
            />
          </CardFooter>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center gap-2 text-sm">
                <Zap className="h-4 w-4 text-accent" /> XP breakdown
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {xpParts.map((part) => (
                <div key={part.label} className="flex items-center justify-between text-xs">
                  <span className="text-muted">{part.label}</span>
                  <span className="font-mono">+{part.value}</span>
                </div>
              ))}
              <div className="mt-2 flex items-center justify-between border-t border-line pt-2 text-sm font-semibold">
                <span>Total</span>
                <span className="text-accent">+{run.xp_awarded || xpTotal} XP</span>
              </div>
              <div className="text-[11px] text-muted">
                Level {level.level} · {level.toNext} XP to level {level.level + 1}
              </div>
            </CardContent>
          </Card>

          {badges.length > 0 ? (
            <Card className="border-accent/30 bg-accent/5">
              <CardHeader className="pb-2">
                <CardTitle className="flex items-center gap-2 text-sm">
                  <Trophy className="h-4 w-4 text-accent" /> New badges
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-2">
                {badges.map((badge) => (
                  <div key={badge.id} className="rounded-lg border border-line bg-background/40 p-2 text-xs">
                    <div className="font-medium">{badge.label}</div>
                    <div className="text-muted">{badge.description}</div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm">Run shape</CardTitle>
            </CardHeader>
            <CardContent className="grid grid-cols-3 gap-2 text-center">
              <MiniStat label="Correct" value={`${correct}/${items.length}`} />
              <MiniStat label="Score" value={`${Math.round(score * 10) / 10}/${maxScore}`} />
              <MiniStat label="Hints" value={hintFree ? "None" : "Used"} />
            </CardContent>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Resources for the shaky parts</CardTitle>
          <CardDescription>
            Cached per concept for 14 days. Curated links are marked unverified; web results are
            only as good as the search provider.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ResourceList
            initial={resourceRows.map((resource) => ({
              id: resource.id,
              title: resource.title,
              url: resource.url,
              domain: resource.domain,
              snippet: resource.snippet,
              source: resource.source,
              saved: Boolean(resource.saved),
              rating: resource.rating,
              conceptName: resource.conceptName,
            }))}
          />
        </CardContent>
      </Card>

      <div>
        <h2 className="mb-3 text-lg font-semibold tracking-tight">Item review</h2>
        <div className="space-y-2">
          {items.map((item) => (
            <ItemReview key={item.run_item_id} item={item} />
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {missed > 0 ? <RepairButton runId={run.id} /> : null}
        <Link href="/progress" className={buttonVariants({ variant: "secondary" })}>
          Open Progress
        </Link>
        <Link href="/" className={buttonVariants({ variant: "ghost" })}>
          Home
        </Link>
      </div>
    </div>
  );
}

function CoachRow({ icon, title, text }: { icon: React.ReactNode; title: string; text: string }) {
  return (
    <div className="flex items-start gap-3 rounded-xl border border-line bg-background/40 p-3">
      <span className="mt-0.5">{icon}</span>
      <div>
        <div className="text-xs font-medium">{title}</div>
        <p className="mt-1 text-sm leading-6 text-muted">{text}</p>
      </div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-background/40 px-2 py-2">
      <div className="text-[10px] uppercase tracking-wide text-muted">{label}</div>
      <div className="text-sm font-semibold">{value}</div>
    </div>
  );
}

function ScoreRing({ ratio, score, maxScore }: { ratio: number; score: number; maxScore: number }) {
  const radius = 42;
  const circumference = 2 * Math.PI * radius;
  const dash = circumference * Math.max(0, Math.min(1, ratio));
  const tone = ratio >= 0.75 ? "var(--success)" : ratio >= 0.5 ? "var(--accent)" : "var(--warning)";
  return (
    <div className="relative grid h-28 w-28 place-items-center" aria-label={`Score ${score} out of ${maxScore}`}>
      <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={radius} fill="none" stroke="var(--line)" strokeWidth="8" />
        <circle
          cx="50"
          cy="50"
          r={radius}
          fill="none"
          stroke={tone}
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circumference - dash}`}
        />
      </svg>
      <div className="text-center">
        <div className="text-2xl font-bold leading-none">
          {Math.round(score * 10) / 10}
          <span className="text-sm text-muted">/{maxScore}</span>
        </div>
        <div className="mt-1 text-[10px] uppercase tracking-wide text-muted">{percent(ratio)}</div>
      </div>
    </div>
  );
}

function optionsOf(payload: Record<string, unknown>): Array<{ id: string; label: string }> {
  if (!Array.isArray(payload.options)) return [];
  return payload.options
    .map((option) => {
      if (!option || typeof option !== "object") return null;
      const record = option as Record<string, unknown>;
      if (typeof record.id !== "string" || typeof record.label !== "string") return null;
      return { id: record.id, label: record.label };
    })
    .filter((option): option is { id: string; label: string } => option !== null);
}

function optionLabel(item: ResultItemView, id: string): string {
  const options = optionsOf(item.payload);
  const option = options.find((candidate) => candidate.id === id);
  return option ? `${option.id}. ${option.label}` : id;
}

function answerText(item: ResultItemView): string {
  if (item.given_up) return "Given up";
  const answer = item.answer;
  if (!answer) return "No answer";
  switch (item.kind) {
    case "mcq":
      return typeof answer.option_id === "string" ? optionLabel(item, answer.option_id) : "No answer";
    case "multi": {
      const ids = Array.isArray(answer.option_ids) ? (answer.option_ids as string[]) : [];
      return ids.length ? ids.map((id) => optionLabel(item, id)).join("\n") : "No answer";
    }
    case "numeric":
      return answer.value === undefined ? "No answer" : String(answer.value);
    case "short":
    case "conceptual":
    case "coding":
      return typeof answer.text === "string" && answer.text.trim() ? answer.text : "No answer";
    case "ordering":
      return Array.isArray(answer.order) ? (answer.order as string[]).join(" → ") : "No answer";
    default:
      return JSON.stringify(answer);
  }
}

function correctText(item: ResultItemView): string {
  const key = item.answer_key;
  switch (item.kind) {
    case "mcq":
      return typeof key.option_id === "string" ? optionLabel(item, key.option_id) : "";
    case "multi": {
      const ids = Array.isArray(key.option_ids) ? (key.option_ids as string[]) : [];
      return ids.map((id) => optionLabel(item, id)).join("\n");
    }
    case "numeric": {
      const tolerance = typeof key.tolerance === "number" ? ` (±${key.tolerance})` : "";
      return `${String(key.value ?? "")}${tolerance}`;
    }
    case "short":
      return Array.isArray(key.accepted) ? (key.accepted as string[]).join(" · ") : "";
    case "ordering":
      return Array.isArray(key.order) ? (key.order as string[]).join(" → ") : "";
    case "conceptual":
      return Array.isArray(key.key_points) ? (key.key_points as string[]).join("\n") : item.explanation;
    case "coding":
      return typeof key.reference === "string" ? key.reference : "";
    default:
      return "";
  }
}

function ItemReview({ item }: { item: ResultItemView }) {
  const grade = item.grade ?? 0;
  const tone = grade === 3 ? "success" : grade === 2 ? "accent" : grade === 1 ? "warning" : "danger";
  const isCode = item.kind === "coding" || item.kind === "conceptual";
  const correct = correctText(item);
  const user = answerText(item);
  const timeRatio = item.est_seconds > 0 ? item.elapsed_ms / (item.est_seconds * 1000) : 1;
  return (
    <details className="group rounded-xl border border-line bg-panel/80">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-4 py-3">
        <ChevronDown className="h-4 w-4 shrink-0 text-muted transition group-open:rotate-180" />
        <span className="text-xs text-muted">#{item.position + 1}</span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{item.stem}</span>
        <Badge tone={tone}>{grade}/3</Badge>
        <Badge>{item.kind}</Badge>
        {item.given_up ? <Badge tone="warning">skipped</Badge> : null}
      </summary>
      <div className="space-y-3 border-t border-line px-4 py-4 text-sm">
        <div className="flex flex-wrap gap-2 text-[11px] text-muted">
          <span>Concept: {item.concept_name}</span>
          <span>Target {formatDuration(item.est_seconds)}</span>
          <span>Actual {formatDuration(Math.round(item.elapsed_ms / 1000))}</span>
          <span>Time ratio {timeRatio.toFixed(2)}</span>
          {item.confidence ? <span>Confidence: {item.confidence}</span> : null}
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <div className="rounded-lg border border-line bg-background/40 p-3">
            <div className="mb-1 text-[10px] uppercase tracking-wide text-muted">Your answer</div>
            <pre className={cn("whitespace-pre-wrap break-words font-sans text-sm", isCode ? "font-mono text-xs" : "")}>{user}</pre>
          </div>
          <div className="rounded-lg border border-success/30 bg-success/5 p-3">
            <div className="mb-1 text-[10px] uppercase tracking-wide text-success">Expected</div>
            <pre className="whitespace-pre-wrap break-words font-mono text-xs">{correct || "See explanation"}</pre>
          </div>
        </div>
        {item.feedback_text ? (
          <div className="rounded-lg border border-line bg-background/40 p-3 text-xs leading-5 text-muted">
            <span className="font-medium text-foreground">Grader feedback: </span>
            {item.feedback_text}
          </div>
        ) : null}
        <div className="rounded-lg border border-line bg-background/40 p-3">
          <div className="mb-1 text-[10px] uppercase tracking-wide text-muted">Why</div>
          <p className="whitespace-pre-wrap text-xs leading-5 text-muted">{item.explanation}</p>
          {item.rationale && item.rationale !== item.explanation ? (
            <p className="mt-2 text-[11px] text-muted">Rationale: {item.rationale}</p>
          ) : null}
        </div>
        {item.rubric.length > 0 ? (
          <div>
            <div className="mb-1 text-[10px] uppercase tracking-wide text-muted">Rubric</div>
            <ul className="space-y-1 text-xs text-muted">
              {item.rubric.map((criterion, index) => {
                const record = criterion as Record<string, unknown>;
                const label = String(record.criterion ?? "Criterion");
                const description = String(record.description ?? "");
                return (
                  <li key={index}>
                    <span className="text-foreground">{label}</span>
                    {description && description !== label ? `: ${description}` : ""}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null}
      </div>
    </details>
  );
}
