import { describe, expect, it } from "vitest";
import {
  abilityUpdate,
  expectedScore,
  masteryFromAbility,
  pickTargetDifficulty,
} from "@/lib/scheduler/elo";
import { nextDifficultyAdjustment, timeRatio, timeSignals } from "@/lib/scheduler/time";
import { leitnerIntervalDays, nextLeitner } from "@/lib/scheduler/srs";
import { runXp } from "@/lib/gamification/xp";
import { cumulativeXpForLevel, levelFromXp, levelProgress } from "@/lib/gamification/levels";
import { daysBetween, displayStreak, localDateKey, updateStreak } from "@/lib/gamification/streak";
import { evaluateBadges } from "@/lib/gamification/badges";
import { bossStatus } from "@/lib/gamification/boss";

describe("Elo", () => {
  it("has a symmetric 50% expectation at equal rating and difficulty", () => {
    expect(expectedScore(1100, 3)).toBeCloseTo(0.5, 5);
    expect(expectedScore(1000, 1)).toBeGreaterThan(0.7);
  });

  it("raises ability after a correct answer and lowers it after a wrong one", () => {
    const up = abilityUpdate({ ability: 1000, difficulty: 3, observed: 1, correct: true });
    const down = abilityUpdate({ ability: 1000, difficulty: 3, observed: 0, correct: false });
    expect(up).toBeGreaterThan(1000);
    expect(down).toBeLessThan(1000);
  });

  it("halves a lucky-guess gain and amplifies confident misses", () => {
    const normal = abilityUpdate({ ability: 1000, difficulty: 3, observed: 1, correct: true });
    const lucky = abilityUpdate({
      ability: 1000,
      difficulty: 3,
      observed: 1,
      correct: true,
      confidence: "guessing",
    });
    const wrong = abilityUpdate({
      ability: 1000,
      difficulty: 3,
      observed: 0,
      correct: false,
      confidence: "confident",
    });
    expect(lucky - 1000).toBeCloseTo((normal - 1000) * 0.5, 5);
    expect(1000 - wrong).toBeGreaterThan((1000 - abilityUpdate({
      ability: 1000,
      difficulty: 3,
      observed: 0,
      correct: false,
    })) * 1.2);
  });

  it("maps ability to mastery and picks nearby difficulty", () => {
    expect(masteryFromAbility(700)).toBe(0);
    expect(masteryFromAbility(1600)).toBe(1);
    expect(pickTargetDifficulty(1100)).toBe(3);
  });
});

describe("time signals", () => {
  it("computes ratios and boundaries", () => {
    expect(timeRatio(30_000, 120)).toBe(0.25);
    const guess = timeSignals({
      elapsedMs: 20_000,
      estSeconds: 120,
      correct: false,
      recentResults: [],
      sameConceptMisses: 0,
    });
    expect(guess.guess).toBe(true);
    expect(guess.struggle).toBe(false);
    const struggle = timeSignals({
      elapsedMs: 250_000,
      estSeconds: 120,
      correct: true,
      recentResults: [],
      sameConceptMisses: 0,
    });
    expect(struggle.struggle).toBe(true);
    expect(struggle.guess).toBe(false);
  });

  it("flags frustration after consecutive misses", () => {
    const signals = timeSignals({
      elapsedMs: 60_000,
      estSeconds: 60,
      correct: false,
      recentResults: [false, false, true, false],
      sameConceptMisses: 1,
    });
    expect(signals.frustration).toBe(true);
  });

  it("adjusts difficulty from streaks", () => {
    expect(nextDifficultyAdjustment(3, 0)).toBe(100);
    expect(nextDifficultyAdjustment(0, 2)).toBe(-100);
    expect(nextDifficultyAdjustment(1, 0)).toBe(0);
  });
});

describe("Leitner", () => {
  it("moves correct answers forward, resets wrong, and stays partial", () => {
    const now = 1_000_000;
    expect(leitnerIntervalDays(1)).toBe(1);
    expect(leitnerIntervalDays(4)).toBe(21);
    expect(nextLeitner({ box: 1, grade: 3, now })).toEqual({
      box: 2,
      dueAt: now + 3 * 86_400_000,
    });
    expect(nextLeitner({ box: 3, grade: 0, now })).toEqual({
      box: 1,
      dueAt: now + 86_400_000,
    });
    expect(nextLeitner({ box: 2, grade: 1, now })).toEqual({
      box: 2,
      dueAt: now + 86_400_000,
    });
  });
});

describe("XP and levels", () => {
  it("matches the XP formula", () => {
    expect(
      runXp({
        correctCount: 3,
        correctDifficulties: [2, 3, 5],
        hintFree: true,
        bossClear: false,
        miniGamePoints: 7,
      }),
    ).toBe(10 + 12 + 10 + 5 + 0 + 7);
  });

  it("caps mini-game XP at 15", () => {
    expect(
      runXp({
        correctCount: 0,
        correctDifficulties: [],
        hintFree: false,
        bossClear: false,
        miniGamePoints: 50,
      }),
    ).toBe(25);
  });

  it("increases thresholds monotonically", () => {
    expect(cumulativeXpForLevel(1)).toBe(0);
    expect(cumulativeXpForLevel(2)).toBe(250);
    expect(cumulativeXpForLevel(3)).toBeGreaterThan(cumulativeXpForLevel(2));
    expect(levelFromXp(0)).toBe(1);
    expect(levelFromXp(250)).toBe(2);
    expect(levelProgress(260).progress).toBeGreaterThan(0);
  });
});

describe("streak", () => {
  it("increments consecutive days and resets after a gap", () => {
    const first = updateStreak({
      current: 0,
      best: 0,
      freezes: 0,
      lastRunDate: null,
      dateKey: "2026-01-01",
    });
    expect(first.current).toBe(1);
    const second = updateStreak({
      current: first.current,
      best: first.best,
      freezes: first.freezes,
      lastRunDate: first.lastRunDate,
      dateKey: "2026-01-02",
    });
    expect(second.current).toBe(2);
    const reset = updateStreak({
      current: second.current,
      best: second.best,
      freezes: second.freezes,
      lastRunDate: second.lastRunDate,
      dateKey: "2026-01-05",
    });
    expect(reset.current).toBe(1);
  });

  it("spends a freeze on a single missed day after a 7-day streak", () => {
    const result = updateStreak({
      current: 7,
      best: 7,
      freezes: 1,
      lastRunDate: "2026-01-07",
      dateKey: "2026-01-09",
    });
    expect(result.freezeUsed).toBe(true);
    expect(result.current).toBe(8);
    expect(result.freezes).toBe(0);
  });

  it("does not change for the same day", () => {
    const result = updateStreak({
      current: 4,
      best: 4,
      freezes: 0,
      lastRunDate: "2026-02-01",
      dateKey: "2026-02-01",
    });
    expect(result.changed).toBe(false);
    expect(result.current).toBe(4);
  });

  it("derives a display streak lazily on app open", () => {
    expect(
      displayStreak({
        current: 5,
        freezes: 0,
        lastRunDate: "2026-01-05",
        dateKey: "2026-01-07",
      }).current,
    ).toBe(0);
    expect(
      displayStreak({
        current: 7,
        freezes: 1,
        lastRunDate: "2026-01-05",
        dateKey: "2026-01-07",
      }).current,
    ).toBe(7);
    expect(
      displayStreak({
        current: 7,
        freezes: 0,
        lastRunDate: "2026-01-05",
        dateKey: "2026-01-07",
      }).current,
    ).toBe(0);
  });

  it("computes local date keys and day gaps", () => {
    const key = localDateKey(new Date(2026, 0, 5, 23, 30));
    expect(key).toBe("2026-01-05");
    expect(daysBetween("2026-01-05", "2026-01-09")).toBe(4);
  });
});

describe("badges and boss", () => {
  it("awards only new badges", () => {
    expect(
      evaluateBadges({
        runCount: 10,
        bossCount: 1,
        streakCurrent: 7,
        masteredCount: 1,
        codingHighGradeCount: 3,
        perfectRun: true,
        comeback: true,
        existing: ["first_run"],
      }),
    ).toEqual(["first_boss", "streak_7", "runs_10", "first_mastered", "coding_3", "perfect", "comeback"]);
  });

  it("triggers a boss at five runs or three mastered concepts", () => {
    expect(bossStatus({ completedRunsSinceBoss: 5, masteredCount: 0, bossCount: 0 }).ready).toBe(true);
    expect(bossStatus({ completedRunsSinceBoss: 1, masteredCount: 3, bossCount: 0 }).ready).toBe(true);
    expect(bossStatus({ completedRunsSinceBoss: 2, masteredCount: 1, bossCount: 0 }).ready).toBe(false);
    expect(bossStatus({ completedRunsSinceBoss: 1, masteredCount: 3, bossCount: 1 }).ready).toBe(false);
  });
});
