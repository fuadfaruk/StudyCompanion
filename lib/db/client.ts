import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import * as schema from "./schema";

const DDL = `
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY,
  theme TEXT NOT NULL DEFAULT 'dark',
  sound INTEGER NOT NULL DEFAULT 1,
  reduced_motion INTEGER NOT NULL DEFAULT 0,
  budget_cents INTEGER NOT NULL DEFAULT 2000,
  budget_override INTEGER NOT NULL DEFAULT 0,
  search_provider TEXT NOT NULL DEFAULT 'none',
  search_api_key_ciphertext TEXT,
  search_key_iv TEXT,
  search_key_tag TEXT,
  active_topic_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS providers (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  kind TEXT NOT NULL,
  base_url TEXT NOT NULL,
  model TEXT NOT NULL,
  api_key_ciphertext TEXT NOT NULL,
  key_iv TEXT NOT NULL,
  key_tag TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS task_slots (
  task TEXT PRIMARY KEY,
  provider_id TEXT REFERENCES providers(id) ON DELETE SET NULL,
  model_override TEXT,
  temperature REAL NOT NULL DEFAULT 0.7,
  max_tokens INTEGER NOT NULL DEFAULT 4096
);
CREATE TABLE IF NOT EXISTS topics (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  scope_summary TEXT NOT NULL DEFAULT '',
  focus_prompt TEXT,
  notes_md TEXT,
  goal_type TEXT,
  daily_minutes INTEGER,
  target_date TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  graph_confirmed INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS topics_status_idx ON topics(status);
CREATE TABLE IF NOT EXISTS concepts (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  difficulty_band INTEGER NOT NULL DEFAULT 3,
  origin TEXT NOT NULL DEFAULT 'initial',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS concepts_topic_idx ON concepts(topic_id);
CREATE TABLE IF NOT EXISTS concept_edges (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  from_concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  to_concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'prerequisite'
);
CREATE INDEX IF NOT EXISTS edges_topic_idx ON concept_edges(topic_id);
CREATE TABLE IF NOT EXISTS concept_state (
  concept_id TEXT PRIMARY KEY REFERENCES concepts(id) ON DELETE CASCADE,
  ability REAL NOT NULL DEFAULT 1000,
  mastery REAL NOT NULL DEFAULT 0,
  attempts INTEGER NOT NULL DEFAULT 0,
  correct INTEGER NOT NULL DEFAULT 0,
  avg_time_ratio REAL NOT NULL DEFAULT 1,
  confidence_brier REAL NOT NULL DEFAULT 0,
  leitner_box INTEGER NOT NULL DEFAULT 1,
  review_due_at INTEGER,
  last_practiced_at INTEGER,
  misconception_tags_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'unseen'
);
CREATE TABLE IF NOT EXISTS items (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  difficulty INTEGER NOT NULL,
  est_seconds INTEGER NOT NULL,
  stem TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  answer_key_json TEXT NOT NULL DEFAULT '{}',
  rationale TEXT NOT NULL DEFAULT '',
  explanation TEXT NOT NULL DEFAULT '',
  rubric_json TEXT NOT NULL DEFAULT '[]',
  language TEXT,
  fingerprint TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  seen_count INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS items_topic_idx ON items(topic_id);
CREATE INDEX IF NOT EXISTS items_concept_idx ON items(concept_id);
CREATE UNIQUE INDEX IF NOT EXISTS items_fingerprint_idx ON items(topic_id, fingerprint);
CREATE TABLE IF NOT EXISTS item_verifications (
  id TEXT PRIMARY KEY,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  verdict TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  verifier_slot TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS runs (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  kind TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'generating',
  batch_meta_json TEXT NOT NULL DEFAULT '{}',
  config_json TEXT NOT NULL DEFAULT '{"slots":[]}',
  coach_json TEXT,
  score REAL,
  max_score REAL,
  xp_awarded INTEGER NOT NULL DEFAULT 0,
  mini_game_points INTEGER NOT NULL DEFAULT 0,
  started_at INTEGER,
  submitted_at INTEGER,
  completed_at INTEGER,
  created_at INTEGER NOT NULL,
  error TEXT
);
CREATE INDEX IF NOT EXISTS runs_topic_idx ON runs(topic_id);
CREATE INDEX IF NOT EXISTS runs_status_idx ON runs(status);
CREATE TABLE IF NOT EXISTS run_items (
  id TEXT PRIMARY KEY,
  run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  item_id TEXT NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  position INTEGER NOT NULL,
  answer_json TEXT,
  confidence TEXT,
  hint_used INTEGER NOT NULL DEFAULT 0,
  given_up INTEGER NOT NULL DEFAULT 0,
  elapsed_ms INTEGER NOT NULL DEFAULT 0,
  grade INTEGER,
  grade_detail_json TEXT,
  feedback_text TEXT,
  autosaved_at INTEGER
);
CREATE INDEX IF NOT EXISTS run_items_run_idx ON run_items(run_id);
CREATE TABLE IF NOT EXISTS resources (
  id TEXT PRIMARY KEY,
  topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
  concept_id TEXT NOT NULL REFERENCES concepts(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  domain TEXT NOT NULL DEFAULT '',
  snippet TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'curated',
  saved INTEGER NOT NULL DEFAULT 0,
  rating INTEGER,
  fetched_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS resources_concept_idx ON resources(concept_id);
CREATE TABLE IF NOT EXISTS profile (
  id INTEGER PRIMARY KEY,
  xp INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 1,
  streak_current INTEGER NOT NULL DEFAULT 0,
  streak_best INTEGER NOT NULL DEFAULT 0,
  freezes INTEGER NOT NULL DEFAULT 0,
  last_run_date TEXT,
  total_minutes INTEGER NOT NULL DEFAULT 0,
  badges_json TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  payload_json TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS events_type_idx ON events(type);
`;

function dataDir(): string {
  return process.env.STUDYCOMPANION_DATA_DIR
    ? path.resolve(process.env.STUDYCOMPANION_DATA_DIR)
    : path.join(process.cwd(), "data");
}

function seed(sqlite: Database.Database) {
  const now = Date.now();
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO settings (id, theme, sound, reduced_motion, budget_cents, budget_override, search_provider, created_at, updated_at)
       VALUES (1, 'dark', 1, 0, 2000, 0, 'none', ?, ?)`,
    )
    .run(now, now);
  sqlite
    .prepare(
      `INSERT OR IGNORE INTO profile (id, xp, level, streak_current, streak_best, freezes, total_minutes, badges_json)
       VALUES (1, 0, 1, 0, 0, 0, 0, '[]')`,
    )
    .run();
  const slots: Array<[string, number, number]> = [
    ["planner", 0.4, 3000],
    ["generator", 0.7, 4096],
    ["verifier", 0.1, 2048],
    ["grader", 0, 2048],
    ["coach", 0.5, 1024],
    ["resource", 0.5, 2048],
  ];
  const insertSlot = sqlite.prepare(
    `INSERT OR IGNORE INTO task_slots (task, provider_id, model_override, temperature, max_tokens)
     VALUES (?, NULL, NULL, ?, ?)`,
  );
  for (const [task, temperature, maxTokens] of slots) {
    insertSlot.run(task, temperature, maxTokens);
  }
}

type GlobalDb = {
  sqlite?: Database.Database;
  path?: string;
};

const globalForDb = globalThis as typeof globalThis & { __studyCompanionDb?: GlobalDb };

export function getSqlite(): Database.Database {
  const existing = globalForDb.__studyCompanionDb;
  if (existing?.sqlite && existing.sqlite.open) return existing.sqlite;

  const dir = dataDir();
  fs.mkdirSync(dir, { recursive: true });
  const dbPath = path.join(dir, "studycompanion.db");
  const sqlite = new Database(dbPath);
  sqlite.pragma("journal_mode = WAL");
  sqlite.pragma("foreign_keys = ON");
  sqlite.exec(DDL);
  seed(sqlite);
  globalForDb.__studyCompanionDb = { sqlite, path: dbPath };
  return sqlite;
}

export function createDb(sqlite: Database.Database) {
  return drizzle(sqlite, { schema });
}

export type AppDb = ReturnType<typeof createDb>;

export function getDb(): AppDb {
  return createDb(getSqlite());
}

export function getDatabasePath(): string {
  return (
    globalForDb.__studyCompanionDb?.path ??
    path.join(dataDir(), "studycompanion.db")
  );
}
