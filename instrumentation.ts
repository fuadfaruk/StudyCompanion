import type { Instrumentation } from "next";

/**
 * Global Next.js server error hook. Route handlers and page renders that throw
 * before reaching a try/catch still land in the debug JSONL file.
 */
export const onRequestError: Instrumentation.onRequestError = async (error, request, context) => {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { debugLog } = await import("./lib/debug/server");
    debugLog({
      level: "error",
      scope: "next",
      event: "request.error",
      message: `${context.routeType} ${request.method} ${request.path}`,
      error,
      data: {
        request: {
          path: request.path,
          method: request.method,
          headers: request.headers,
        },
        context,
      },
    });
  } catch {
    // Never let instrumentation throw.
  }
};

export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { debugLog } = await import("./lib/debug/server");
    debugLog({
      scope: "next",
      event: "server.start",
      message: "Next.js server started",
      data: {
        nodeEnv: process.env.NODE_ENV ?? null,
      },
    });
  } catch {
    // Never let instrumentation throw.
  }
}
