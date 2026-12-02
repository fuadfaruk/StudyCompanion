import { eq } from "drizzle-orm";
import { encryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { providers } from "@/lib/db/schema";
import { HttpError, jsonError, readJson, requireString } from "@/lib/api";

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const body = await readJson<{
      label?: unknown;
      baseUrl?: unknown;
      model?: unknown;
      apiKey?: unknown;
    }>(request);
    const db = getDb();
    const existing = db.select().from(providers).where(eq(providers.id, id)).get();
    if (!existing) throw new HttpError("Provider not found.", 404);
    const updates: Partial<typeof providers.$inferInsert> = {};
    if (body.label !== undefined) updates.label = requireString(body.label, "Label", 80);
    if (body.baseUrl !== undefined) {
      const baseUrl = requireString(body.baseUrl, "Base URL", 500);
      try {
        new URL(baseUrl);
      } catch {
        throw new HttpError("Base URL must be a valid URL.", 400);
      }
      updates.base_url = baseUrl.replace(/\/+$/, "");
    }
    if (body.model !== undefined) updates.model = requireString(body.model, "Model", 160);
    if (typeof body.apiKey === "string" && body.apiKey.trim().length > 0) {
      const encrypted = encryptSecret(body.apiKey.trim());
      updates.api_key_ciphertext = encrypted.ciphertext;
      updates.key_iv = encrypted.iv;
      updates.key_tag = encrypted.tag;
    }
    if (Object.keys(updates).length === 0) throw new HttpError("Nothing to update.", 400);
    db.update(providers).set(updates).where(eq(providers.id, id)).run();
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const db = getDb();
    db.delete(providers).where(eq(providers.id, id)).run();
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
