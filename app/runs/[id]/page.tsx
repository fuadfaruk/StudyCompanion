import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { runs } from "@/lib/db/schema";
import { getActiveRun } from "@/lib/runs/serialize";
import { RunExperience } from "./run-experience";

export const dynamic = "force-dynamic";

export default async function RunPage({ params }: PageProps<"/runs/[id]">) {
  const { id } = await params;
  const db = getDb();
  const run = db.select().from(runs).where(eq(runs.id, id)).get();
  if (!run) notFound();
  if (run.status === "complete" || run.status === "failed") {
    redirect(`/runs/${id}/results`);
  }
  if (run.status === "abandoned") {
    redirect("/");
  }
  const active = getActiveRun(id);
  if (!active) notFound();
  const edition =
    run.kind === "calibration_1" ? 1 : run.kind === "calibration_2" ? 2 : null;
  return (
    <RunExperience
      runId={id}
      initial={active}
      initialStatus={run.status}
      calibrationWave={edition}
      boss={run.kind === "boss"}
      runKind={run.kind}
    />
  );
}
