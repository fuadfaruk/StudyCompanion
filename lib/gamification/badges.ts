export const BADGES: Record<string, { label: string; description: string }> = {
  first_run: { label: "First Steps", description: "Complete your first run." },
  first_boss: { label: "Boss Breaker", description: "Clear your first boss run." },
  streak_7: { label: "Seven-Day Spark", description: "Reach a 7-day streak." },
  runs_10: { label: "Ten Deep", description: "Complete 10 runs." },
  first_mastered: { label: "Concept Conqueror", description: "Reach mastery 0.7 on a concept." },
  coding_3: { label: "Code Reviewer", description: "Earn grade 2+ on 3 coding items." },
  perfect: { label: "Flawless", description: "Complete a run with a perfect score." },
  comeback: { label: "Back In The Saddle", description: "Return after a break and finish a run." },
};

export type BadgeInput = {
  runCount: number;
  bossCount: number;
  streakCurrent: number;
  masteredCount: number;
  codingHighGradeCount: number;
  perfectRun: boolean;
  comeback: boolean;
  existing: string[];
};

export function evaluateBadges(input: BadgeInput): string[] {
  const earned: string[] = [];
  const add = (id: string, condition: boolean) => {
    if (condition && !input.existing.includes(id) && !earned.includes(id)) earned.push(id);
  };
  add("first_run", input.runCount >= 1);
  add("first_boss", input.bossCount >= 1);
  add("streak_7", input.streakCurrent >= 7);
  add("runs_10", input.runCount >= 10);
  add("first_mastered", input.masteredCount >= 1);
  add("coding_3", input.codingHighGradeCount >= 3);
  add("perfect", input.perfectRun);
  add("comeback", input.comeback);
  return earned;
}
