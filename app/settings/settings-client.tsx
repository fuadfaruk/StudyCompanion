"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Download,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  ShieldAlert,
  Trash2,
  Upload,
  Zap,
} from "lucide-react";
import { apiFetch } from "@/lib/client";
import { usePreferences } from "@/components/preferences-provider";
import { StopAiButton } from "@/components/stop-ai-button";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type ProviderView = {
  id: string;
  label: string;
  kind: "openai" | "anthropic";
  baseUrl: string;
  model: string;
};

type SlotView = {
  task: string;
  providerId: string | null;
  modelOverride: string | null;
  temperature: number;
  maxTokens: number;
};

type SettingsView = {
  theme: string;
  sound: boolean;
  reducedMotion: boolean;
  budgetCents: number;
  budgetOverride: boolean;
  searchProvider: string;
  hasSearchKey: boolean;
};

type Initial = {
  providers: ProviderView[];
  slots: SlotView[];
  settings: SettingsView;
  spentCents: number;
};

const TASK_LABELS: Record<string, string> = {
  planner: "Planner · graph + plan",
  generator: "Generator · items",
  verifier: "Verifier · item QA",
  grader: "Grader · rubric",
  coach: "Coach · note + resources",
  resource: "Resource · fallback links",
};

export function SettingsClient({ initial }: { initial: Initial }) {
  const router = useRouter();
  const preferences = usePreferences();
  const [providers, setProviders] = useState(initial.providers);
  const [slots, setSlots] = useState(initial.slots);
  const [settings, setSettings] = useState(initial.settings);
  const [spentCents, setSpentCents] = useState(initial.spentCents);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const [providerForm, setProviderForm] = useState({
    label: "",
    kind: "openai" as "openai" | "anthropic",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
    apiKey: "",
    useForAll: true,
  });
  const [tests, setTests] = useState<Record<string, { ok: boolean; model?: string; latencyMs?: number; error?: string }>>({});
  const [allProviderId, setAllProviderId] = useState(initial.providers[0]?.id ?? "");
  const [allModel, setAllModel] = useState("");
  const [searchKey, setSearchKey] = useState("");
  const [budget, setBudget] = useState(String(initial.settings.budgetCents));
  const [override, setOverride] = useState(initial.settings.budgetOverride);
  const [resetWord, setResetWord] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  async function load() {
    const [providerPayload, settingsPayload, slotPayload] = await Promise.all([
      apiFetch<{ providers: ProviderView[] }>("/api/settings/providers"),
      apiFetch<{ settings: SettingsView; spentCents: number }>("/api/settings"),
      apiFetch<{ slots: SlotView[] }>("/api/settings/task-slots"),
    ]);
    setProviders(providerPayload.providers);
    setSlots(slotPayload.slots);
    setSettings(settingsPayload.settings);
    setSpentCents(settingsPayload.spentCents);
    setBudget(String(settingsPayload.settings.budgetCents));
    setOverride(settingsPayload.settings.budgetOverride);
    if (providerPayload.providers[0]?.id) setAllProviderId(providerPayload.providers[0].id);
    router.refresh();
  }

  async function addProvider() {
    setBusy("add-provider");
    setError(null);
    try {
      if (!providerForm.label.trim() || !providerForm.apiKey.trim()) {
        throw new Error("Label and API key are required.");
      }
      await apiFetch("/api/settings/providers", {
        method: "POST",
        body: JSON.stringify(providerForm),
      });
      setProviderForm((form) => ({ ...form, label: "", apiKey: "" }));
      await load();
      setNotice("Provider saved.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save provider.");
    } finally {
      setBusy(null);
    }
  }

  async function testProvider(id: string) {
    setBusy(`test-${id}`);
    setError(null);
    try {
      const result = await apiFetch<{ ok: boolean; model: string; latencyMs?: number; error?: string }>(
        `/api/settings/providers/${id}/test`,
        { method: "POST" },
      );
      setTests((current) => ({ ...current, [id]: result }));
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "Connection test failed.";
      setTests((current) => ({ ...current, [id]: { ok: false, error: message } }));
    } finally {
      setBusy(null);
    }
  }

  async function deleteProvider(id: string) {
    if (!window.confirm("Delete this provider? Task slots that used it will become unassigned.")) return;
    setBusy(`delete-${id}`);
    try {
      await apiFetch(`/api/settings/providers/${id}`, { method: "DELETE" });
      await load();
      setNotice("Provider removed.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete provider.");
    } finally {
      setBusy(null);
    }
  }

  async function saveSlots() {
    setBusy("slots");
    setError(null);
    try {
      await apiFetch("/api/settings/task-slots", {
        method: "PATCH",
        body: JSON.stringify({ slots }),
      });
      await load();
      setNotice("Task routing saved.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save task routing.");
    } finally {
      setBusy(null);
    }
  }

  async function useOneModel() {
    if (!selectedAllProviderId) {
      setError("Add a provider first.");
      return;
    }
    setBusy("one-model");
    setError(null);
    try {
      await apiFetch("/api/settings/task-slots", {
        method: "PATCH",
        body: JSON.stringify({ useForAll: true, providerId: selectedAllProviderId, modelOverride: allModel || null }),
      });
      await load();
      setNotice("Every task now points at that provider.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not route tasks.");
    } finally {
      setBusy(null);
    }
  }

  async function patchSettings(body: Record<string, unknown>, message: string) {
    setBusy("settings");
    setError(null);
    try {
      await apiFetch("/api/settings", { method: "PATCH", body: JSON.stringify(body) });
      await load();
      setNotice(message);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not save settings.");
    } finally {
      setBusy(null);
    }
  }

  async function saveSearch() {
    const body: Record<string, unknown> = { searchProvider: settings.searchProvider };
    if (searchKey.trim()) body.searchApiKey = searchKey.trim();
    setSearchKey("");
    await patchSettings(body, "Search settings saved.");
  }

  async function importFile(file: File) {
    setBusy("import");
    setError(null);
    try {
      const text = await file.text();
      const data = JSON.parse(text) as Record<string, unknown>;
      if (!window.confirm("Import will replace current StudyCompanion data. Continue?")) return;
      await apiFetch("/api/export", {
        method: "POST",
        body: JSON.stringify({ confirm: "IMPORT", data }),
      });
      await load();
      setNotice("Data imported.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Import failed.");
    } finally {
      setBusy(null);
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  async function resetData() {
    if (resetWord !== "DELETE") return;
    setBusy("reset");
    setError(null);
    try {
      await apiFetch("/api/export", {
        method: "DELETE",
        body: JSON.stringify({ confirm: "DELETE" }),
      });
      setResetWord("");
      await load();
      setNotice("Learning data cleared. Providers and routing were kept.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Reset failed.");
    } finally {
      setBusy(null);
    }
  }

  const selectedAllProviderId = allProviderId || providers[0]?.id || "";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Settings</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          Providers, task routing, budget, search, appearance, and local data controls. Nothing
          here leaves this machine except requests to the providers you configure.
        </p>
      </div>

      {error ? <Alert tone="danger">{error}</Alert> : null}
      {notice ? <Alert tone="success">{notice}</Alert> : null}

      <Card>
        <CardHeader>
          <CardTitle>Providers</CardTitle>
          <CardDescription>
            Platform key formats differ, so each provider stores its own kind, base URL, model, and
            encrypted key. Test connection sends a tiny prompt.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {providers.length === 0 ? (
            <Alert tone="warning">No provider yet. Add one below before creating a topic.</Alert>
          ) : (
            <div className="space-y-2">
              {providers.map((provider) => {
                const test = tests[provider.id];
                return (
                  <div
                    key={provider.id}
                    className="flex flex-col gap-3 rounded-xl border border-line bg-background/40 p-3 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{provider.label}</span>
                        <Badge tone={provider.kind === "anthropic" ? "warning" : "accent"}>
                          {provider.kind}
                        </Badge>
                        <span className="text-xs text-muted">{provider.model}</span>
                      </div>
                      <div className="truncate text-[11px] text-muted">{provider.baseUrl}</div>
                      {test ? (
                        <div className={cn("mt-1 text-[11px]", test.ok ? "text-success" : "text-danger")}>
                          {test.ok
                            ? `Connected · ${test.model} · ${test.latencyMs ?? 0}ms`
                            : test.error ?? "Connection failed"}
                        </div>
                      ) : null}
                    </div>
                    <div className="flex gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => testProvider(provider.id)}
                        disabled={busy === `test-${provider.id}`}
                      >
                        {busy === `test-${provider.id}` ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Zap className="h-3.5 w-3.5" />
                        )}
                        Test
                      </Button>
                      {busy === `test-${provider.id}` ? (
                        <StopAiButton label="Stop" />
                      ) : null}
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Delete ${provider.label}`}
                        onClick={() => deleteProvider(provider.id)}
                        disabled={busy === `delete-${provider.id}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <div className="grid gap-3 rounded-xl border border-line bg-panel-strong/40 p-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="provider-label">Label</Label>
              <Input
                id="provider-label"
                value={providerForm.label}
                placeholder="My gateway"
                onChange={(event) => setProviderForm({ ...providerForm, label: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="provider-kind">Kind</Label>
              <Select
                id="provider-kind"
                value={providerForm.kind}
                onChange={(event) => {
                  const kind = event.target.value as "openai" | "anthropic";
                  setProviderForm({
                    ...providerForm,
                    kind,
                    baseUrl: kind === "anthropic" ? "https://api.anthropic.com" : "https://api.openai.com/v1",
                    model: kind === "anthropic" ? "claude-sonnet-4-5" : "gpt-4.1-mini",
                  });
                }}
              >
                <option value="openai">OpenAI-compatible</option>
                <option value="anthropic">Anthropic Messages</option>
              </Select>
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="provider-url">Base URL</Label>
              <Input
                id="provider-url"
                value={providerForm.baseUrl}
                onChange={(event) => setProviderForm({ ...providerForm, baseUrl: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="provider-model">Model</Label>
              <Input
                id="provider-model"
                value={providerForm.model}
                onChange={(event) => setProviderForm({ ...providerForm, model: event.target.value })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="provider-key">API key</Label>
              <Input
                id="provider-key"
                type="password"
                autoComplete="off"
                value={providerForm.apiKey}
                placeholder="Stored encrypted"
                onChange={(event) => setProviderForm({ ...providerForm, apiKey: event.target.value })}
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-muted sm:col-span-2">
              <input
                type="checkbox"
                checked={providerForm.useForAll}
                onChange={(event) => setProviderForm({ ...providerForm, useForAll: event.target.checked })}
              />
              Point every task slot at this provider
            </label>
            <div className="sm:col-span-2">
              <Button onClick={addProvider} disabled={busy === "add-provider"}>
                {busy === "add-provider" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                Add provider
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Task routing</CardTitle>
          <CardDescription>
            Use a strong model for planning, verification, and grading; a cheaper one for
            generation. If a slot fails, the planner slot and then any configured provider are
            tried.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-col gap-2 rounded-xl border border-dashed border-line bg-background/40 p-3 sm:flex-row sm:items-end">
            <div className="flex-1 space-y-1.5">
              <Label>One model for everything</Label>
              <div className="flex gap-2">
                <Select value={selectedAllProviderId} onChange={(event) => setAllProviderId(event.target.value)}>
                  <option value="">Choose provider</option>
                  {providers.map((provider) => (
                    <option key={provider.id} value={provider.id}>
                      {provider.label}
                    </option>
                  ))}
                </Select>
                <Input
                  value={allModel}
                  placeholder="optional model override"
                  onChange={(event) => setAllModel(event.target.value)}
                />
              </div>
            </div>
            <Button variant="secondary" onClick={useOneModel} disabled={busy === "one-model"}>
              {busy === "one-model" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />}
              Apply to all
            </Button>
          </div>

          <div className="space-y-2">
            {slots.map((slot, index) => (
              <div key={slot.task} className="grid gap-2 rounded-xl border border-line bg-background/40 p-3 md:grid-cols-[1.4fr_1.4fr_1fr_auto] md:items-end">
                <div>
                  <div className="text-xs font-medium">{TASK_LABELS[slot.task] ?? slot.task}</div>
                  <div className="text-[10px] text-muted">{slot.task}</div>
                </div>
                <div className="space-y-1">
                  <Label>Provider</Label>
                  <Select
                    value={slot.providerId ?? ""}
                    onChange={(event) => {
                      const next = [...slots];
                      next[index] = { ...slot, providerId: event.target.value || null };
                      setSlots(next);
                    }}
                  >
                    <option value="">Fallback</option>
                    {providers.map((provider) => (
                      <option key={provider.id} value={provider.id}>
                        {provider.label}
                      </option>
                    ))}
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label>Model override</Label>
                  <Input
                    value={slot.modelOverride ?? ""}
                    placeholder="provider default"
                    onChange={(event) => {
                      const next = [...slots];
                      next[index] = { ...slot, modelOverride: event.target.value || null };
                      setSlots(next);
                    }}
                  />
                </div>
                <div className="text-[11px] text-muted md:pb-2">temp {slot.temperature}</div>
              </div>
            ))}
          </div>
          <Button onClick={saveSlots} disabled={busy === "slots"}>
            {busy === "slots" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
            Save routing
          </Button>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Budget guard</CardTitle>
            <CardDescription>
              Rough token estimates are checked on the server before generation and grading.
              Spent is derived from logged usage in the last 30 days.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between rounded-lg border border-line bg-background/40 px-3 py-2 text-sm">
              <span className="text-muted">Spent (30 days)</span>
              <span className="font-mono">{spentCents.toFixed(2)}¢</span>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="budget">Monthly cap (cents)</Label>
              <Input
                id="budget"
                type="number"
                min={0}
                value={budget}
                onChange={(event) => setBudget(event.target.value)}
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={override}
                onChange={(event) => setOverride(event.target.checked)}
              />
              Allow generation even when the estimate exceeds the remaining cap
            </label>
            <Button
              variant="secondary"
              onClick={() =>
                patchSettings(
                  { budgetCents: Number(budget), budgetOverride: override },
                  "Budget saved.",
                )
              }
              disabled={busy === "settings"}
            >
              <Save className="h-4 w-4" /> Save budget
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Resource search</CardTitle>
            <CardDescription>
              Web search is optional. Without it, resources are AI-curated and clearly marked
              unverified. Links are cached per concept for 14 days.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-1.5">
              <Label>Search provider</Label>
              <Select
                value={settings.searchProvider}
                onChange={(event) => setSettings({ ...settings, searchProvider: event.target.value })}
              >
                <option value="none">None · AI-curated links</option>
                <option value="tavily">Tavily</option>
                <option value="brave">Brave Search</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Search API key {settings.hasSearchKey ? "· saved" : ""}</Label>
              <Input
                type="password"
                autoComplete="off"
                value={searchKey}
                placeholder={settings.hasSearchKey ? "Replace saved key" : "Optional"}
                onChange={(event) => setSearchKey(event.target.value)}
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={saveSearch} disabled={busy === "settings"}>
                <Save className="h-4 w-4" /> Save search
              </Button>
              {settings.hasSearchKey ? (
                <Button
                  variant="ghost"
                  onClick={() => patchSettings({ clearSearchKey: true }, "Search key cleared.")}
                >
                  Clear key
                </Button>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Appearance and motion</CardTitle>
          <CardDescription>
            Dark is the default. Reduced motion disables particles, the orb animation, and
            non-essential transitions.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          <button
            className={cn(
              "rounded-xl border p-4 text-left transition",
              settings.theme === "dark" ? "border-accent bg-accent/10" : "border-line bg-background/40",
            )}
            onClick={() => {
              preferences.setThemePreference("dark");
              setSettings({ ...settings, theme: "dark" });
            }}
          >
            <div className="text-sm font-medium">Dark</div>
            <div className="mt-1 text-[11px] text-muted">Developer / arcade</div>
          </button>
          <button
            className={cn(
              "rounded-xl border p-4 text-left transition",
              settings.theme === "light" ? "border-accent bg-accent/10" : "border-line bg-background/40",
            )}
            onClick={() => {
              preferences.setThemePreference("light");
              setSettings({ ...settings, theme: "light" });
            }}
          >
            <div className="text-sm font-medium">Light</div>
            <div className="mt-1 text-[11px] text-muted">Paper-like contrast</div>
          </button>
          <div className="space-y-3 rounded-xl border border-line bg-background/40 p-4">
            <label className="flex items-center justify-between gap-2 text-xs">
              <span>Sound effects</span>
              <input
                type="checkbox"
                checked={preferences.sound}
                onChange={(event) => {
                  preferences.setSound(event.target.checked);
                  setSettings({ ...settings, sound: event.target.checked });
                }}
              />
            </label>
            <label className="flex items-center justify-between gap-2 text-xs">
              <span>Reduced motion</span>
              <input
                type="checkbox"
                checked={preferences.reducedMotion}
                onChange={(event) => {
                  preferences.setReducedMotion(event.target.checked);
                  setSettings({ ...settings, reducedMotion: event.target.checked });
                }}
              />
            </label>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Local data</CardTitle>
          <CardDescription>
            Export includes settings, providers (encrypted keys), topics, items, runs, and
            history. Import replaces everything. Reset keeps providers and routing.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <a href="/api/export" className="inline-flex h-10 items-center gap-2 rounded-lg border border-line bg-panel-strong px-4 text-sm font-medium transition hover:border-accent/60">
            <Download className="h-4 w-4" /> Export JSON
          </a>
          <input
            ref={fileRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              if (file) void importFile(file);
            }}
          />
          <Button variant="secondary" onClick={() => fileRef.current?.click()} disabled={busy === "import"}>
            {busy === "import" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            Import JSON
          </Button>
          <Button
            variant="ghost"
            onClick={() => router.refresh()}
            disabled={busy !== null}
          >
            <RefreshCw className="h-4 w-4" /> Refresh
          </Button>
        </CardContent>
        <CardFooter className="flex-col items-start gap-2 border-t border-line pt-4">
          <div className="flex items-center gap-2 text-xs font-medium text-danger">
            <ShieldAlert className="h-4 w-4" /> Delete all learning data
          </div>
          <p className="text-[11px] text-muted">
            Type DELETE to remove topics, items, runs, resources, history, XP, and streaks. This
            cannot be undone.
          </p>
          <div className="flex w-full max-w-md gap-2">
            <Input
              value={resetWord}
              placeholder="DELETE"
              onChange={(event) => setResetWord(event.target.value)}
            />
            <Button variant="danger" onClick={resetData} disabled={resetWord !== "DELETE" || busy === "reset"}>
              {busy === "reset" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
              Reset
            </Button>
          </div>
        </CardFooter>
      </Card>

      <Card className="border-dashed">
        <CardContent className="space-y-2 pt-5 text-xs leading-5 text-muted">
          <p>
            Coding answers are AI-reviewed against a rubric, not executed. The app never claims a
            test suite passed. Resource links may be unverified when search is not configured.
          </p>
          <p>
            The server binds to 127.0.0.1 by default. Do not expose it to a network without adding
            authentication. Deleting <code className="font-mono">data/secret.key</code> invalidates
            saved provider keys unless <code className="font-mono">APP_SECRET</code> is set.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
