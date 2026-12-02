import { describe, expect, it } from "vitest";
import { publicRunItem } from "@/lib/runs/serialize";
import type { ItemRow, RunItemRow } from "@/lib/db/schema";

const item: ItemRow = {
  id: "itm_ordering",
  topic_id: "top",
  concept_id: "con",
  kind: "ordering",
  difficulty: 2,
  est_seconds: 60,
  stem: "Put these steps in order.",
  payload_json: { items: ["one", "two", "three"] },
  answer_key_json: { order: ["one", "two", "three"] },
  rationale: "The canonical order.",
  explanation: "One, then two, then three.",
  rubric_json: [],
  language: null,
  fingerprint: "fp",
  verified: true,
  seen_count: 0,
  last_seen_at: null,
  created_at: 1,
};

const runItem: RunItemRow = {
  id: "ri_ordering",
  run_id: "run",
  item_id: "itm_ordering",
  position: 0,
  answer_json: null,
  confidence: null,
  hint_used: false,
  given_up: false,
  elapsed_ms: 0,
  grade: null,
  grade_detail_json: null,
  feedback_text: null,
  autosaved_at: null,
};

describe("active-run projection", () => {
  it("shuffles ordering payload items and never returns the answer key", () => {
    const view = publicRunItem(runItem, item);
    const items = view.payload.items as string[];
    expect(items).not.toEqual(["one", "two", "three"]);
    expect([...items].sort()).toEqual(["one", "three", "two"]);
    expect(view).not.toHaveProperty("answer_key");
    expect(JSON.stringify(view)).not.toMatch(/answer_key/);
  });

  it("keeps the saved answer order for resume", () => {
    const view = publicRunItem(
      { ...runItem, answer_json: { order: ["three", "one", "two"] } },
      item,
    );
    expect(view.answer).toEqual({ order: ["three", "one", "two"] });
  });
});
