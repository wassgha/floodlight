"use client";

import type { DriveProgress } from "@/lib/engine/types";

export function isLiveIndex(drive: DriveProgress | null | undefined): drive is DriveProgress {
  if (!drive) return false;
  return (
    drive.state === "indexing" ||
    drive.state === "crawling" ||
    drive.state === "paused" ||
    drive.state === "waiting"
  );
}

export function isModelDownloading(status: {
  model?: { status?: string; percent?: number };
  filesPending?: number;
}): boolean {
  const model = status.model;
  if (!model) return false;
  if (model.status === "error" || model.status === "ready") return false;
  return (
    model.status === "downloading" ||
    model.status === "loading" ||
    (model.status === "idle" && (model.percent ?? 0) === 0 && (status.filesPending ?? 0) > 0)
  );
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
  const crawling =
    state === "crawling" ||
    state === "waiting" ||
    (total <= 0 && state === "indexing");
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

export function DriveIndexRing({
  progress,
  waiting = false,
  size = 16,
}: {
  progress: DriveProgress | null;
  waiting?: boolean;
  size?: number;
}) {
  if (waiting && (!progress || progress.state === "idle" || progress.state === "waiting")) {
    return (
      <IndexRing
        done={0}
        total={0}
        state="waiting"
        size={size}
        className="shrink-0"
      />
    );
  }
  if (!isLiveIndex(progress)) return null;
  return (
    <IndexRing
      done={progress.done}
      total={progress.total}
      state={progress.state}
      size={size}
      className="shrink-0"
    />
  );
}
