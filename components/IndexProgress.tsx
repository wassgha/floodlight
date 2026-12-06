"use client";

import { useI18n } from "./I18nProvider";
import { IndexRing } from "./IndexRing";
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
    model.status === "loading" ||
    (model.status === "idle" && model.percent === 0 && status.filesPending > 0);
  const showError = model.status === "error";
  const showPause = indexing || status.paused;
  if (!showModel && !showPause && !showError) return null;

  const indeterminate = Boolean(model.indeterminate) || (model.status !== "loading" && model.percent < 1);
  const modelLabel = showError
    ? t("index.modelError")
    : model.status === "loading"
      ? t("index.modelLoad")
      : model.status === "idle"
        ? t("index.waiting")
        : indeterminate
          ? t("index.modelBusy")
          : t("index.model", { percent: model.percent });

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
      {showModel || showError ? (
        <div className="mt-1.5 flex items-center gap-2">
          {showError ? null : (
            <IndexRing
              done={indeterminate ? 0 : model.percent}
              total={100}
              state={indeterminate ? "crawling" : "indexing"}
              size={16}
              className="shrink-0 text-sky-600 dark:text-sky-400"
            />
          )}
          <p className="min-w-0 flex-1 text-[11px] leading-snug text-zinc-400">
            {modelLabel}
            {!showError && model.file ? ` · ${model.file.split("/").pop()}` : ""}
          </p>
        </div>
      ) : null}
    </div>
  );
}
