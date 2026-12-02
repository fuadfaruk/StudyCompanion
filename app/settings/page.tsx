import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import { providers, settings, taskSlots } from "@/lib/db/schema";
import { spentCentsLast30Days } from "@/lib/ai/cost";
import { SettingsClient } from "./settings-client";

export const dynamic = "force-dynamic";

export const metadata = { title: "Settings" };

export default function SettingsPage() {
  const db = getDb();
  const providerRows = db.select().from(providers).all();
  const slotRows = db.select().from(taskSlots).all();
  const settingsRow = db.select().from(settings).where(eq(settings.id, 1)).get()!;
  return (
    <SettingsClient
      initial={{
        providers: providerRows.map((row) => ({
          id: row.id,
          label: row.label,
          kind: row.kind,
          baseUrl: row.base_url,
          model: row.model,
        })),
        slots: slotRows.map((slot) => ({
          task: slot.task,
          providerId: slot.provider_id,
          modelOverride: slot.model_override,
          temperature: slot.temperature,
          maxTokens: slot.max_tokens,
        })),
        settings: {
          theme: settingsRow.theme,
          sound: settingsRow.sound,
          reducedMotion: settingsRow.reduced_motion,
          budgetCents: settingsRow.budget_cents,
          budgetOverride: settingsRow.budget_override,
          searchProvider: settingsRow.search_provider,
          hasSearchKey: Boolean(settingsRow.search_api_key_ciphertext),
        },
        spentCents: spentCentsLast30Days(),
      }}
    />
  );
}
