import { describe, expect, it } from "vitest";
import { gradeDeterministic, normalizeShort } from "@/lib/grade/deterministic";
import type { ItemRow } from "@/lib/db/schema";

function item(
  kind: ItemRow["kind"],
  payload: Record<string, unknown>,
  answer: Record<string, unknown>,
): Pick<ItemRow, "kind" | "payload_json" | "answer_key_json"> {
  return {
    kind,
    payload_json: payload,
    answer_key_json: answer,
  };
}

describe("deterministic grading", () => {
  it("grades MCQ exactly", () => {
    const mcq = item(
      "mcq",
      { options: [{ id: "a", label: "A" }, { id: "b", label: "B" }] },
      { option_id: "a" },
    );
    expect(gradeDeterministic(mcq, { option_id: "a" }, false)).toMatchObject({ grade: 3, correct: true });
    expect(gradeDeterministic(mcq, { option_id: "b" }, false)).toMatchObject({ grade: 0, correct: false });
    expect(gradeDeterministic(mcq, null, false)).toMatchObject({ grade: 0, correct: false });
  });

  it("grades multi-select as an exact set", () => {
    const multi = item("multi", {}, { option_ids: ["a", "c"] });
    expect(gradeDeterministic(multi, { option_ids: ["c", "a"] }, false)).toMatchObject({ grade: 3 });
    expect(gradeDeterministic(multi, { option_ids: ["a"] }, false)).toMatchObject({ grade: 0 });
  });

  it("uses numeric tolerance", () => {
    const numeric = item("numeric", {}, { value: 42, tolerance: 0.5 });
    expect(gradeDeterministic(numeric, { value: "42.4" }, false)).toMatchObject({ grade: 3 });
    expect(gradeDeterministic(numeric, { value: "42.6" }, false)).toMatchObject({ grade: 0 });
  });

  it("normalizes short answers but does not fuzzy match", () => {
    const short = item("short", {}, { accepted: ["Event Loop", "event-loop"] });
    expect(normalizeShort("  Event   Loop. ")).toBe("event loop");
    expect(gradeDeterministic(short, { text: "event loop" }, false)).toMatchObject({ grade: 3 });
    expect(gradeDeterministic(short, { text: "event loop mechanism" }, false)).toMatchObject({ grade: 0 });
  });

  it("grades ordering as an exact sequence", () => {
    const ordering = item("ordering", {}, { order: ["one", "two", "three"] });
    expect(gradeDeterministic(ordering, { order: ["one", "two", "three"] }, false)).toMatchObject({ grade: 3 });
    expect(gradeDeterministic(ordering, { order: ["two", "one", "three"] }, false)).toMatchObject({ grade: 0 });
  });

  it("gives zero for give-up regardless of answer", () => {
    const mcq = item("mcq", {}, { option_id: "a" });
    expect(gradeDeterministic(mcq, { option_id: "a" }, true)).toMatchObject({ grade: 0, correct: false });
  });

  it("defers conceptual and coding items to AI", () => {
    expect(gradeDeterministic(item("conceptual", {}, {}), { text: "answer" }, false)).toEqual({ auto: false });
    expect(gradeDeterministic(item("coding", {}, {}), { text: "code" }, false)).toEqual({ auto: false });
  });
});
