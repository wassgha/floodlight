"use client";

import FileKindIcon, { kindTint } from "./FileKindIcon";
import type { DriveProgress } from "@/lib/engine/types";

export function isLiveIndex(drive: DriveProgress | null | undefined): drive is DriveProgress {
  if (!drive) return false;
  return drive.state === "indexing" || drive.state === "crawling" || drive.state === "paused";
}

export function driveProgressForPath(
  path: string | null | undefined,
  drives: DriveProgress[]
): DriveProgress | null {
  if (!path) return null;
  return drives.find((d) => d.path === path) ?? null;
}

export function IndexRing({
  done,
  total,
  state,
  size = 20,
  className = "",
}: {
  done: number;
  total: number;
  state?: DriveProgress["state"];
  size?: number;
  className?: string;
}) {
  const crawling = state === "crawling" || (total <= 0 && state === "indexing");
  const pct = total > 0 ? Math.min(1, Math.max(0, done / total)) : crawling ? 0.28 : 0;
  const stroke = size >= 24 ? 2.5 : size >= 20 ? 2.25 : 2;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const label = total > 0 ? `${done}/${total}` : "";

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className={`${crawling ? "animate-spin" : ""} ${className}`}
      data-testid="index-progress"
      data-done={done}
      data-total={total}
      data-state={state}
      aria-label={label}
    >
      <title>{label}</title>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={stroke}
        className="text-zinc-200 dark:text-zinc-700"
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={crawling ? `${c * 0.28} ${c}` : `${c}`}
        strokeDashoffset={crawling ? 0 : c * (1 - pct)}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
        className="text-sky-600 dark:text-sky-400"
      />
    </svg>
  );
}

export function FolderWithProgress({
  progress,
  iconSize = 15,
  ringSize = 22,
  className,
}: {
  progress: DriveProgress | null;
  iconSize?: number;
  ringSize?: number;
  className?: string;
}) {
  const live = isLiveIndex(progress);
  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center ${className ?? ""}`}
      style={{ width: ringSize, height: ringSize }}
    >
      <FileKindIcon kind="folder" size={iconSize} className={kindTint("folder")} />
      {live ? (
        <IndexRing
          done={progress.done}
          total={progress.total}
          state={progress.state}
          size={ringSize}
          className="pointer-events-none absolute inset-0"
        />
      ) : null}
    </span>
  );
}
