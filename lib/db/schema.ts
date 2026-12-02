import {
  index,
  integer,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";

export type ProviderKind = "openai" | "anthropic";
export type AiTask = "planner" | "generator" | "verifier" | "grader" | "coach" | "resource";
export type QuestionKind =
  | "mcq"
  | "multi"
  | "numeric"
  | "short"
  | "ordering"
  | "conceptual"
  | "coding";
export type RunKind =
  | "calibration_1"
  | "calibration_2"
  | "practice"
  | "repair"
  | "boss";
export type RunStatus =
  | "generating"
  | "ready"
  | "active"
  | "submitted"
  | "grading"
  | "complete"
  | "abandoned"
  | "failed";
export type Confidence = "guessing" | "unsure" | "confident";

export type ConceptRef = { id: string; name: string };
export type CompositionSlot = {
  concept_id: string;
  concept_name: string;
  difficulty: number;
  kind?: QuestionKind;
  reason: string;
  bank_item_id?: string;
};
export type RunConfig = {
  slots: CompositionSlot[];
  allowed_languages?: string[];
  repair_concept_ids?: string[];
  source_run_id?: string;
  boss?: boolean;
  note?: string;
};
export type JsonRecord = Record<string, unknown>;

export const settings = sqliteTable("settings", {
  id: integer("id").primaryKey(),
  theme: text("theme").notNull().default("dark"),
  sound: integer("sound", { mode: "boolean" }).notNull().default(true),
  reduced_motion: integer("reduced_motion", { mode: "boolean" }).notNull().default(false),
  budget_cents: integer("budget_cents").notNull().default(2000),
  budget_override: integer("budget_override", { mode: "boolean" }).notNull().default(false),
  search_provider: text("search_provider").notNull().default("none"),
  search_api_key_ciphertext: text("search_api_key_ciphertext"),
  search_key_iv: text("search_key_iv"),
  search_key_tag: text("search_key_tag"),
  active_topic_id: text("active_topic_id"),
  created_at: integer("created_at").notNull(),
  updated_at: integer("updated_at").notNull(),
});

export const providers = sqliteTable("providers", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  kind: text("kind").$type<ProviderKind>().notNull(),
  base_url: text("base_url").notNull(),
  model: text("model").notNull(),
  api_key_ciphertext: text("api_key_ciphertext").notNull(),
  key_iv: text("key_iv").notNull(),
  key_tag: text("key_tag").notNull(),
  created_at: integer("created_at").notNull(),
});

export const taskSlots = sqliteTable("task_slots", {
  task: text("task").$type<AiTask>().primaryKey(),
  provider_id: text("provider_id").references(() => providers.id, { onDelete: "set null" }),
  model_override: text("model_override"),
  temperature: real("temperature").notNull().default(0.7),
  max_tokens: integer("max_tokens").notNull().default(4096),
});

export const topics = sqliteTable(
  "topics",
  {
    id: text("id").primaryKey(),
    title: text("title").notNull(),
    scope_summary: text("scope_summary").notNull().default(""),
    focus_prompt: text("focus_prompt"),
    notes_md: text("notes_md"),
    goal_type: text("goal_type"),
    daily_minutes: integer("daily_minutes"),
    target_date: text("target_date"),
    status: text("status").notNull().default("draft"),
    graph_confirmed: integer("graph_confirmed", { mode: "boolean" }).notNull().default(false),
    created_at: integer("created_at").notNull(),
    updated_at: integer("updated_at").notNull(),
  },
  (table) => [index("topics_status_idx").on(table.status)],
);

export const concepts = sqliteTable(
  "concepts",
  {
    id: text("id").primaryKey(),
    topic_id: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    description: text("description").notNull().default(""),
    difficulty_band: integer("difficulty_band").notNull().default(3),
    origin: text("origin").notNull().default("initial"),
    created_at: integer("created_at").notNull(),
  },
  (table) => [index("concepts_topic_idx").on(table.topic_id)],
);

export const conceptEdges = sqliteTable(
  "concept_edges",
  {
    id: text("id").primaryKey(),
    topic_id: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    from_concept_id: text("from_concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    to_concept_id: text("to_concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    kind: text("kind").notNull().default("prerequisite"),
  },
  (table) => [index("edges_topic_idx").on(table.topic_id)],
);

export const conceptState = sqliteTable("concept_state", {
  concept_id: text("concept_id")
    .primaryKey()
    .references(() => concepts.id, { onDelete: "cascade" }),
  ability: real("ability").notNull().default(1000),
  mastery: real("mastery").notNull().default(0),
  attempts: integer("attempts").notNull().default(0),
  correct: integer("correct").notNull().default(0),
  avg_time_ratio: real("avg_time_ratio").notNull().default(1),
  confidence_brier: real("confidence_brier").notNull().default(0),
  leitner_box: integer("leitner_box").notNull().default(1),
  review_due_at: integer("review_due_at"),
  last_practiced_at: integer("last_practiced_at"),
  misconception_tags_json: text("misconception_tags_json", { mode: "json" })
    .$type<string[]>()
    .notNull()
    .default([]),
  status: text("status").notNull().default("unseen"),
});

export const items = sqliteTable(
  "items",
  {
    id: text("id").primaryKey(),
    topic_id: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    concept_id: text("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    kind: text("kind").$type<QuestionKind>().notNull(),
    difficulty: integer("difficulty").notNull(),
    est_seconds: integer("est_seconds").notNull(),
    stem: text("stem").notNull(),
    payload_json: text("payload_json", { mode: "json" }).$type<JsonRecord>().notNull(),
    answer_key_json: text("answer_key_json", { mode: "json" }).$type<JsonRecord>().notNull(),
    rationale: text("rationale").notNull().default(""),
    explanation: text("explanation").notNull().default(""),
    rubric_json: text("rubric_json", { mode: "json" }).$type<JsonRecord[]>().notNull().default([]),
    language: text("language"),
    fingerprint: text("fingerprint").notNull(),
    verified: integer("verified", { mode: "boolean" }).notNull().default(false),
    seen_count: integer("seen_count").notNull().default(0),
    last_seen_at: integer("last_seen_at"),
    created_at: integer("created_at").notNull(),
  },
  (table) => [
    index("items_topic_idx").on(table.topic_id),
    index("items_concept_idx").on(table.concept_id),
    uniqueIndex("items_fingerprint_idx").on(table.topic_id, table.fingerprint),
  ],
);

export const itemVerifications = sqliteTable("item_verifications", {
  id: text("id").primaryKey(),
  item_id: text("item_id")
    .notNull()
    .references(() => items.id, { onDelete: "cascade" }),
  verdict: text("verdict").notNull(),
  notes: text("notes").notNull().default(""),
  verifier_slot: text("verifier_slot"),
  created_at: integer("created_at").notNull(),
});

export const runs = sqliteTable(
  "runs",
  {
    id: text("id").primaryKey(),
    topic_id: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    kind: text("kind").$type<RunKind>().notNull(),
    status: text("status").$type<RunStatus>().notNull().default("generating"),
    batch_meta_json: text("batch_meta_json", { mode: "json" }).$type<JsonRecord>().notNull().default({}),
    config_json: text("config_json", { mode: "json" }).$type<RunConfig>().notNull().default({ slots: [] }),
    coach_json: text("coach_json", { mode: "json" }).$type<JsonRecord | null>(),
    score: real("score"),
    max_score: real("max_score"),
    xp_awarded: integer("xp_awarded").notNull().default(0),
    mini_game_points: integer("mini_game_points").notNull().default(0),
    started_at: integer("started_at"),
    submitted_at: integer("submitted_at"),
    completed_at: integer("completed_at"),
    created_at: integer("created_at").notNull(),
    error: text("error"),
  },
  (table) => [index("runs_topic_idx").on(table.topic_id), index("runs_status_idx").on(table.status)],
);

export const runItems = sqliteTable(
  "run_items",
  {
    id: text("id").primaryKey(),
    run_id: text("run_id")
      .notNull()
      .references(() => runs.id, { onDelete: "cascade" }),
    item_id: text("item_id")
      .notNull()
      .references(() => items.id, { onDelete: "cascade" }),
    position: integer("position").notNull(),
    answer_json: text("answer_json", { mode: "json" }).$type<JsonRecord>(),
    confidence: text("confidence").$type<Confidence | null>(),
    hint_used: integer("hint_used", { mode: "boolean" }).notNull().default(false),
    given_up: integer("given_up", { mode: "boolean" }).notNull().default(false),
    elapsed_ms: integer("elapsed_ms").notNull().default(0),
    grade: integer("grade"),
    grade_detail_json: text("grade_detail_json", { mode: "json" }).$type<JsonRecord | null>(),
    feedback_text: text("feedback_text"),
    autosaved_at: integer("autosaved_at"),
  },
  (table) => [index("run_items_run_idx").on(table.run_id)],
);

export const resources = sqliteTable(
  "resources",
  {
    id: text("id").primaryKey(),
    topic_id: text("topic_id")
      .notNull()
      .references(() => topics.id, { onDelete: "cascade" }),
    concept_id: text("concept_id")
      .notNull()
      .references(() => concepts.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    title: text("title").notNull(),
    domain: text("domain").notNull().default(""),
    snippet: text("snippet").notNull().default(""),
    source: text("source").notNull().default("curated"),
    saved: integer("saved", { mode: "boolean" }).notNull().default(false),
    rating: integer("rating"),
    fetched_at: integer("fetched_at").notNull(),
  },
  (table) => [index("resources_concept_idx").on(table.concept_id)],
);

export const profile = sqliteTable("profile", {
  id: integer("id").primaryKey(),
  xp: integer("xp").notNull().default(0),
  level: integer("level").notNull().default(1),
  streak_current: integer("streak_current").notNull().default(0),
  streak_best: integer("streak_best").notNull().default(0),
  freezes: integer("freezes").notNull().default(0),
  last_run_date: text("last_run_date"),
  total_minutes: integer("total_minutes").notNull().default(0),
  badges_json: text("badges_json", { mode: "json" }).$type<string[]>().notNull().default([]),
});

export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    type: text("type").notNull(),
    payload_json: text("payload_json", { mode: "json" }).$type<JsonRecord>().notNull().default({}),
    created_at: integer("created_at").notNull(),
  },
  (table) => [index("events_type_idx").on(table.type)],
);

export type ProviderRow = typeof providers.$inferSelect;
export type SettingsRow = typeof settings.$inferSelect;
export type TopicRow = typeof topics.$inferSelect;
export type ConceptRow = typeof concepts.$inferSelect;
export type ConceptStateRow = typeof conceptState.$inferSelect;
export type ItemRow = typeof items.$inferSelect;
export type RunRow = typeof runs.$inferSelect;
export type RunItemRow = typeof runItems.$inferSelect;
export type ResourceRow = typeof resources.$inferSelect;
export type ProfileRow = typeof profile.$inferSelect;
