export type TimeSignals = {
  ratio: number;
  guess: boolean;
  struggle: boolean;
  frustration: boolean;
};

export function timeRatio(elapsedMs: number, estSeconds: number): number {
  if (estSeconds <= 0) return 0;
  return elapsedMs / (estSeconds * 1000);
}

export function timeSignals(input: {
  elapsedMs: number;
  estSeconds: number;
  correct: boolean;
  recentResults: boolean[];
  sameConceptMisses: number;
}): TimeSignals {
  const ratio = timeRatio(input.elapsedMs, input.estSeconds);
  const guess = ratio < 0.25 && !input.correct;
  const struggle = ratio > 2;
  const lastFour = input.recentResults.slice(-4);
  const missesInLastFour = lastFour.filter((correct) => !correct).length;
  const frustration = input.sameConceptMisses >= 2 || missesInLastFour >= 3;
  return { ratio, guess, struggle, frustration };
}

export function nextDifficultyAdjustment(correctStreak: number, fastWrongStreak: number): number {
  if (fastWrongStreak >= 2) return -100;
  if (correctStreak >= 3) return 100;
  return 0;
}
