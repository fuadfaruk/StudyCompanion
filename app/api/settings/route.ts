import { eq } from "drizzle-orm";
import { randomId, encryptSecret } from "@/lib/crypto";
import { getDb } from "@/lib/db/client";
import { settings, events } from "@/lib/db/schema";
import { spentCentsLast30Days } from "@/lib/ai/cost";
import { HttpError, jsonError, readJson } from "@/lib/api";

export async function GET() {
  try {
    const db = getDb();
    const row = db.select().from(settings).where(eq(settings.id, 1)).get();
    if (!row) throw new HttpError("Settings are not initialized.", 500);
    return Response.json({
      settings: {
        theme: row.theme,
        sound: row.sound,
        reducedMotion: row.reduced_motion,
        budgetCents: row.budget_cents,
        budgetOverride: row.budget_override,
        searchProvider: row.search_provider,
        hasSearchKey: Boolean(row.search_api_key_ciphertext),
        activeTopicId: row.active_topic_id,
      },
      spentCents: spentCentsLast30Days(),
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: Request) {
  try {
    const body = await readJson<Record<string, unknown>>(request);
    const db = getDb();
    const existing = db.select().from(settings).where(eq(settings.id, 1)).get();
    if (!existing) throw new HttpError("Settings are not initialized.", 500);
    const updates: Partial<typeof settings.$inferInsert> = { updated_at: Date.now() };
    if (body.theme !== undefined) {
      if (body.theme !== "dark" && body.theme !== "light") {
        throw new HttpError("Theme must be dark or light.", 400);
      }
      updates.theme = body.theme;
    }
    if (typeof body.sound === "boolean") updates.sound = body.sound;
    if (typeof body.reducedMotion === "boolean") updates.reduced_motion = body.reducedMotion;
    if (body.budgetCents !== undefined) {
      const value = Number(body.budgetCents);
      if (!Number.isFinite(value) || value < 0 || value > 1_000_000) {
        throw new HttpError("Budget must be between 0 and 1,000,000 cents.", 400);
      }
      updates.budget_cents = Math.round(value);
    }
    if (typeof body.budgetOverride === "boolean") updates.budget_override = body.budgetOverride;
    if (body.searchProvider !== undefined) {
      if (!["none", "tavily", "brave"].includes(String(body.searchProvider))) {
        throw new HttpError("Search provider must be none, tavily, or brave.", 400);
      }
      updates.search_provider = String(body.searchProvider);
    }
    if (typeof body.searchApiKey === "string" && body.searchApiKey.trim().length > 0) {
      const encrypted = encryptSecret(body.searchApiKey.trim());
      updates.search_api_key_ciphertext = encrypted.ciphertext;
      updates.search_key_iv = encrypted.iv;
      updates.search_key_tag = encrypted.tag;
    }
    if (body.clearSearchKey === true) {
      updates.search_api_key_ciphertext = null;
      updates.search_key_iv = null;
      updates.search_key_tag = null;
    }
    db.update(settings).set(updates).where(eq(settings.id, 1)).run();
    if (body.budgetCents !== undefined) {
      db.insert(events)
        .values({
          id: randomId("evt_"),
          type: "settings_changed",
          payload_json: { budget_cents: updates.budget_cents },
          created_at: Date.now(),
        })
        .run();
    }
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
