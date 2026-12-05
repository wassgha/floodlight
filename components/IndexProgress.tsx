"use client";

import { useI18n } from "./I18nProvider";
import { useIndexStatus } from "@/lib/index/use-index";
import { indexClient } from "@/lib/index/client";

/** Compact model-download / pause footer. Per-folder progress lives on the folder row. */
export default function IndexProgress() {
  const { t } = useI18n();
  const status = useIndexStatus();
  const indexing = status.drives.some((d) => d.state === "indexing" || d.state === "crawling");
  const model = status.model;
  const showModel =
    model.status === "downloading" ||
    (model.status === "idle" && model.percent === 0 && status.filesPending > 0);
  const showPause = indexing || status.paused;
  if (!showModel && !showPause) return null;

  return (
    <div className="mt-auto border-t border-zinc-200/80 p-3 dark:border-zinc-800">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] font-medium text-zinc-500">{t("index.title")}</p>
        {showPause ? (
          <button
            type="button"
            onClick={() => void (status.paused ? indexClient.resume() : indexClient.pause())}
            className="text-[10px] text-zinc-400 hover:text-zinc-600"
          >
            {status.paused ? t("index.resume") : t("index.pause")}
          </button>
        ) : null}
      </div>
      {showModel ? (
        <p className="mt-1 text-[11px] text-zinc-400">
          {t("index.model", { percent: model.percent })}
          {model.file ? ` · ${model.file}` : ""}
        </p>
      ) : null}
    </div>
  );
}
