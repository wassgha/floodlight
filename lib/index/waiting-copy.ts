import type { DriveProgress, ModelProgress } from "../engine/types";
import type { Translate } from "../i18n";

export function aheadFolderLabel(
  progress: DriveProgress,
  drives?: DriveProgress[]
): string | null {
  return (
    drives?.find(
      (drive) =>
        drive.driveId !== progress.driveId &&
        (drive.state === "indexing" || drive.state === "crawling")
    )?.label ?? null
  );
}

export function waitingIndexCopy(
  t: Translate,
  model?: ModelProgress,
  ahead?: string | null
): string {
  if (model?.status === "downloading") {
    return model.indeterminate
      ? t("index.modelBusy")
      : t("index.model", { percent: model.percent });
  }
  if (model?.status === "loading") return t("index.modelLoad");
  if (model?.status === "error") return t("index.modelError");
  if (ahead) return t("index.queuedBehind", { folder: ahead });
  if (model?.status === "ready") return t("index.queued");
  return t("index.waiting");
}
