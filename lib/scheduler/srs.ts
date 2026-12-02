export const LEITNER_DAYS = [1, 3, 7, 21] as const;

export function leitnerIntervalDays(box: number): number {
  return LEITNER_DAYS[Math.max(1, Math.min(4, box)) - 1];
}

export function nextLeitner(input: {
  box: number;
  grade: number | null;
  now: number;
}): { box: number; dueAt: number } {
  const current = Math.max(1, Math.min(4, input.box || 1));
  const grade = input.grade ?? 0;
  if (grade >= 2) {
    const box = Math.min(4, current + 1);
    return { box, dueAt: input.now + leitnerIntervalDays(box) * 86_400_000 };
  }
  if (grade === 1) {
    return { box: current, dueAt: input.now + 86_400_000 };
  }
  return { box: 1, dueAt: input.now + 86_400_000 };
}

export function isDue(dueAt: number | null | undefined, now = Date.now()): boolean {
  return dueAt != null && dueAt <= now;
}
