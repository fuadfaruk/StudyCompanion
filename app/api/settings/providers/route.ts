import { eq } from "drizzle-orm";
import { randomId, encryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { providers, taskSlots, type AiTask } from "@/lib/db/schema";
import { HttpError, jsonError, readJson, requireString } from "@/lib/api";

const TASKS: AiTask[] = ["planner", "generator", "verifier", "grader", "coach", "resource"];

export async function GET() {
  try {
    const db = getDb();
    const rows = db.select().from(providers).all();
    const slots = db.select().from(taskSlots).all();
    return Response.json({
      providers: rows.map((row) => ({
        id: row.id,
        label: row.label,
        kind: row.kind,
        baseUrl: row.base_url,
        model: row.model,
        createdAt: row.created_at,
        hasKey: Boolean(row.api_key_ciphertext),
      })),
      slots,
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(request: Request) {
  try {
    const body = await readJson<{
      label?: unknown;
      kind?: unknown;
      baseUrl?: unknown;
      model?: unknown;
      apiKey?: unknown;
      useForAll?: unknown;
    }>(request);
    const label = requireString(body.label, "Label", 80);
    const kind = requireString(body.kind, "Kind", 20);
    if (kind !== "openai" && kind !== "anthropic") {
      throw new HttpError("Kind must be openai or anthropic.", 400);
    }
    const baseUrl = requireString(body.baseUrl, "Base URL", 500);
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        throw new Error("bad protocol");
      }
    } catch {
      throw new HttpError("Base URL must be a valid http(s) URL.", 400);
    }
    const model = requireString(body.model, "Model", 160);
    const apiKey = requireString(body.apiKey, "API key", 500);
    const encrypted = encryptSecret(apiKey);
    const now = Date.now();
    const id = randomId("prv_");
    const db = getDb();
    const existing = db.select().from(providers).all();
    const assignedSlots = db.select().from(taskSlots).all();
    const anyAssigned = assignedSlots.some((slot) => slot.provider_id);
    db.transaction((tx) => {
      tx.insert(providers)
        .values({
          id,
          label,
          kind,
          base_url: baseUrl.replace(/\/+$/, ""),
          model,
          api_key_ciphertext: encrypted.ciphertext,
          key_iv: encrypted.iv,
          key_tag: encrypted.tag,
          created_at: now,
        })
        .run();
      if (body.useForAll === true || existing.length === 0 || !anyAssigned) {
        for (const task of TASKS) {
          tx.update(taskSlots)
            .set({ provider_id: id, model_override: null })
            .where(eqTask(task))
            .run();
        }
      }
    });
    return Response.json({
      provider: { id, label, kind, baseUrl, model, createdAt: now, hasKey: true },
    });
  } catch (error) {
    return jsonError(error);
  }
}

function eqTask(task: AiTask) {
  return eq(taskSlots.task, task);
}
