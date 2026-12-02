export function bossStatus(input: {
  completedRunsSinceBoss: number;
  masteredCount: number;
  bossCount: number;
}): {
  ready: boolean;
  reason: string | null;
  runsUntilBoss: number;
  masteryNeeded: number;
} {
  const runsUntilBoss = Math.max(0, 5 - input.completedRunsSinceBoss);
  const masteryNeeded = Math.max(0, 3 - input.masteredCount);
  if (input.completedRunsSinceBoss >= 5) {
    return { ready: true, reason: "Five runs since your last boss.", runsUntilBoss: 0, masteryNeeded };
  }
  if (input.bossCount === 0 && input.masteredCount >= 3) {
    return { ready: true, reason: "Three concepts are at mastery 0.7 or higher.", runsUntilBoss, masteryNeeded: 0 };
  }
  return { ready: false, reason: null, runsUntilBoss, masteryNeeded };
}
