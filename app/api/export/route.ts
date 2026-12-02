import { getDb, getSqlite } from "@/lib/db/client";
import {
  conceptEdges,
  conceptState,
  concepts,
  events,
  itemVerifications,
  items,
  profile,
  providers,
  resources,
  runItems,
  runs,
  settings,
  taskSlots,
  topics,
} from "@/lib/db/schema";
import { HttpError, jsonError, readJson } from "@/lib/api";
import { randomId } from "@/lib/crypto";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = getDb();
    const payload = {
      app: "StudyCompanion",
      version: 1,
      exported_at: new Date().toISOString(),
      settings: db.select().from(settings).all(),
      providers: db.select().from(providers).all(),
      task_slots: db.select().from(taskSlots).all(),
      topics: db.select().from(topics).all(),
      concepts: db.select().from(concepts).all(),
      concept_edges: db.select().from(conceptEdges).all(),
      concept_state: db.select().from(conceptState).all(),
      items: db.select().from(items).all(),
      item_verifications: db.select().from(itemVerifications).all(),
      runs: db.select().from(runs).all(),
      run_items: db.select().from(runItems).all(),
      resources: db.select().from(resources).all(),
      profile: db.select().from(profile).all(),
      events: db.select().from(events).all(),
    };
    return new Response(JSON.stringify(payload, null, 2), {
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="studycompanion-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}

type ImportData = Record<string, unknown>;

const TABLE_MAP = [
  ["settings", settings],
  ["providers", providers],
  ["task_slots", taskSlots],
  ["topics", topics],
  ["concepts", concepts],
  ["concept_edges", conceptEdges],
  ["concept_state", conceptState],
  ["items", items],
  ["item_verifications", itemVerifications],
  ["runs", runs],
  ["run_items", runItems],
  ["resources", resources],
  ["profile", profile],
  ["events", events],
] as const;

export async function POST(request: Request) {
  try {
    const body = await readJson<{ confirm?: string; data?: ImportData }>(request);
    if (body.confirm !== "IMPORT") throw new HttpError('Type "IMPORT" to confirm.', 400);
    const data = body.data;
    if (!data || data.app !== "StudyCompanion" || data.version !== 1) {
      throw new HttpError("This is not a StudyCompanion export.", 400);
    }
    const sqlite = getSqlite();
    const db = getDb();
    sqlite.transaction(() => {
      const reverse = [...TABLE_MAP].reverse();
      for (const [name] of reverse) {
        sqlite.prepare(`DELETE FROM ${name}`).run();
      }
      for (const [name, table] of TABLE_MAP) {
        const rows = data[name];
        if (!Array.isArray(rows) || rows.length === 0) continue;
        db.insert(table as never)
          .values(rows as never)
          .run();
      }
    })();
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: Request) {
  try {
    const body = await readJson<{ confirm?: string }>(request);
    if (body.confirm !== "DELETE") throw new HttpError('Type "DELETE" to confirm.', 400);
    const sqlite = getSqlite();
    const db = getDb();
    sqlite.transaction(() => {
      for (const name of [
        "run_items",
        "item_verifications",
        "runs",
        "items",
        "resources",
        "concept_state",
        "concept_edges",
        "concepts",
        "topics",
        "events",
      ]) {
        sqlite.prepare(`DELETE FROM ${name}`).run();
      }
      sqlite
        .prepare(
          `INSERT INTO events (id, type, payload_json, created_at) VALUES (?, 'data_reset', '{}', ?)`,
        )
        .run(randomId("evt_"), Date.now());
      db.update(settings).set({ active_topic_id: null, updated_at: Date.now() }).run();
      db.update(profile)
        .set({
          xp: 0,
          level: 1,
          streak_current: 0,
          streak_best: 0,
          freezes: 0,
          last_run_date: null,
          total_minutes: 0,
          badges_json: [],
        })
        .run();
    })();
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
