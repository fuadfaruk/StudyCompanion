import { cn } from "@/lib/utils";

export function LevelRing({
  level,
  progress,
  size = 108,
  label = "LEVEL",
  className,
}: {
  level: number;
  progress: number;
  size?: number;
  label?: string;
  className?: string;
}) {
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const dash = circumference * Math.max(0, Math.min(1, progress));
  return (
    <div
      className={cn("relative grid place-items-center", className)}
      style={{ width: size, height: size }}
      aria-label={`Level ${level}, ${Math.round(progress * 100)} percent to next level`}
    >
      <svg viewBox="0 0 100 100" className="absolute inset-0 h-full w-full -rotate-90">
        <circle cx="50" cy="50" r={radius} fill="none" stroke="var(--line)" strokeWidth="7" />
        <circle
          cx="50"
          cy="50"
          r={radius}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${circumference - dash}`}
          className="transition-all duration-700"
        />
      </svg>
      <div className="relative text-center">
        <div className="text-[10px] font-semibold tracking-[0.18em] text-muted">{label}</div>
        <div className="text-3xl font-bold leading-none tracking-tight">{level}</div>
      </div>
    </div>
  );
}
