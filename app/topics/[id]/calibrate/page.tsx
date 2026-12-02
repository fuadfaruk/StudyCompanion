import Link from "next/link";
import { notFound } from "next/navigation";
import { and, desc, eq, inArray } from "drizzle-orm";
import { ArrowLeft, ArrowRight, Compass, Timer } from "lucide-react";
import { getDb } from "@/lib/db/client";
import { runs } from "@/lib/db/schema";
import { getTopicBundle } from "@/lib/services/topics";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { StartRunButton } from "@/components/start-run-button";

export const dynamic = "force-dynamic";

export default async function CalibratePage({ params }: PageProps<"/topics/[id]/calibrate">) {
  const { id } = await params;
  const bundle = getTopicBundle(id);
  if (!bundle) notFound();
  const db = getDb();
  const existing = db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.topic_id, id),
        inArray(runs.status, ["generating", "ready", "active"]),
        inArray(runs.kind, ["calibration_1", "calibration_2"]),
      ),
    )
    .orderBy(desc(runs.created_at))
    .get();
  const completed = db
    .select()
    .from(runs)
    .where(and(eq(runs.topic_id, id), eq(runs.kind, "calibration_2"), eq(runs.status, "complete")))
    .get();

  if (!bundle.topic.graph_confirmed) {
    return (
      <div className="mx-auto max-w-2xl py-10">
        <Card>
          <CardHeader>
            <CardTitle>Confirm the graph first</CardTitle>
            <CardDescription>Calibration needs a confirmed concept map.</CardDescription>
          </CardHeader>
          <CardFooter>
            <Link href="/topics/new" className={buttonVariants()}>
              Create a topic
            </Link>
          </CardFooter>
        </Card>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl space-y-5 py-6">
      <Link href="/" className="inline-flex items-center gap-1 text-xs text-muted hover:text-foreground">
        <ArrowLeft className="h-3.5 w-3.5" /> Home
      </Link>
      <div>
        <Badge tone="accent">Calibration</Badge>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">{bundle.topic.title}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          Two short waves of six items establish a starting ability per concept. There is no
          correctness feedback between waves. The second wave targets what the first one reveals.
        </p>
      </div>

      {completed ? (
        <Card>
          <CardHeader>
            <CardTitle>Calibration complete</CardTitle>
            <CardDescription>
              Your starting map is set. Practice runs now mix due reviews, weak concepts, related
              concepts, stretch items, and interleaving.
            </CardDescription>
          </CardHeader>
          <CardFooter className="gap-2">
            <Link href={`/runs/${completed.id}/results`} className={buttonVariants({ variant: "secondary" })}>
              View calibration summary
            </Link>
            <Link href="/" className={buttonVariants()}>
              Go home <ArrowRight className="h-4 w-4" />
            </Link>
          </CardFooter>
        </Card>
      ) : existing ? (
        <Card>
          <CardHeader>
            <CardTitle>Calibration in progress</CardTitle>
            <CardDescription>
              {existing.kind === "calibration_1" ? "Wave 1" : "Wave 2"} is ready to resume.
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Link href={`/runs/${existing.id}`} className={buttonVariants({ size: "lg" })}>
              Resume calibration <ArrowRight className="h-4 w-4" />
            </Link>
          </CardFooter>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-[1.2fr_1fr]">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Compass className="h-4 w-4 text-accent" /> Wave 1 · six items
              </CardTitle>
              <CardDescription>
                Stratified easy, medium, and hard. One hint and give-up are available. Answers,
                confidence, and timing are stored per item.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm text-muted">
              <div className="flex items-start gap-2">
                <Timer className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                Target times are quiet suggestions. They are a flow signal, never a grade.
              </div>
              <div className="flex items-start gap-2">
                <Compass className="mt-0.5 h-4 w-4 shrink-0 text-accent" />
                Wave 2 is generated after wave 1 is graded, with an orb-catcher intermission.
              </div>
            </CardContent>
            <CardFooter>
              <StartRunButton topicId={id} kind="calibration_1" label="Start wave 1" />
            </CardFooter>
          </Card>
          <Card className="border-dashed">
            <CardContent className="space-y-3 pt-5 text-sm text-muted">
              <p className="font-medium text-foreground">What this is not</p>
              <p>No pass/fail. No per-question feedback. No concept names during the run.</p>
              <p>Concept labels and mastery rings live only in Progress.</p>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
