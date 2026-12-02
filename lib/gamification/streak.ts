export function localDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function dayNumber(dateKey: string): number {
  const [year, month, day] = dateKey.split("-").map(Number);
  return Math.floor(Date.UTC(year, month - 1, day) / 86_400_000);
}

export function daysBetween(a: string, b: string): number {
  return dayNumber(b) - dayNumber(a);
}

export function displayStreak(input: {
  current: number;
  freezes: number;
  lastRunDate: string | null;
  dateKey: string;
}): { current: number; freezePending: boolean; atRisk: boolean } {
  if (!input.lastRunDate) return { current: 0, freezePending: false, atRisk: false };
  const gap = daysBetween(input.lastRunDate, input.dateKey);
  if (gap <= 1) {
    return { current: input.current, freezePending: false, atRisk: gap === 1 };
  }
  if (gap === 2 && input.current >= 7 && input.freezes > 0) {
    return { current: input.current, freezePending: true, atRisk: false };
  }
  return { current: 0, freezePending: false, atRisk: false };
}

export type StreakUpdate = {
  current: number;
  best: number;
  freezes: number;
  freezeUsed: boolean;
  freezeEarned: boolean;
  comeback: boolean;
  lastRunDate: string;
  changed: boolean;
};

export function updateStreak(input: {
  current: number;
  best: number;
  freezes: number;
  lastRunDate: string | null;
  dateKey: string;
}): StreakUpdate {
  const previous = input.current;
  const best = Math.max(input.best, previous);
  if (!input.lastRunDate) {
    const current = 1;
    const freezeEarned = current % 7 === 0 && input.freezes === 0;
    return {
      current,
      best: Math.max(best, current),
      freezes: input.freezes + (freezeEarned ? 1 : 0),
      freezeUsed: false,
      freezeEarned,
      comeback: false,
      lastRunDate: input.dateKey,
      changed: true,
    };
  }

  const gap = daysBetween(input.lastRunDate, input.dateKey);
  if (gap === 0) {
    return {
      current: input.current,
      best,
      freezes: input.freezes,
      freezeUsed: false,
      freezeEarned: false,
      comeback: false,
      lastRunDate: input.lastRunDate,
      changed: false,
    };
  }

  let current = 1;
  let freezes = input.freezes;
  let freezeUsed = false;
  let comeback = false;

  if (gap === 1) {
    current = Math.max(1, previous) + 1;
  } else if (gap === 2 && previous >= 7 && freezes > 0) {
    freezes -= 1;
    freezeUsed = true;
    current = previous + 1;
  } else {
    comeback = previous >= 3;
    current = 1;
  }

  let freezeEarned = false;
  if (current > 0 && current % 7 === 0 && freezes === 0) {
    freezes = 1;
    freezeEarned = true;
  }

  return {
    current,
    best: Math.max(best, current),
    freezes,
    freezeUsed,
    freezeEarned,
    comeback,
    lastRunDate: input.dateKey,
    changed: true,
  };
}
