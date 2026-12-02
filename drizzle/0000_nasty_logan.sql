CREATE TABLE `concept_edges` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_id` text NOT NULL,
	`from_concept_id` text NOT NULL,
	`to_concept_id` text NOT NULL,
	`kind` text DEFAULT 'prerequisite' NOT NULL,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`from_concept_id`) REFERENCES `concepts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_concept_id`) REFERENCES `concepts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `edges_topic_idx` ON `concept_edges` (`topic_id`);--> statement-breakpoint
CREATE TABLE `concept_state` (
	`concept_id` text PRIMARY KEY NOT NULL,
	`ability` real DEFAULT 1000 NOT NULL,
	`mastery` real DEFAULT 0 NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`correct` integer DEFAULT 0 NOT NULL,
	`avg_time_ratio` real DEFAULT 1 NOT NULL,
	`confidence_brier` real DEFAULT 0 NOT NULL,
	`leitner_box` integer DEFAULT 1 NOT NULL,
	`review_due_at` integer,
	`last_practiced_at` integer,
	`misconception_tags_json` text DEFAULT '[]' NOT NULL,
	`status` text DEFAULT 'unseen' NOT NULL,
	FOREIGN KEY (`concept_id`) REFERENCES `concepts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `concepts` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_id` text NOT NULL,
	`name` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`difficulty_band` integer DEFAULT 3 NOT NULL,
	`origin` text DEFAULT 'initial' NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `concepts_topic_idx` ON `concepts` (`topic_id`);--> statement-breakpoint
CREATE TABLE `events` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`payload_json` text DEFAULT '{}' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `events_type_idx` ON `events` (`type`);--> statement-breakpoint
CREATE TABLE `item_verifications` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`verdict` text NOT NULL,
	`notes` text DEFAULT '' NOT NULL,
	`verifier_slot` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `items` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_id` text NOT NULL,
	`concept_id` text NOT NULL,
	`kind` text NOT NULL,
	`difficulty` integer NOT NULL,
	`est_seconds` integer NOT NULL,
	`stem` text NOT NULL,
	`payload_json` text NOT NULL,
	`answer_key_json` text NOT NULL,
	`rationale` text DEFAULT '' NOT NULL,
	`explanation` text DEFAULT '' NOT NULL,
	`rubric_json` text DEFAULT '[]' NOT NULL,
	`language` text,
	`fingerprint` text NOT NULL,
	`verified` integer DEFAULT false NOT NULL,
	`seen_count` integer DEFAULT 0 NOT NULL,
	`last_seen_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`concept_id`) REFERENCES `concepts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `items_topic_idx` ON `items` (`topic_id`);--> statement-breakpoint
CREATE INDEX `items_concept_idx` ON `items` (`concept_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `items_fingerprint_idx` ON `items` (`topic_id`,`fingerprint`);--> statement-breakpoint
CREATE TABLE `profile` (
	`id` integer PRIMARY KEY NOT NULL,
	`xp` integer DEFAULT 0 NOT NULL,
	`level` integer DEFAULT 1 NOT NULL,
	`streak_current` integer DEFAULT 0 NOT NULL,
	`streak_best` integer DEFAULT 0 NOT NULL,
	`freezes` integer DEFAULT 0 NOT NULL,
	`last_run_date` text,
	`total_minutes` integer DEFAULT 0 NOT NULL,
	`badges_json` text DEFAULT '[]' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `providers` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`kind` text NOT NULL,
	`base_url` text NOT NULL,
	`model` text NOT NULL,
	`api_key_ciphertext` text NOT NULL,
	`key_iv` text NOT NULL,
	`key_tag` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `resources` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_id` text NOT NULL,
	`concept_id` text NOT NULL,
	`url` text NOT NULL,
	`title` text NOT NULL,
	`domain` text DEFAULT '' NOT NULL,
	`snippet` text DEFAULT '' NOT NULL,
	`source` text DEFAULT 'curated' NOT NULL,
	`saved` integer DEFAULT false NOT NULL,
	`rating` integer,
	`fetched_at` integer NOT NULL,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`concept_id`) REFERENCES `concepts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `resources_concept_idx` ON `resources` (`concept_id`);--> statement-breakpoint
CREATE TABLE `run_items` (
	`id` text PRIMARY KEY NOT NULL,
	`run_id` text NOT NULL,
	`item_id` text NOT NULL,
	`position` integer NOT NULL,
	`answer_json` text,
	`confidence` text,
	`hint_used` integer DEFAULT false NOT NULL,
	`given_up` integer DEFAULT false NOT NULL,
	`elapsed_ms` integer DEFAULT 0 NOT NULL,
	`grade` integer,
	`grade_detail_json` text,
	`feedback_text` text,
	`autosaved_at` integer,
	FOREIGN KEY (`run_id`) REFERENCES `runs`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`item_id`) REFERENCES `items`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `run_items_run_idx` ON `run_items` (`run_id`);--> statement-breakpoint
CREATE TABLE `runs` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_id` text NOT NULL,
	`kind` text NOT NULL,
	`status` text DEFAULT 'generating' NOT NULL,
	`batch_meta_json` text DEFAULT '{}' NOT NULL,
	`config_json` text DEFAULT '{"slots":[]}' NOT NULL,
	`coach_json` text,
	`score` real,
	`max_score` real,
	`xp_awarded` integer DEFAULT 0 NOT NULL,
	`mini_game_points` integer DEFAULT 0 NOT NULL,
	`started_at` integer,
	`submitted_at` integer,
	`completed_at` integer,
	`created_at` integer NOT NULL,
	`error` text,
	FOREIGN KEY (`topic_id`) REFERENCES `topics`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `runs_topic_idx` ON `runs` (`topic_id`);--> statement-breakpoint
CREATE INDEX `runs_status_idx` ON `runs` (`status`);--> statement-breakpoint
CREATE TABLE `settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`theme` text DEFAULT 'dark' NOT NULL,
	`sound` integer DEFAULT true NOT NULL,
	`reduced_motion` integer DEFAULT false NOT NULL,
	`budget_cents` integer DEFAULT 2000 NOT NULL,
	`budget_override` integer DEFAULT false NOT NULL,
	`search_provider` text DEFAULT 'none' NOT NULL,
	`search_api_key_ciphertext` text,
	`search_key_iv` text,
	`search_key_tag` text,
	`active_topic_id` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `task_slots` (
	`task` text PRIMARY KEY NOT NULL,
	`provider_id` text,
	`model_override` text,
	`temperature` real DEFAULT 0.7 NOT NULL,
	`max_tokens` integer DEFAULT 4096 NOT NULL,
	FOREIGN KEY (`provider_id`) REFERENCES `providers`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `topics` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`scope_summary` text DEFAULT '' NOT NULL,
	`focus_prompt` text,
	`notes_md` text,
	`goal_type` text,
	`daily_minutes` integer,
	`target_date` text,
	`status` text DEFAULT 'draft' NOT NULL,
	`graph_confirmed` integer DEFAULT false NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `topics_status_idx` ON `topics` (`status`);