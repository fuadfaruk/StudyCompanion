import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatDate(timestamp: number | null | undefined): string {
  if (!timestamp) return "—";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(timestamp));
}

export function formatDateTime(timestamp: number | null | undefined): string {
  if (!timestamp) return "—";
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(timestamp));
}

export function formatDuration(totalSeconds: number): string {
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.max(0, Math.floor(totalSeconds % 60));
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function percent(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function runKindLabel(kind: string): string {
  switch (kind) {
    case "calibration_1":
      return "Calibration · Wave 1";
    case "calibration_2":
      return "Calibration · Wave 2";
    case "practice":
      return "Practice run";
    case "repair":
      return "Repair run";
    case "boss":
      return "Boss run";
    default:
      return kind;
  }
}
