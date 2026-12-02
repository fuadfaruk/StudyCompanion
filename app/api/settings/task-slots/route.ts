import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { providers, taskSlots, type AiTask } from "@/lib/db/schema";
import { HttpError, jsonError, readJson } from "@/lib/api";

const TASKS: AiTask[] = ["planner", "generator", "verifier", "grader", "coach", "resource"];

export async function GET() {
  try {
    const db = getDb();
    return Response.json({ slots: db.select().from(taskSlots).all() });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await readJson<{
      providerId?: string | null;
      modelOverride?: string | null;
      useForAll?: boolean;
      slots?: Array<{
        task: AiTask;
        providerId?: string | null;
        modelOverride?: string | null;
        temperature?: number;
        maxTokens?: number;
      }>;
    }>(request);
    const db = getDb();
    if (body.useForAll && body.providerId) {
      const provider = db.select().from(providers).where(eq(providers.id, body.providerId)).get();
      if (!provider) throw new HttpError("Provider not found.", 404);
      for (const task of TASKS) {
        db.update(taskSlots)
          .set({ provider_id: provider.id, model_override: body.modelOverride ?? null })
          .where(eq(taskSlots.task, task))
          .run();
      }
      return Response.json({ slots: db.select().from(taskSlots).all() });
    }
    if (!Array.isArray(body.slots)) throw new HttpError("slots array is required.", 400);
    for (const slot of body.slots) {
      if (!TASKS.includes(slot.task)) throw new HttpError(`Unknown task ${String(slot.task)}.`, 400);
      if (slot.providerId) {
        const provider = db.select().from(providers).where(eq(providers.id, slot.providerId)).get();
        if (!provider) throw new HttpError("Provider not found.", 404);
      }
      const temperature =
        slot.temperature === undefined ? undefined : Math.max(0, Math.min(2, Number(slot.temperature)));
      const maxTokens = slot.maxTokens === undefined ? undefined : Math.max(64, Math.min(32000, Math.round(Number(slot.maxTokens))));
      db.insert(taskSlots)
        .values({
          task: slot.task,
          provider_id: slot.providerId ?? null,
          model_override: slot.modelOverride ?? null,
          temperature: temperature ?? 0.7,
          max_tokens: maxTokens ?? 4096,
        })
        .onConflictDoUpdate({
          target: taskSlots.task,
          set: {
            provider_id: slot.providerId ?? null,
            model_override: slot.modelOverride ?? null,
            ...(temperature !== undefined ? { temperature } : {}),
            ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
          },
        })
        .run();
    }
    return Response.json({ slots: db.select().from(taskSlots).all() });
  } catch (error) {
    return jsonError(error);
  }
}
