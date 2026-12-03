"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import { Bug, Bot, Check, Copy, Minus, RefreshCw, Server, Trash2 } from "lucide-react";
import {
  clearClientDebug,
  getClientDebugEntries,
  hydrateClientDebug,
  subscribeClientDebug,
} from "@/lib/debug/client";
import type { ClientDebugEntry, DebugEntry } from "@/lib/debug/types";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const DEBUG_ENABLED =
  process.env.NODE_ENV !== "production" ||
  process.env.NEXT_PUBLIC_STUDYCOMPANION_DEBUG === "1";

type Tab = "app" | "ai" | "server";

function pretty(value: unknown): string {
  if (typeof value === "string") {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function timeLabel(ts: number): string {
  return new Date(ts).toLocaleTimeString(undefined, { hour12: false });
}

function matches(entry: unknown, query: string): boolean {
  if (!query) return true;
  try {
    return JSON.stringify(entry).toLowerCase().includes(query);
  } catch {
    return true;
  }
}

function isAiCall(entry: DebugEntry): boolean {
  if (entry.scope !== "ai" || !entry.event.startsWith("provider.")) return false;
  return (
    entry.request !== undefined ||
    entry.response !== undefined ||
    entry.responseText !== undefined
  );
}

function aiStatus(entry: DebugEntry): number | undefined {
  const data = entry.data as { status?: unknown } | undefined;
  return typeof data?.status === "number" ? data.status : undefined;
}

function aiTaskModel(entry: DebugEntry): { task: string; model: string | null } {
  const data = entry.data as { task?: unknown; model?: unknown } | undefined;
  return {
    task: typeof data?.task === "string" ? data.task : "completion",
    model: typeof data?.model === "string" ? data.model : null,
  };
}

function CopyButton({ text, title = "Copy JSON" }: { text: string; title?: string }) {
  const [copied, setCopied] = useState(false);
  const copy = useCallback(
    async (event: MouseEvent<HTMLButtonElement>) => {
      event.stopPropagation();
      try {
        await navigator.clipboard.writeText(text);
        setCopied(true);
        window.setTimeout(() => setCopied(false), 1500);
      } catch {
        setCopied(false);
      }
    },
    [text],
  );
  return (
    <button
      type="button"
      onClick={(event) => void copy(event)}
      title={title}
      className="inline-flex shrink-0 items-center gap-1 rounded border border-line/70 px-1.5 py-0.5 text-[10px] font-medium text-muted transition hover:border-accent/40 hover:bg-panel-strong hover:text-accent"
    >
      {copied ? <Check className="h-3 w-3 text-success" /> : <Copy className="h-3 w-3" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

function RawBlock({ label, value }: { label: string; value: unknown }) {
  if (value === undefined) return null;
  const text = pretty(value);
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <div className="text-[10px] font-semibold uppercase tracking-wide text-muted">{label}</div>
        <CopyButton text={text} title={`Copy ${label} JSON`} />
      </div>
      <pre className="max-h-72 overflow-auto rounded-md border border-line/70 bg-background/70 p-2 text-[11px] leading-relaxed whitespace-pre-wrap break-all">
        {text}
      </pre>
    </div>
  );
}

function StatusPill({ tone, children }: { tone: "ok" | "bad" | "warn"; children: ReactNode }) {
  return (
    <span
      className={cn(
        "rounded-full border px-1.5 py-0.5 text-[10px] font-semibold",
        tone === "ok" && "border-success/40 bg-success/10 text-success",
        tone === "bad" && "border-danger/40 bg-danger/10 text-danger",
        tone === "warn" && "border-warning/40 bg-warning/10 text-warning",
      )}
    >
      {children}
    </span>
  );
}

function ClientRow({ entry }: { entry: ClientDebugEntry }) {
  const [open, setOpen] = useState(false);
  const bad = entry.ok === false;
  return (
    <div className="border-b border-line/60">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-panel-strong"
      >
        <span className="mt-0.5 w-[62px] shrink-0 font-mono text-[10px] text-muted">
          {timeLabel(entry.ts)}
        </span>
        <StatusPill tone={bad ? "bad" : "ok"}>{entry.status ?? (bad ? "ERR" : "…")}</StatusPill>
        <span className="shrink-0 font-mono text-[11px] text-accent">{entry.method}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-[11px]">{entry.url}</span>
        {entry.durationMs !== undefined ? (
          <span className="shrink-0 font-mono text-[10px] text-muted">
            {Math.round(entry.durationMs)}ms
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="space-y-3 px-3 pb-3">
          <RawBlock label="Request JSON" value={entry.request} />
          <RawBlock label="Response (raw)" value={entry.responseText ?? entry.response} />
          <RawBlock label="Error" value={entry.error} />
          <RawBlock label="Entry (raw)" value={entry} />
        </div>
      ) : null}
    </div>
  );
}

function AiRow({ entry }: { entry: DebugEntry }) {
  const [open, setOpen] = useState(false);
  const status = aiStatus(entry);
  const { task, model } = aiTaskModel(entry);
  const tone =
    (status !== undefined && status >= 400) || entry.level === "error"
      ? "bad"
      : entry.level === "warn"
        ? "warn"
        : "ok";
  return (
    <div className="border-b border-line/60">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-panel-strong"
      >
        <span className="mt-0.5 w-[62px] shrink-0 font-mono text-[10px] text-muted">
          {timeLabel(entry.ts)}
        </span>
        <StatusPill tone={tone}>{status ?? entry.level.toUpperCase()}</StatusPill>
        <span className="min-w-0 flex-1">
          <span className="font-mono text-[11px] text-accent">{task}</span>
          {model ? <span className="ml-2 font-mono text-[10px] text-muted">{model}</span> : null}
        </span>
        {entry.durationMs !== undefined ? (
          <span className="shrink-0 font-mono text-[10px] text-muted">
            {Math.round(entry.durationMs)}ms
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="space-y-3 px-3 pb-3">
          <RawBlock label="Input → request" value={entry.request} />
          <RawBlock label="Output ← response" value={entry.responseText ?? entry.response} />
        </div>
      ) : null}
    </div>
  );
}

function ServerRow({ entry }: { entry: DebugEntry }) {
  const [open, setOpen] = useState(false);
  const tone =
    entry.level === "error" ? "bad" : entry.level === "warn" ? "warn" : "ok";
  return (
    <div className="border-b border-line/60">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="flex w-full items-start gap-2 px-3 py-2 text-left text-xs transition-colors hover:bg-panel-strong"
      >
        <span className="mt-0.5 w-[62px] shrink-0 font-mono text-[10px] text-muted">
          {timeLabel(entry.ts)}
        </span>
        <StatusPill tone={tone}>{entry.level.toUpperCase()}</StatusPill>
        <span className="min-w-0 flex-1">
          <span className="font-mono text-[11px] text-accent">
            {entry.scope}.{entry.event}
          </span>
          {entry.message ? <span className="ml-2 text-muted">{entry.message}</span> : null}
        </span>
        {entry.durationMs !== undefined ? (
          <span className="shrink-0 font-mono text-[10px] text-muted">
            {Math.round(entry.durationMs)}ms
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="space-y-3 px-3 pb-3">
          <RawBlock label="Request JSON" value={entry.request} />
          <RawBlock label="Response (raw)" value={entry.responseText ?? entry.response} />
          <RawBlock label="Data" value={entry.data} />
          <RawBlock label="Error" value={entry.error} />
          <RawBlock label="Entry (raw)" value={entry} />
        </div>
      ) : null}
    </div>
  );
}

export function DebugInspector() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>("app");
  const [clientEntries, setClientEntries] = useState<ClientDebugEntry[]>([]);
  const [serverEntries, setServerEntries] = useState<DebugEntry[]>([]);
  const [serverEnabled, setServerEnabled] = useState(false);
  const [serverFile, setServerFile] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [refreshToken, setRefreshToken] = useState(0);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const sync = () => {
      setClientEntries([...getClientDebugEntries()].reverse());
    };
    hydrateClientDebug();
    sync();
    return subscribeClientDebug(sync);
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch("/api/debug/logs?limit=300", { cache: "no-store" });
        if (cancelled) return;
        if (response.status === 404) {
          setServerEnabled(false);
          setServerError(null);
          setServerEntries([]);
          return;
        }
        if (!response.ok) {
          setServerEnabled(false);
          setServerError(`Log endpoint returned HTTP ${response.status}`);
          return;
        }
        const payload = (await response.json()) as {
          enabled?: boolean;
          file?: string;
          entries?: DebugEntry[];
        };
        if (cancelled) return;
        setServerEnabled(Boolean(payload.enabled));
        setServerFile(payload.file ?? null);
        setServerEntries([...(payload.entries ?? [])].reverse());
        setServerError(null);
      } catch (error) {
        if (cancelled) return;
        setServerError(error instanceof Error ? error.message : "Could not load the server log.");
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [open, refreshToken]);

  const normalizedQuery = query.trim().toLowerCase();
  const filteredClient = useMemo(
    () => clientEntries.filter((entry) => matches(entry, normalizedQuery)),
    [clientEntries, normalizedQuery],
  );
  const filteredAi = useMemo(
    () =>
      serverEntries.filter(
        (entry) => isAiCall(entry) && matches(entry, normalizedQuery),
      ),
    [serverEntries, normalizedQuery],
  );
  const filteredServer = useMemo(
    () => serverEntries.filter((entry) => matches(entry, normalizedQuery)),
    [serverEntries, normalizedQuery],
  );

  const copyVisible = useCallback(async () => {
    const payload =
      tab === "app" ? filteredClient : tab === "ai" ? filteredAi : filteredServer;
    try {
      await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }, [filteredAi, filteredClient, filteredServer, tab]);

  const clearAll = useCallback(async () => {
    clearClientDebug();
    setClientEntries([]);
    if (serverEnabled) {
      try {
        await fetch("/api/debug/logs", { method: "DELETE" });
        setServerEntries([]);
      } catch {
        // Ignore; the in-memory list is already cleared.
      }
    }
  }, [serverEnabled]);

  if (!DEBUG_ENABLED) return null;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed bottom-4 right-4 z-[100] flex items-center gap-2 rounded-full border border-accent/40 bg-accent px-3 py-2 text-xs font-semibold text-slate-950 shadow-[0_0_28px_-6px_var(--accent)] transition hover:bg-accent-strong"
        title="Open the debug inspector"
      >
        <Bug className="h-4 w-4" />
        Debug
        {clientEntries.length > 0 ? (
          <span className="rounded-full bg-slate-950/15 px-1.5 py-0.5 text-[10px]">
            {clientEntries.length}
          </span>
        ) : null}
      </button>
    );
  }

  return (
    <div
      className="fixed bottom-4 right-4 z-[100] flex flex-col overflow-hidden rounded-xl border border-line bg-panel shadow-2xl"
      style={{ width: "min(96vw, 880px)", height: "min(74vh, 660px)" }}
    >
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <Bug className="h-4 w-4 text-accent" />
        <span className="text-sm font-semibold">Debug inspector</span>
        <span
          className={cn("h-2 w-2 rounded-full", serverEnabled ? "bg-success" : "bg-muted")}
          title={serverEnabled ? "Server logging is on" : "Server logging is off"}
        />
        <span className="text-[11px] text-muted">
          {serverEnabled ? "server log on" : "server log off"}
        </span>
        <div className="ml-auto flex items-center gap-0.5">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setRefreshToken((value) => value + 1)}
            title="Refresh server log"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void copyVisible()} title="Copy visible raw JSON">
            <Copy className="h-3.5 w-3.5" />
            {copied ? "Copied" : null}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => void clearAll()} title="Clear both logs">
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => setOpen(false)} title="Minimize">
            <Minus className="h-4 w-4" />
          </Button>
        </div>
      </div>

      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        <button
          type="button"
          onClick={() => setTab("app")}
          className={cn(
            "rounded-md px-2.5 py-1 text-xs font-medium transition",
            tab === "app" ? "bg-accent/10 text-accent" : "text-muted hover:bg-panel-strong",
          )}
        >
          <Bug className="mr-1 inline h-3 w-3" />
          App API
          <span className="ml-1.5 text-[10px] text-muted">{filteredClient.length}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("ai")}
          title="Only AI provider requests and responses (in/out). May contain answer keys."
          className={cn(
            "rounded-md px-2.5 py-1 text-xs font-medium transition",
            tab === "ai" ? "bg-accent/10 text-accent" : "text-muted hover:bg-panel-strong",
          )}
        >
          <Bot className="mr-1 inline h-3 w-3" />
          AI calls
          <span className="ml-1.5 text-[10px] text-muted">{filteredAi.length}</span>
        </button>
        <button
          type="button"
          onClick={() => setTab("server")}
          title="Raw prompts and provider responses. Debug only: may contain answer keys."
          className={cn(
            "rounded-md px-2.5 py-1 text-xs font-medium transition",
            tab === "server" ? "bg-accent/10 text-accent" : "text-muted hover:bg-panel-strong",
          )}
        >
          <Server className="mr-1 inline h-3 w-3" />
          Server &amp; AI
          <span className="ml-1.5 text-[10px] text-muted">{filteredServer.length}</span>
        </button>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Filter raw JSON…"
          className="ml-auto h-8 w-52 rounded-md border border-line bg-background px-2 text-xs outline-none focus:border-accent"
        />
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        {tab === "app" ? (
          filteredClient.length > 0 ? (
            filteredClient.map((entry) => <ClientRow key={entry.id} entry={entry} />)
          ) : (
            <p className="px-3 py-6 text-center text-xs text-muted">No app API calls captured yet.</p>
          )
        ) : tab === "ai" ? (
          serverError ? (
            <p className="px-3 py-6 text-center text-xs text-danger">{serverError}</p>
          ) : filteredAi.length > 0 ? (
            filteredAi.map((entry) => <AiRow key={entry.id} entry={entry} />)
          ) : (
            <p className="px-3 py-6 text-center text-xs text-muted">
              No AI provider calls captured yet. Only request/response pairs appear here.
            </p>
          )
        ) : serverError ? (
          <p className="px-3 py-6 text-center text-xs text-danger">{serverError}</p>
        ) : filteredServer.length > 0 ? (
          filteredServer.map((entry) => <ServerRow key={entry.id} entry={entry} />)
        ) : (
          <p className="px-3 py-6 text-center text-xs text-muted">
            No server log entries yet. Generation, AI provider calls, and errors appear here.
          </p>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-line px-3 py-1.5 text-[10px] text-muted">
        <span className="min-w-0 truncate" title={serverFile ?? undefined}>
          Log file: {serverFile ?? "—"}
        </span>
        <span className="shrink-0">
          {filteredClient.length} app · {filteredAi.length} AI · {filteredServer.length} server
        </span>
      </div>
    </div>
  );
}
