export const DIFFICULTY_ELO: Record<number, number> = {
  1: 800,
  2: 950,
  3: 1100,
  4: 1300,
  5: 1500,
};

export const K_FACTOR = 24;
export const MIN_ABILITY = 600;
export const MAX_ABILITY = 1800;

export function difficultyToElo(difficulty: number): number {
  const rounded = Math.max(1, Math.min(5, Math.round(difficulty)));
  return DIFFICULTY_ELO[rounded];
}

export function expectedScore(ability: number, difficulty: number): number {
  const elo = difficultyToElo(difficulty);
  return 1 / (1 + 10 ** ((elo - ability) / 400));
}

export function masteryFromAbility(ability: number): number {
  return Math.max(0, Math.min(1, (ability - 700) / 900));
}

export type ConfidenceTag = "guessing" | "unsure" | "confident" | null;

export function abilityUpdate(input: {
  ability: number;
  difficulty: number;
  observed: number;
  confidence?: ConfidenceTag;
  correct: boolean;
}): number {
  const expected = expectedScore(input.ability, input.difficulty);
  let delta = K_FACTOR * (input.observed - expected);
  if (input.correct && input.confidence === "guessing" && delta > 0) {
    delta *= 0.5;
  }
  if (!input.correct && input.confidence === "confident" && delta < 0) {
    delta *= 1.25;
  }
  return Math.max(MIN_ABILITY, Math.min(MAX_ABILITY, input.ability + delta));
}

export function confidenceValue(confidence: ConfidenceTag): number {
  if (confidence === "guessing") return 0.2;
  if (confidence === "confident") return 0.9;
  return 0.5;
}

export function updateBrier(
  previous: number,
  attempts: number,
  confidence: ConfidenceTag,
  correct: boolean,
): number {
  const predicted = confidenceValue(confidence);
  const actual = correct ? 1 : 0;
  if (attempts <= 0) return (predicted - actual) ** 2;
  return (previous * attempts + (predicted - actual) ** 2) / (attempts + 1);
}

export function pickTargetDifficulty(ability: number, offset = 0): number {
  const target = ability + offset;
  let best = 3;
  let bestGap = Number.POSITIVE_INFINITY;
  for (const [difficulty, elo] of Object.entries(DIFFICULTY_ELO)) {
    const gap = Math.abs(elo - target);
    if (gap < bestGap) {
      bestGap = gap;
      best = Number(difficulty);
    }
  }
  return best;
}
