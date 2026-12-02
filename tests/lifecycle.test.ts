import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { getDb, getSqlite } from "@/lib/db/client";
import {
  conceptState,
  concepts,
  items,
  profile,
  runItems,
  runs,
  topics,
} from "@/lib/db/schema";
import { submitRun } from "@/lib/runs/submit";
import { composeRunPlan } from "@/lib/runs/compose";
import { getProgressData } from "@/lib/services/progress";

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "studycompanion-test-"));
process.env.STUDYCOMPANION_DATA_DIR = tempDir;

const TOPIC = "top_test";
const NOW = 1_790_000_000_000;

function reset() {
  const sqlite = getSqlite();
  for (const table of [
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
    sqlite.prepare(`DELETE FROM ${table}`).run();
  }
  sqlite
    .prepare(
      `UPDATE profile SET xp=0, level=1, streak_current=0, streak_best=0, freezes=0, last_run_date=NULL, total_minutes=0, badges_json='[]' WHERE id=1`,
    )
    .run();
}

function seedTopic(conceptCount = 4) {
  const db = getDb();
  db.insert(topics)
    .values({
      id: TOPIC,
      title: "JavaScript test topic",
      scope_summary: "A focused test topic.",
      status: "active",
      graph_confirmed: true,
      created_at: NOW,
      updated_at: NOW,
    })
    .run();
  const conceptRows = Array.from({ length: conceptCount }, (_, index) => ({
    id: `con_${index}`,
    topic_id: TOPIC,
    name: `Concept ${index}`,
    description: `Description ${index}`,
    difficulty_band: Math.min(5, index + 1),
    origin: "initial",
    created_at: NOW,
  }));
  db.insert(concepts).values(conceptRows).run();
  db.insert(conceptState)
    .values(
      conceptRows.map((concept, index) => ({
        concept_id: concept.id,
        ability: 1000,
        mastery: 0,
        attempts: 0,
        correct: 0,
        leitner_box: 1,
        review_due_at: index === 0 ? NOW - 10_000 : null,
        status: index === 0 ? "weak" : "unseen",
      })),
    )
    .run();
  return conceptRows;
}

function mcqItem(id: string, conceptId: string, difficulty: number) {
  return {
    id,
    topic_id: TOPIC,
    concept_id: conceptId,
    kind: "mcq" as const,
    difficulty,
    est_seconds: 60,
    stem: `Question ${id}?`,
    payload_json: {
      options: [
        { id: "a", label: "Right" },
        { id: "b", label: "Wrong" },
      ],
    },
    answer_key_json: { option_id: "a" },
    rationale: "Because A is correct.",
    explanation: "A is the correct option.",
    rubric_json: [],
    language: null,
    fingerprint: `fp_${id}`,
    verified: true,
    seen_count: 0,
    last_seen_at: null,
    created_at: NOW,
  };
}

beforeAll(() => {
  getSqlite();
});

beforeEach(() => {
  reset();
});

describe("full deterministic lifecycle", () => {
  it("grades, scores, awards XP, updates concepts, and does not double-award", async () => {
    const conceptRows = seedTopic(4);
    const db = getDb();
    const itemRows = [
      mcqItem("itm_1", conceptRows[0].id, 2),
      mcqItem("itm_2", conceptRows[1].id, 3),
      mcqItem("itm_3", conceptRows[2].id, 4),
      mcqItem("itm_4", conceptRows[3].id, 2),
    ];
    db.insert(items).values(itemRows).run();
    db.insert(runs)
      .values({
        id: "run_1",
        topic_id: TOPIC,
        kind: "practice",
        status: "active",
        batch_meta_json: {},
        config_json: { slots: [] },
        created_at: NOW,
        started_at: NOW,
      })
      .run();
    db.insert(runItems)
      .values(
        itemRows.map((item, index) => ({
          id: `ri_${index}`,
          run_id: "run_1",
          item_id: item.id,
          position: index,
          answer_json: { option_id: index === 3 ? "b" : "a" },
          confidence: (index === 0 || index === 3 ? "confident" : "unsure") as "confident" | "unsure",
          hint_used: index === 1,
          given_up: false,
          elapsed_ms: 45_000,
        })),
      )
      .run();

    const summary = await submitRun("run_1", { miniGamePoints: 5 });
    expect(summary.status).toBe("complete");
    expect(summary.score).toBe(9);
    expect(summary.maxScore).toBe(12);
    expect(summary.xpAwarded).toBe(36);
    expect(summary.repairAvailable).toBe(true);
    expect(summary.coach.clicked.length).toBeGreaterThan(0);

    const run = db.select().from(runs).all().find((row) => row.id === "run_1")!;
    expect(run.status).toBe("complete");
    expect(run.mini_game_points).toBe(5);
    expect(run.xp_awarded).toBe(36);

    const profileRow = db.select().from(profile).all()[0];
    expect(profileRow.xp).toBe(36);
    expect(profileRow.streak_current).toBe(1);
    expect(profileRow.badges_json).toContain("first_run");

    const states = db.select().from(conceptState).all();
    const conceptOne = states.find((state) => state.concept_id === conceptRows[1].id)!;
    const conceptFour = states.find((state) => state.concept_id === conceptRows[3].id)!;
    expect(conceptOne.attempts).toBe(1);
    expect(conceptOne.correct).toBe(1);
    expect(states.find((state) => state.concept_id === conceptRows[0].id)!.attempts).toBe(1);
    expect(conceptFour.ability).toBeLessThan(1000);

    const again = await submitRun("run_1", { miniGamePoints: 5 });
    expect(again.xpAwarded).toBe(36);
    expect(db.select().from(profile).all()[0].xp).toBe(36);
  });
});

describe("calibration wave one", () => {
  it("does not award XP, badges, or expose wave-one score in history", async () => {
    const conceptRows = seedTopic(4);
    const db = getDb();
    const itemRows = conceptRows.map((concept, index) =>
      mcqItem(`itm_cal_${index}`, concept.id, 2),
    );
    db.insert(items).values(itemRows).run();
    db.insert(runs)
      .values({
        id: "run_cal_1",
        topic_id: TOPIC,
        kind: "calibration_1",
        status: "active",
        batch_meta_json: {},
        config_json: { slots: [] },
        created_at: NOW,
        started_at: NOW,
      })
      .run();
    db.insert(runItems)
      .values(
        itemRows.map((item, index) => ({
          id: `ri_cal_${index}`,
          run_id: "run_cal_1",
          item_id: item.id,
          position: index,
          answer_json: { option_id: "a" },
          confidence: "confident" as const,
          hint_used: false,
          given_up: false,
          elapsed_ms: 30_000,
        })),
      )
      .run();

    const summary = await submitRun("run_cal_1");
    expect(summary.xpAwarded).toBe(0);
    expect(summary.newBadges).toEqual([]);
    expect(summary.nextRunId).toBeTruthy();
    expect(summary.calibrationWave1).toBe(true);

    const profileRow = db.select().from(profile).all()[0];
    expect(profileRow.xp).toBe(0);
    expect(profileRow.badges_json).toEqual([]);

    const progress = getProgressData();
    expect(progress.history).toEqual([]);
    expect(progress.personalBests.bestRunLabel).toBeNull();
  });
});

describe("run composition", () => {
  it("respects size, diversity, adjacency, and due-review priority", () => {
    const conceptRows = seedTopic(6);
    const db = getDb();
    const dueItem = mcqItem("itm_due", conceptRows[0].id, 1);
    db.insert(items).values(dueItem).run();
    const topic = db.select().from(topics).all()[0];

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const plan = composeRunPlan({ topic, kind: "practice" });
      expect(plan.slots.length).toBeGreaterThanOrEqual(5);
      expect(plan.slots.length).toBeLessThanOrEqual(8);
      const distinct = new Set(plan.slots.map((slot) => slot.concept_id));
      expect(distinct.size).toBeGreaterThanOrEqual(3);
      const counts = new Map<string, number>();
      for (let index = 0; index < plan.slots.length; index += 1) {
        const slot = plan.slots[index];
        counts.set(slot.concept_id, (counts.get(slot.concept_id) ?? 0) + 1);
        if (index > 0) expect(slot.concept_id).not.toBe(plan.slots[index - 1].concept_id);
      }
      for (const count of counts.values()) expect(count).toBeLessThanOrEqual(2);
      const dueSlot = plan.slots.find((slot) => slot.reason === "due review");
      expect(dueSlot?.bank_item_id).toBe("itm_due");
    }
  });
});
