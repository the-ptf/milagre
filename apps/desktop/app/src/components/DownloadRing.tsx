import type { ReactNode } from "react";

const STROKE = 2;

export function DownloadRing({ size, progress, children }: { size: number; progress: number; children?: ReactNode }) {
  const radius = (size - STROKE) / 2;
  const circumference = 2 * Math.PI * radius;
  const filled = Math.max(0, Math.min(1, progress));
  return (
    <span aria-hidden className="relative flex shrink-0 items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="absolute inset-0 -rotate-90">
        <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="var(--line-strong)" strokeWidth={STROKE} />
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--ink)"
          strokeWidth={STROKE}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - filled)}
          className="transition-[stroke-dashoffset] duration-200 ease-linear"
          opacity={filled > 0 ? 1 : 0}
        />
      </svg>
      {children}
    </span>
  );
}

export function DroppingArrow({ size, well }: { size: number; well: number }) {
  return (
    <span className="relative flex items-center justify-center overflow-hidden rounded-full" style={{ width: well, height: well }}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={2.4}
        strokeLinecap="round"
        strokeLinejoin="round"
        className="download-drop"
      >
        <path d="M12 4v15M6 13l6 6 6-6" />
      </svg>
    </span>
  );
}
