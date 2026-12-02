import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { resources } from "@/lib/db/schema";
import { HttpError, jsonError, readJson } from "@/lib/api";

export async function GET(request: Request) {
  try {
    const url = new URL(request.url);
    const topicId = url.searchParams.get("topicId");
    const db = getDb();
    const rows = topicId
      ? db.select().from(resources).where(eq(resources.topic_id, topicId)).all()
      : db.select().from(resources).all();
    return Response.json({ resources: rows });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await readJson<{
      id?: unknown;
      saved?: unknown;
      rating?: unknown;
    }>(request);
    if (typeof body.id !== "string") throw new HttpError("Resource id is required.", 400);
    const db = getDb();
    const row = db.select().from(resources).where(eq(resources.id, body.id)).get();
    if (!row) throw new HttpError("Resource not found.", 404);
    const updates: Partial<typeof resources.$inferInsert> = {};
    if (typeof body.saved === "boolean") updates.saved = body.saved;
    if (body.rating === null) updates.rating = null;
    if (typeof body.rating === "number" && body.rating >= 1 && body.rating <= 5) {
      updates.rating = Math.round(body.rating);
    }
    db.update(resources).set(updates).where(eq(resources.id, row.id)).run();
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
