import { recordClientDebug } from "@/lib/debug/client";

function parseRequestBody(body: BodyInit | null | undefined): unknown {
  if (typeof body === "string") {
    try {
      return JSON.parse(body);
    } catch {
      return body;
    }
  }
  return body ?? null;
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  const method = (init?.method ?? "GET").toUpperCase();
  const requestBody = parseRequestBody(init?.body);
  const requestId = `${method} ${url}`;

  let response: Response;
  try {
    response = await fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
    });
  } catch (error) {
    recordClientDebug({
      kind: "api",
      label: requestId,
      method,
      url,
      ok: false,
      durationMs: (typeof performance !== "undefined" ? performance.now() : Date.now()) - started,
      request: requestBody,
      error: error instanceof Error ? error.message : "Network request failed.",
    });
    throw error;
  }

  const rawText = await response.text().catch(() => "");
  let payload: unknown = null;
  try {
    payload = rawText ? JSON.parse(rawText) : null;
  } catch {
    payload = null;
  }
  const durationMs =
    (typeof performance !== "undefined" ? performance.now() : Date.now()) - started;

  recordClientDebug({
    kind: "api",
    label: requestId,
    method,
    url,
    status: response.status,
    ok: response.ok,
    durationMs,
    request: requestBody,
    response: payload ?? rawText,
    responseText: rawText,
    error: response.ok
      ? undefined
      : payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed (${response.status})`,
  });

  if (!response.ok) {
    const message =
      payload && typeof payload === "object" && "error" in payload
        ? String((payload as { error: unknown }).error)
        : `Request failed (${response.status})`;
    throw new Error(message);
  }
  return payload as T;
}

export function timeLabel(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const rest = Math.max(0, Math.floor(seconds % 60));
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}
