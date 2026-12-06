"use client";

import { Pause, Play, TriangleAlert } from "lucide-react";
import HoverDetails from "./HoverDetails";
import { useI18n } from "./I18nProvider";
import type { EngineStatus } from "@/lib/engine/types";
import { indexClient } from "@/lib/index/client";

export default function IndexProgress({ status }: { status: EngineStatus }) {
  const { t } = useI18n();
  const active = status.drives.find((drive) => drive.state === "indexing" || drive.state === "crawling");
  const waiting = status.drives.some((drive) => drive.state === "waiting");
  const model = status.model;
  const total = status.filesTotal ?? status.filesIndexed + status.filesPending + status.filesFailed;
  const busy = Boolean(active || waiting || status.filesPending > 0);
  const complete = total > 0 && !busy;
  const processed = Math.max(0, total - status.filesPending);
  const warning = status.filesFailed > 0 ? t("index.failed", { count: status.filesFailed }) : null;
  const action = status.paused ? t("index.resume") : t("index.pause");
  const detail = status.paused && busy ? t("index.paused")
    : active?.state === "crawling" ? t("index.checking", { folder: active.label })
    : active ? t("index.processing", { folder: active.label, done: active.done, total: active.total })
    : model.status === "error" ? t("index.modelError")
    : waiting && model.status === "loading" ? t("index.modelLoad")
    : waiting && model.status === "downloading" ? (
        model.indeterminate ? t("index.modelBusy") : t("index.model", { percent: model.percent })
      )
    : waiting ? t("index.waiting")
    : null;

  return (
    <div className="shrink-0 border-t border-zinc-200/80 p-3 dark:border-zinc-800">
      <div className="flex min-h-7 items-center justify-between gap-2">
        <p className="min-w-0 text-[12px] font-medium tabular-nums text-zinc-500 dark:text-zinc-400">
          {complete ? t(warning ? "index.finished" : "index.complete") : total > 0
            ? t("index.filesProcessed", { done: processed, total })
            : t(detail ? "index.title" : "index.idle")}
        </p>
        {complete && warning ? <IndexWarning message={warning} /> : null}
        {busy ? (
          <button type="button" title={action} aria-label={action}
            onClick={() => void (status.paused ? indexClient.resume() : indexClient.pause())}
            className="flex size-7 shrink-0 items-center justify-center rounded-md text-zinc-500 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800">
            {status.paused ? <Play size={14} /> : <Pause size={14} />}
          </button>
        ) : null}
      </div>
      {total > 0 && !complete ? (
        <div className="mt-1 flex items-center gap-2">
          <progress aria-label={t("index.title")} max={total} value={processed}
            className="block h-1 min-w-0 flex-1 appearance-none overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800 [&::-webkit-progress-bar]:bg-transparent [&::-webkit-progress-value]:bg-sky-500 [&::-moz-progress-bar]:bg-sky-500" />
          {warning ? <IndexWarning message={warning} /> : null}
        </div>
      ) : null}
      {detail ? <p className="mt-1.5 break-words text-[11px] leading-snug text-zinc-500">{detail}</p> : null}
    </div>
  );
}

function IndexWarning({ message }: { message: string }) {
  return (
    <HoverDetails placement="top" label={message}
      trigger={<TriangleAlert size={14} aria-hidden="true" className="text-orange-600 dark:text-orange-400" />}>
      {message}
    </HoverDetails>
  );
}
