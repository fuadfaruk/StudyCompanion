import { sha256 } from "@/lib/crypto";

export function normalizeStem(stem: string): string {
  return stem
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function fingerprintStem(stem: string): string {
  return sha256(normalizeStem(stem));
}

export function tokenSet(text: string): Set<string> {
  return new Set(normalizeStem(text).split(" ").filter(Boolean));
}

export function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let intersection = 0;
  for (const token of a) {
    if (b.has(token)) intersection += 1;
  }
  const union = a.size + b.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export function isNearDuplicate(
  stem: string,
  existingStems: string[],
  threshold = 0.85,
): boolean {
  const candidate = tokenSet(stem);
  return existingStems.some((existing) => jaccardSimilarity(candidate, tokenSet(existing)) > threshold);
}
