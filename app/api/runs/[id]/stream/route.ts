import { prepareRun, type GenerationProgress } from "@/lib/runs/generate";
import { debugLog } from "@/lib/debug/server";

export const maxDuration = 300;
export const dynamic = "force-dynamic";

const encoder = new TextEncoder();

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };
      const onProgress = (event: GenerationProgress) => {
        debugLog({
          scope: "stream",
          event: "progress",
          message: event.message,
          data: { runId: id, ...event },
        });
        send("progress", event);
      };
      try {
        debugLog({
          scope: "stream",
          event: "open",
          message: `Generation stream opened for ${id}`,
          data: { runId: id },
        });
        send("progress", { stage: "plan", message: "Preparing your run…", percent: 2 });
        await prepareRun(id, onProgress);
        debugLog({
          scope: "stream",
          event: "done",
          message: `Generation stream finished for ${id}`,
          data: { runId: id },
        });
        send("done", { ok: true });
      } catch (error) {
        debugLog({
          level: "error",
          scope: "stream",
          event: "error",
          message: `Generation stream failed for ${id}`,
          error,
          data: { runId: id },
        });
        send("error", {
          message: error instanceof Error ? error.message : "Preparation failed.",
        });
      } finally {
        if (!closed) {
          try {
            controller.close();
          } catch {
            closed = true;
          }
        }
      }
    },
    cancel() {
      closed = true;
      debugLog({
        scope: "stream",
        event: "cancel",
        message: `Generation stream cancelled for ${id}`,
        data: { runId: id },
      });
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
