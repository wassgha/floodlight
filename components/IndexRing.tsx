"use client";

import HoverDetails from "./HoverDetails";
import type { DriveProgress, ModelProgress } from "@/lib/engine/types";
import { aheadFolderLabel, waitingIndexCopy } from "@/lib/index/waiting-copy";
import { useI18n } from "./I18nProvider";

export function isLiveIndex(drive: DriveProgress | null | undefined): drive is DriveProgress {
  if (!drive) return false;
  return (
    drive.state === "indexing" ||
    drive.state === "crawling" ||
    drive.state === "paused" ||
    drive.state === "waiting"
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
    (state === "waiting" && total <= 0) ||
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
      className={`${crawling ? "motion-safe:animate-spin" : ""} ${className}`}
      data-testid="index-progress"
      data-done={done}
      data-total={total}
      data-state={state}
      aria-label={label}
    >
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
  model,
  drives,
  size = 16,
  focusable = true,
}: {
  progress: DriveProgress | null;
  model?: ModelProgress;
  drives?: DriveProgress[];
  size?: number;
  focusable?: boolean;
}) {
  if (!isLiveIndex(progress)) return null;
  return (
    <IndexRingDetails
      progress={progress}
      model={model}
      drives={drives}
      size={size}
      focusable={focusable}
    />
  );
}

function IndexRingDetails({ progress, model, drives, size, focusable }: {
  progress: DriveProgress;
  model?: ModelProgress;
  drives?: DriveProgress[];
  size: number;
  focusable: boolean;
}) {
  const { t } = useI18n();
  const modelDetail =
    model?.status === "downloading" || model?.status === "loading" || model?.status === "error"
      ? waitingIndexCopy(t, model)
      : null;
  const detail =
    progress.state === "crawling"
      ? t("index.checkingFolder")
      : progress.state === "paused"
        ? t("index.paused")
        : progress.state === "waiting"
          ? waitingIndexCopy(t, model, aheadFolderLabel(progress, drives))
          : null;
  const hasCounts = progress.total > 0 && progress.state !== "crawling";

  return (
    <HoverDetails focusable={focusable}
      trigger={<IndexRing done={progress.done} total={progress.total} state={progress.state} size={size} />}>
      <div className="w-48 max-w-full space-y-2">
        <p className="break-words font-semibold text-zinc-900 dark:text-zinc-100">{progress.label}</p>
        {detail ? <p>{detail}</p> : null}
        {hasCounts ? (
          <div>
            <p className="tabular-nums">
              {t("index.filesProcessed", { done: progress.done, total: progress.total })}
            </p>
            <progress aria-label={t("index.title")} max={progress.total} value={Math.min(progress.done, progress.total)}
              className="mt-1.5 block h-1 w-full appearance-none overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800 [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:bg-sky-500 [&::-moz-progress-bar]:bg-sky-500" />
          </div>
        ) : null}
        {modelDetail && modelDetail !== detail ? (
          <p className="border-t border-zinc-200 pt-2 text-zinc-500 dark:border-zinc-700 dark:text-zinc-400">{modelDetail}</p>
        ) : null}
      </div>
    </HoverDetails>
  );
}
