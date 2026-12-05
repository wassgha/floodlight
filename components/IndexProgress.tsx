"use client";

import { useI18n } from "./I18nProvider";
import { useIndexStatus } from "@/lib/index/use-index";
import { indexClient } from "@/lib/index/client";

export default function IndexProgress() {
  const { t } = useI18n();
  const status = useIndexStatus();
  const indexing = status.drives.some((d) => d.state === "indexing" || d.state === "crawling");
  const model = status.model;

  return (
    <div className="mt-auto border-t border-zinc-200/80 p-3 dark:border-zinc-800">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-medium text-zinc-500">{t("index.title")}</p>
        {indexing || status.paused ? (
          <button
            type="button"
            onClick={() => void (status.paused ? indexClient.resume() : indexClient.pause())}
            className="text-[10px] text-zinc-400 hover:text-zinc-600"
          >
            {status.paused ? t("index.resume") : t("index.pause")}
          </button>
        ) : null}
      </div>
      {model.status === "downloading" || (model.status === "idle" && model.percent === 0 && status.filesPending > 0) ? (
        <p className="mt-1 text-[11px] text-zinc-400">
          {t("index.model", { percent: model.percent })}
          {model.file ? ` · ${model.file}` : ""}
        </p>
      ) : null}
      {status.drives.length === 0 ? (
        <p className="mt-1 text-[11px] leading-snug text-zinc-400">{t("index.idle")}</p>
      ) : (
        <ul className="mt-2 space-y-2">
          {status.drives.map((d) => {
            const pct = d.total > 0 ? Math.round((d.done / d.total) * 100) : 0;
            return (
              <li key={d.driveId}>
                <div
                  className="flex items-center justify-between text-[10px] text-zinc-500"
                  data-testid="index-progress"
                  data-done={d.done}
                  data-total={d.total}
                  data-state={d.state}
                >
                  <span className="truncate">{d.label}</span>
                  <span>
                    {d.done}/{d.total || "—"}
                  </span>
                </div>
                <div className="mt-1 h-1 overflow-hidden rounded-full bg-zinc-200 dark:bg-zinc-800">
                  <div
                    className="h-full rounded-full bg-zinc-700 dark:bg-zinc-300"
                    style={{ width: `${Math.min(100, pct)}%` }}
                  />
                </div>
                {d.fileName && d.state === "indexing" ? (
                  <p className="mt-0.5 truncate text-[10px] text-zinc-400">{d.fileName}</p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
