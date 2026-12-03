// Shared debug types. This file must stay free of Node-only imports so both
// the browser inspector and the server logger can use it.

export type DebugLevel = "debug" | "info" | "warn" | "error";

export type DebugError = {
  name: string;
  message: string;
  stack?: string;
  status?: number;
  code?: string;
};

export type DebugEntry = {
  id: string;
  ts: number;
  iso: string;
  level: DebugLevel;
  scope: string;
  event: string;
  message?: string;
  durationMs?: number;
  data?: unknown;
  request?: unknown;
  response?: unknown;
  responseText?: string;
  error?: DebugError;
};

export type DebugLogInput = {
  level?: DebugLevel;
  scope: string;
  event: string;
  message?: string;
  durationMs?: number;
  data?: unknown;
  request?: unknown;
  response?: unknown;
  responseText?: string;
  error?: unknown;
};

export type ClientDebugKind = "api" | "sse" | "client";

export type ClientDebugEntry = {
  id: string;
  ts: number;
  iso: string;
  kind: ClientDebugKind;
  label: string;
  method?: string;
  url?: string;
  status?: number;
  ok?: boolean;
  durationMs?: number;
  request?: unknown;
  response?: unknown;
  responseText?: string;
  error?: string;
};

export type ClientDebugInput = Omit<ClientDebugEntry, "id" | "ts" | "iso">;
