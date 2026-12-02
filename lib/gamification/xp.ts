export function runXp(input: {
  correctCount: number;
  correctDifficulties: number[];
  hintFree: boolean;
  bossClear: boolean;
  miniGamePoints: number;
}): number {
  const base = 10;
  const correctBonus = 4 * input.correctCount;
  const difficultyBonus = input.correctDifficulties.reduce((sum, value) => sum + value, 0);
  const hintBonus = input.hintFree ? 5 : 0;
  const bossBonus = input.bossClear ? 10 : 0;
  const gameBonus = Math.min(15, Math.max(0, Math.floor(input.miniGamePoints)));
  return base + correctBonus + difficultyBonus + hintBonus + bossBonus + gameBonus;
}
