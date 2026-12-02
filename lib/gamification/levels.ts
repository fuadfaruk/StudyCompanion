export function cumulativeXpForLevel(level: number): number {
  if (level <= 1) return 0;
  const n = level - 1;
  return 250 * n + (100 * (n - 1) * n) / 2;
}

export function levelFromXp(xp: number): number {
  let level = 1;
  while (level < 99 && cumulativeXpForLevel(level + 1) <= xp) {
    level += 1;
  }
  return level;
}

export function levelProgress(xp: number): {
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progress: number;
  toNext: number;
} {
  const level = levelFromXp(xp);
  const currentLevelXp = cumulativeXpForLevel(level);
  const nextLevelXp = cumulativeXpForLevel(level + 1);
  const span = Math.max(1, nextLevelXp - currentLevelXp);
  return {
    level,
    currentLevelXp,
    nextLevelXp,
    progress: Math.max(0, Math.min(1, (xp - currentLevelXp) / span)),
    toNext: Math.max(0, nextLevelXp - xp),
  };
}
