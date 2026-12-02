import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { topics } from "@/lib/db/schema";
import {
  activateTopic,
  archiveTopic,
  deleteTopic,
  getTopicBundle,
} from "@/lib/services/topics";
import { HttpError, jsonError, readJson } from "@/lib/api";

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const bundle = getTopicBundle(id);
    if (!bundle) throw new HttpError("Topic not found.", 404);
    return Response.json(bundle);
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = await readJson<Record<string, unknown>>(request);
    if (body.action === "activate") {
      activateTopic(id);
      return Response.json({ ok: true });
    }
    if (body.action === "archive") {
      archiveTopic(id);
      return Response.json({ ok: true });
    }
    const db = getDb();
    const topic = db.select().from(topics).where(eq(topics.id, id)).get();
    if (!topic) throw new HttpError("Topic not found.", 404);
    const updates: Partial<typeof topics.$inferInsert> = { updated_at: Date.now() };
    if (typeof body.focusPrompt === "string") updates.focus_prompt = body.focusPrompt.slice(0, 2000);
    if (typeof body.notes === "string") updates.notes_md = body.notes.slice(0, 20000);
    if (typeof body.goalType === "string") updates.goal_type = body.goalType.slice(0, 100);
    if (typeof body.dailyMinutes === "number") {
      updates.daily_minutes = Math.max(5, Math.min(600, Math.round(body.dailyMinutes)));
    }
    if (typeof body.targetDate === "string") updates.target_date = body.targetDate.slice(0, 40);
    if (typeof body.title === "string" && body.title.trim().length >= 2) {
      updates.title = body.title.trim().slice(0, 160);
    }
    db.update(topics).set(updates).where(eq(topics.id, id)).run();
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    deleteTopic(id);
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
