import {
  clearDebugLogs,
  debugEnabled,
  debugLogPath,
  readDebugLogs,
} from "@/lib/debug/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!debugEnabled()) {
    return Response.json({ error: "Debug logging is disabled." }, { status: 404 });
  }
  const url = new URL(request.url);
  const limitParam = Number(url.searchParams.get("limit") ?? "300");
  const limit = Number.isFinite(limitParam) ? limitParam : 300;
  return Response.json({
    enabled: true,
    file: debugLogPath(),
    entries: readDebugLogs(limit),
  });
}

export async function DELETE() {
  if (!debugEnabled()) {
    return Response.json({ error: "Debug logging is disabled." }, { status: 404 });
  }
  clearDebugLogs();
  return Response.json({ ok: true });
}
