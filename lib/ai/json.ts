import type { z } from "zod";

export type JsonParseResult<T> =
  | { ok: true; value: T; strategy: "direct" | "fenced" | "balanced" | "trailing-commas" }
  | { ok: false; error: string };

function stripFence(text: string): string {
  const fence = /```(?:json|JSON)?\s*([\s\S]*?)```/.exec(text);
  return fence ? fence[1].trim() : text.trim();
}

function removeTrailingCommas(text: string): string {
  let output = "";
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (inString) {
      output += char;
      if (escaped) {
        escaped = false;
      } else if (char === "\\") {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      output += char;
      continue;
    }
    if (char === ",") {
      let next = i + 1;
      while (next < text.length && /\s/.test(text[next])) next += 1;
      if (text[next] === "}" || text[next] === "]") {
        continue;
      }
    }
    output += char;
  }
  return output;
}

function balancedCandidates(text: string): string[] {
  const candidates: string[] = [];
  for (let start = 0; start < text.length; start += 1) {
    const first = text[start];
    if (first !== "{" && first !== "[") continue;
    const stack: string[] = [];
    let inString = false;
    let escaped = false;
    for (let i = start; i < text.length; i += 1) {
      const char = text[i];
      if (inString) {
        if (escaped) {
          escaped = false;
        } else if (char === "\\") {
          escaped = true;
        } else if (char === '"') {
          inString = false;
        }
        continue;
      }
      if (char === '"') {
        inString = true;
        continue;
      }
      if (char === "{" || char === "[") {
        stack.push(char);
        continue;
      }
      if (char === "}" || char === "]") {
        const open = stack.pop();
        if ((char === "}" && open !== "{") || (char === "]" && open !== "[")) {
          stack.length = 0;
          break;
        }
        if (stack.length === 0) {
          candidates.push(text.slice(start, i + 1));
          start = i;
          break;
        }
      }
    }
  }
  return candidates;
}

export function extractJsonCandidates(raw: string): string[] {
  const text = raw.replace(/^\uFEFF/, "").trim();
  const fenced = stripFence(text);
  const values = new Set<string>();
  values.add(text);
  if (fenced !== text) values.add(fenced);
  for (const candidate of balancedCandidates(fenced)) values.add(candidate);
  return [...values];
}

export function parseJsonLoose<T = unknown>(raw: string): JsonParseResult<T> {
  const candidates = extractJsonCandidates(raw);
  for (const candidate of candidates) {
    try {
      return { ok: true, value: JSON.parse(candidate) as T, strategy: "direct" };
    } catch {
      try {
        return { ok: true, value: JSON.parse(removeTrailingCommas(candidate)) as T, strategy: "trailing-commas" };
      } catch {
        continue;
      }
    }
  }
  return { ok: false, error: "No valid JSON object or array found in response." };
}

export function parseWithSchema<T>(
  raw: string,
  schema: z.ZodType<T>,
): JsonParseResult<T> {
  const parsed = parseJsonLoose(raw);
  if (!parsed.ok) return parsed;
  const result = schema.safeParse(parsed.value);
  if (!result.success) {
    return {
      ok: false,
      error: result.error.issues
        .slice(0, 8)
        .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
        .join("; "),
    };
  }
  return { ok: true, value: result.data, strategy: parsed.strategy };
}

export function zodErrorMessage(error: z.ZodError): string {
  return error.issues
    .slice(0, 10)
    .map((issue) => `${issue.path.join(".") || "root"}: ${issue.message}`)
    .join("; ");
}
