"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { apiFetch } from "@/lib/client";
import { usePreferences } from "@/components/preferences-provider";
import { OrbCatcher } from "@/components/minigame/orb-catcher";
import { StopAiButton } from "@/components/stop-ai-button";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select, Textarea } from "@/components/ui/input";

type GraphNode = {
  id?: string;
  temp_id?: string;
  name: string;
  description: string;
  difficulty_band: number;
  origin?: string;
};

type GraphEdge = { from: string; to: string; kind: "prerequisite" | "related" };

type TopicPayload = {
  topic: { id: string; title: string; scope_summary: string };
  concepts: Array<{
    id: string;
    name: string;
    description: string;
    difficulty_band: number;
    origin: string;
  }>;
  edges: Array<{ from_concept_id: string; to_concept_id: string; kind: string }>;
};

export function NewTopicClient() {
  const router = useRouter();
  const { reducedMotion } = usePreferences();
  const [phase, setPhase] = useState<"form" | "generating" | "graph">("form");
  const [error, setError] = useState<string | null>(null);
  const [gamePoints, setGamePoints] = useState(0);
  const [gameHidden, setGameHidden] = useState(false);
  const [form, setForm] = useState({
    title: "",
    focusPrompt: "",
    notes: "",
    goalType: "",
    dailyMinutes: "",
    targetDate: "",
  });
  const [topicId, setTopicId] = useState("");
  const [scopeSummary, setScopeSummary] = useState("");
  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [saving, setSaving] = useState(false);
  const [newCounter, setNewCounter] = useState(0);
  const generationAbortRef = useRef<AbortController | null>(null);
  const stoppedRef = useRef(false);

  async function generate() {
    if (!form.title.trim()) {
      setError("Enter a topic first.");
      return;
    }
    setError(null);
    setPhase("generating");
    setGameHidden(false);
    setGamePoints(0);
    stoppedRef.current = false;
    const controller = new AbortController();
    generationAbortRef.current = controller;
    try {
      const payload = await apiFetch<TopicPayload>("/api/topics", {
        method: "POST",
        signal: controller.signal,
        body: JSON.stringify({
          title: form.title,
          focusPrompt: form.focusPrompt || undefined,
          notes: form.notes || undefined,
          goalType: form.goalType || undefined,
          dailyMinutes: form.dailyMinutes ? Number(form.dailyMinutes) : undefined,
          targetDate: form.targetDate || undefined,
        }),
      });
      setTopicId(payload.topic.id);
      setScopeSummary(payload.topic.scope_summary);
      setNodes(
        payload.concepts.map((concept) => ({
          id: concept.id,
          name: concept.name,
          description: concept.description,
          difficulty_band: concept.difficulty_band,
          origin: concept.origin,
        })),
      );
      setEdges(
        payload.edges.map((edge) => ({
          from: edge.from_concept_id,
          to: edge.to_concept_id,
          kind: edge.kind === "related" ? "related" : "prerequisite",
        })),
      );
      setPhase("graph");
    } catch (caught) {
      if (stoppedRef.current) return;
      setError(caught instanceof Error ? caught.message : "Graph generation failed.");
      setPhase("form");
    } finally {
      if (generationAbortRef.current === controller) generationAbortRef.current = null;
    }
  }

  function stopGeneration() {
    stoppedRef.current = true;
    generationAbortRef.current?.abort();
    setError("Stopped. No more AI requests are being sent.");
    setPhase("form");
  }

  function nodeKey(node: GraphNode): string {
    return node.id ?? node.temp_id ?? node.name;
  }

  function updateNode(index: number, patch: Partial<GraphNode>) {
    const next = [...nodes];
    next[index] = { ...next[index], ...patch };
    setNodes(next);
  }

  function removeNode(index: number) {
    const node = nodes[index];
    const key = nodeKey(node);
    setNodes(nodes.filter((_, current) => current !== index));
    setEdges(edges.filter((edge) => edge.from !== key && edge.to !== key));
  }

  function addNode() {
    const temp = `new_${newCounter + 1}`;
    setNewCounter((value) => value + 1);
    setNodes([
      ...nodes,
      {
        temp_id: temp,
        name: "New concept",
        description: "Add a short description of what this concept covers.",
        difficulty_band: 3,
        origin: "user",
      },
    ]);
  }

  async function confirm() {
    if (nodes.length < 8) {
      setError("Keep at least 8 concepts in the graph.");
      return;
    }
    if (nodes.some((node) => !node.name.trim() || !node.description.trim())) {
      setError("Every concept needs a name and description.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await apiFetch(`/api/topics/${topicId}/graph`, {
        method: "POST",
        body: JSON.stringify({
          scopeSummary,
          nodes: nodes.map((node) => ({
            id: node.id,
            temp_id: node.temp_id,
            name: node.name,
            description: node.description,
            difficulty_band: node.difficulty_band,
          })),
          edges,
          confirm: true,
        }),
      });
      router.push(`/topics/${topicId}/calibrate`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not confirm graph.");
      setSaving(false);
    }
  }

  if (phase === "generating") {
    return (
      <div className="mx-auto max-w-2xl space-y-4 py-8">
        <div className="text-center">
          <Badge tone="accent">
            <Sparkles className="h-3 w-3" /> Scoping {form.title}
          </Badge>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight">Building a concept graph…</h1>
          <p className="mt-2 text-sm text-muted">
            This usually takes a little while. Catch a few orbs; it will not affect your mastery.
          </p>
          <div className="mt-3 flex items-center justify-center gap-2">
            <StopAiButton label="Stop generation" onStopped={stopGeneration} />
            <span className="text-[11px] text-muted">Stops every pending AI request.</span>
          </div>
        </div>
        {gameHidden ? (
          <Alert>Generation is still running in the background.</Alert>
        ) : (
          <OrbCatcher
            active
            reducedMotion={reducedMotion}
            onPoints={setGamePoints}
            onSkip={() => setGameHidden(true)}
          />
        )}
        <p className="text-center text-[11px] text-muted">
          Orbs caught while scoping: {gamePoints}. This wait has no mastery effect.
        </p>
      </div>
    );
  }

  if (phase === "graph") {
    return (
      <div className="space-y-5">
        <div className="flex flex-col justify-between gap-3 md:flex-row md:items-end">
          <div>
            <Badge tone="accent">Graph draft</Badge>
            <h1 className="mt-2 text-3xl font-bold tracking-tight">{form.title}</h1>
            <p className="mt-1 text-sm text-muted">
              Keep, trim, and add. Nothing is shown during runs; this map powers Progress.
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={() => setPhase("form")}>
              <ArrowLeft className="h-4 w-4" /> Back
            </Button>
            <Button onClick={confirm} disabled={saving}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
              Confirm & calibrate
            </Button>
          </div>
        </div>
        {error ? <Alert tone="danger">{error}</Alert> : null}

        <Card>
          <CardHeader>
            <CardTitle>Scope summary</CardTitle>
            <CardDescription>One or two sentences that keep future generation on topic.</CardDescription>
          </CardHeader>
          <CardContent>
            <Textarea value={scopeSummary} onChange={(event) => setScopeSummary(event.target.value)} />
          </CardContent>
        </Card>

        <div className="flex items-center justify-between">
          <div className="text-sm text-muted">
            {nodes.length} concepts · {edges.length} edges
          </div>
          <Button variant="secondary" size="sm" onClick={addNode}>
            <Plus className="h-4 w-4" /> Add concept
          </Button>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {nodes.map((node, index) => (
            <Card key={`${nodeKey(node)}-${index}`} className="bg-panel/80">
              <CardContent className="space-y-3 pt-4">
                <div className="flex items-start gap-2">
                  <Input
                    value={node.name}
                    onChange={(event) => updateNode(index, { name: event.target.value })}
                    aria-label="Concept name"
                  />
                  <Select
                    className="w-24"
                    value={node.difficulty_band}
                    aria-label="Difficulty band"
                    onChange={(event) => updateNode(index, { difficulty_band: Number(event.target.value) })}
                  >
                    {[1, 2, 3, 4, 5].map((band) => (
                      <option key={band} value={band}>
                        Band {band}
                      </option>
                    ))}
                  </Select>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Remove ${node.name}`}
                    onClick={() => removeNode(index)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                <Textarea
                  value={node.description}
                  rows={3}
                  className="min-h-20"
                  onChange={(event) => updateNode(index, { description: event.target.value })}
                  aria-label="Concept description"
                />
                <div className="flex items-center justify-between">
                  <Badge tone={node.origin === "user" ? "warning" : "neutral"}>
                    {node.origin === "user" ? "added by you" : "AI proposal"}
                  </Badge>
                  <span className="text-[10px] text-muted">{nodeKey(node).slice(0, 10)}</span>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
        <CardFooter className="justify-end">
          <Button onClick={confirm} disabled={saving}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
            Confirm & calibrate
          </Button>
        </CardFooter>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <div>
        <Badge tone="accent">New topic</Badge>
        <h1 className="mt-2 text-3xl font-bold tracking-tight">What are you learning?</h1>
        <p className="mt-2 text-sm leading-6 text-muted">
          Be specific enough to scope. Optional focus notes and pasted notes are used during
          generation but never leave this machine except as part of provider prompts.
        </p>
      </div>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Card>
        <CardContent className="space-y-4 pt-5">
          <div className="space-y-1.5">
            <Label htmlFor="topic-title">Topic</Label>
            <Input
              id="topic-title"
              autoFocus
              placeholder="e.g. JavaScript async patterns"
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="topic-focus">Focus prompt · optional</Label>
            <Textarea
              id="topic-focus"
              rows={3}
              placeholder="Anything the graph should emphasize or avoid?"
              value={form.focusPrompt}
              onChange={(event) => setForm({ ...form, focusPrompt: event.target.value })}
            />
          </div>
          <details className="rounded-xl border border-line bg-background/40 p-4">
            <summary className="cursor-pointer text-sm font-medium">
              Optional notes, goal, and pace
            </summary>
            <div className="mt-4 space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="topic-notes">Pasted notes</Label>
                <Textarea
                  id="topic-notes"
                  rows={6}
                  placeholder="Paste course notes, a syllabus, or constraints. Kept locally."
                  value={form.notes}
                  onChange={(event) => setForm({ ...form, notes: event.target.value })}
                />
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="goal">Goal</Label>
                  <Input
                    id="goal"
                    placeholder="Interview prep"
                    value={form.goalType}
                    onChange={(event) => setForm({ ...form, goalType: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="minutes">Minutes/day</Label>
                  <Input
                    id="minutes"
                    type="number"
                    min={5}
                    max={600}
                    placeholder="20"
                    value={form.dailyMinutes}
                    onChange={(event) => setForm({ ...form, dailyMinutes: event.target.value })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="date">Target date</Label>
                  <Input
                    id="date"
                    type="date"
                    value={form.targetDate}
                    onChange={(event) => setForm({ ...form, targetDate: event.target.value })}
                  />
                </div>
              </div>
            </div>
          </details>
          <div className="flex justify-end">
            <Button onClick={generate} size="lg">
              <Sparkles className="h-4 w-4" /> Generate graph
            </Button>
          </div>
        </CardContent>
      </Card>
      <p className="text-center text-[11px] text-muted">
        v1 accepts a topic, focus, and pasted notes only. URL and PDF ingestion arrive in v1.1.
      </p>
    </div>
  );
}
