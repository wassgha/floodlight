"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowRight, AudioLines, Clock3, FileText, FolderPlus, Images } from "lucide-react";
import { useI18n } from "./I18nProvider";
import { useDisplayPath } from "@/hooks/useDisplayPath";
import { LogoGlyph } from "./LogoMark";
import { useIndexStatus } from "@/lib/index/use-index";
import { indexClient } from "@/lib/index/client";
import { getFileSource } from "@/lib/files/source";
import {
  filesFromDrop,
  folderFromFiles,
  rememberWebFolder,
} from "@/lib/files/web-folder";
import type { DriveSpecial, KindCounts } from "@/lib/engine/types";
import type { SpecialFolder } from "@/lib/files/types";
import { isElectron } from "@/lib/platform";

const SPECIALS: Array<{ id: Exclude<DriveSpecial, null>; folder: SpecialFolder; labelKey: "files.desktop" | "files.documents" | "files.downloads" | "files.pictures" | "files.videos" | "files.music" }> = [
  { id: "desktop", folder: "desktop", labelKey: "files.desktop" },
  { id: "documents", folder: "documents", labelKey: "files.documents" },
  { id: "downloads", folder: "downloads", labelKey: "files.downloads" },
  { id: "pictures", folder: "pictures", labelKey: "files.pictures" },
  { id: "videos", folder: "videos", labelKey: "files.videos" },
  { id: "music", folder: "music", labelKey: "files.music" },
];

interface Candidate {
  special: DriveSpecial;
  path: string;
  label: string;
  counts: KindCounts | null;
  selected: boolean;
  files?: File[];
}

export default function OnboardingWizard({ onDone, standalone = false }: { onDone: () => void; standalone?: boolean }) {
  const { t } = useI18n();
  const displayPath = useDisplayPath();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [launchAtLogin, setLaunchAtLogin] = useState(true);
  const [indexOnBattery, setIndexOnBattery] = useState(true);
  const [busy, setBusy] = useState(false);

  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  const { model } = useIndexStatus();
  const [choosing, setChoosing] = useState(false);

  async function addFolder(path: string, label: string, files?: File[], special: DriveSpecial = null) {
    let counts: KindCounts | null = null;
    try {
      counts = await indexClient.previewCounts(path, files);
    } catch {
      // A granted folder can still be indexed if its preview is unavailable.
    }
    setCandidates((list) => [
      ...list.filter((c) => c.path !== path),
      { path, label, files, special, counts, selected: true },
    ]);
  }

  async function chooseFolder(spec?: (typeof SPECIALS)[number]) {
    const source = getFileSource();
    if (!source) return;
    setChoosing(true);
    try {
      const location = spec && source.kind === "desktop" ? await source.special(spec.folder) : null;
      const picked = await source.pickFolder(location?.ok ? location.path : undefined);
      if (!picked.ok) return;
      const standard = location?.ok ? picked.path === location.path :
        spec && [spec.folder, t(spec.labelKey), ...(spec.id === "videos" ? ["Movies"] : [])]
          .some((name) => name.toLowerCase() === picked.name.toLowerCase());
      await addFolder(picked.path, picked.name, picked.files, standard && spec ? spec.id : null);
    } finally {
      setChoosing(false);
    }
  }

  async function finish() {
    setBusy(true);
    try {
      await indexClient.onboard({
        drives: candidates
          .filter((c) => c.selected)
          .map((c) => ({
            path: c.path,
            label: c.label,
            special: c.special,
            files: c.files,
          })),
        launchAtLogin: isElectron ? launchAtLogin : false,
        indexOnBattery,
      });
      setStep(4);
    } finally {
      setBusy(false);
    }
  }

  const content = (
      <div className="w-full max-w-lg">
        <LogoGlyph size={36} className="text-zinc-800 dark:text-zinc-100" />
        {step === 1 ? (
          <>
            <h1 id="onboarding-title" className="mt-4 text-[18px] font-medium tracking-tight">{t("onboard.welcomeTitle")}</h1>
            <p className="mt-2 text-[13px] leading-relaxed text-zinc-500">{t("onboard.welcomeBody")}</p>
            <p className="mt-3 text-[12px] text-zinc-400">{t("onboard.modelNote")}</p>
            <button
              type="button"
              onClick={() => setStep(2)}
              className="ml-auto mt-6 flex items-center gap-2 rounded-full bg-zinc-900 px-4 py-2 text-[13px] font-medium text-white dark:bg-white dark:text-zinc-900"
            >
              {t("onboard.continue")} <ArrowRight size={15} aria-hidden="true" />
            </button>
          </>
        ) : null}
        {step === 2 ? (
          <>
            <h1 id="onboarding-title" className="mt-4 text-[18px] font-medium tracking-tight">{t("onboard.foldersTitle")}</h1>
            <p className="mt-2 text-[13px] leading-relaxed text-zinc-500">{t("onboard.foldersBody")}</p>
            <ul className="mt-4 max-h-64 space-y-1 overflow-auto" data-testid="onboard-folders">
              {SPECIALS.filter((spec) => !candidates.some((c) => c.special === spec.id)).map((spec) => (
                <li key={spec.id} className="flex items-center justify-between gap-2 px-2 py-1.5 text-[13px]">
                  <span>{t(spec.labelKey)}</span>
                  <button type="button" disabled={choosing} onClick={() => void chooseFolder(spec)}
                    aria-label={`${t("files.requestAccess")} (${t(spec.labelKey)})`}
                    className="rounded-md bg-zinc-100 px-2 py-1 text-[12px] disabled:opacity-50 dark:bg-zinc-800">
                    {t("files.requestAccess")}
                  </button>
                </li>
              ))}
              {candidates.map((c) => (
                <li key={c.path} data-testid="onboard-candidate">
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-2 hover:bg-zinc-50 dark:hover:bg-zinc-800/60">
                    <input
                      type="checkbox"
                      checked={c.selected}
                      onChange={(e) =>
                        setCandidates((list) =>
                          list.map((x) =>
                            x.path === c.path ? { ...x, selected: e.target.checked } : x
                          )
                        )
                      }
                      className="mt-1"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] font-medium">{c.label}</span>
                      <span title={c.path} className="block truncate text-[11px] text-zinc-400">{displayPath(c.path)}</span>
                      {c.counts ? (
                        <span className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[11px] tabular-nums text-zinc-500"
                          aria-label={t("onboard.counts", {
                            photos: c.counts.image + c.counts.screenshot,
                            docs: c.counts.pdf + c.counts.doc,
                            media: c.counts.audio + c.counts.video,
                            eta: Math.max(1, Math.round(c.counts.etaSec / 60)),
                          })} role="img">
                          <span className="inline-flex items-center gap-1"><Images size={13} />{c.counts.image + c.counts.screenshot}</span>
                          <span className="inline-flex items-center gap-1"><FileText size={13} />{c.counts.pdf + c.counts.doc}</span>
                          <span className="inline-flex items-center gap-1"><AudioLines size={13} />{c.counts.audio + c.counts.video}</span>
                          <span className="inline-flex items-center gap-1"><Clock3 size={13} />~{Math.max(1, Math.round(c.counts.etaSec / 60))}m</span>
                        </span>
                      ) : null}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
            <button
              type="button"
              disabled={choosing}
              onClick={() => void chooseFolder()}
              onDragOver={(e) => {
                e.preventDefault();
                e.dataTransfer.dropEffect = "copy";
              }}
              onDrop={(e) => {
                e.preventDefault();
                const folder = folderFromFiles(filesFromDrop(e.dataTransfer));
                if (folder && !choosing) {
                  rememberWebFolder(folder);
                  setChoosing(true);
                  void addFolder(folder.path, folder.name, folder.files).finally(() => setChoosing(false));
                }
              }}
              data-testid="onboard-extra-folder"
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-zinc-300 px-3 py-3 text-[12px] text-zinc-500 hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800"
            >
              <FolderPlus size={14} />
              {t("onboard.extraFolder")}
            </button>
            <div className="mt-6 flex justify-between">
              <button type="button" onClick={() => setStep(1)} className="text-[13px] text-zinc-500">
                {t("common.back")}
              </button>
              <button
                type="button"
                disabled={choosing}
                onClick={() => setStep(3)}
                className="flex items-center gap-2 rounded-full bg-zinc-900 px-4 py-2 text-[13px] font-medium text-white dark:bg-white dark:text-zinc-900"
              >
                {t("onboard.continue")} <ArrowRight size={15} aria-hidden="true" />
              </button>
            </div>
          </>
        ) : null}
        {step === 3 ? (
          <>
            <h1 id="onboarding-title" className="mt-4 text-[18px] font-medium tracking-tight">{t("onboard.prefsTitle")}</h1>
            {isElectron ? (
              <label className="mt-4 flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  checked={launchAtLogin}
                  onChange={(e) => setLaunchAtLogin(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <span className="block text-[13px]">{t("onboard.launchAtLogin")}</span>
                  <span className="block text-[11px] text-zinc-400">{t("onboard.launchBody")}</span>
                </span>
              </label>
            ) : null}
            <label className="mt-3 flex cursor-pointer items-start gap-2.5">
              <input
                type="checkbox"
                checked={indexOnBattery}
                onChange={(e) => setIndexOnBattery(e.target.checked)}
                className="mt-0.5"
              />
              <span>
                <span className="block text-[13px]">{t("onboard.indexOnBattery")}</span>
                <span className="block text-[11px] text-zinc-400">{t("onboard.batteryBody")}</span>
              </span>
            </label>
            <div className="mt-6 flex justify-between">
              <button type="button" onClick={() => setStep(2)} className="text-[13px] text-zinc-500">
                {t("common.back")}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void finish()}
                className="rounded-full bg-zinc-900 px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50 dark:bg-white dark:text-zinc-900"
              >
                {t("onboard.start")}
              </button>
            </div>
          </>
        ) : null}
        {step === 4 ? (
          <>
            <h1 id="onboarding-title" className="mt-4 text-[18px] font-medium tracking-tight">{t("onboard.doneTitle")}</h1>
            <p className="mt-2 text-[13px] leading-relaxed text-zinc-500">{t("onboard.doneBody")}</p>
            <button
              type="button"
              onClick={onDone}
              className="mt-6 rounded-full bg-zinc-900 px-4 py-2 text-[13px] font-medium text-white dark:bg-white dark:text-zinc-900"
            >
              {t("common.close")}
            </button>
          </>
        ) : null}
        {model.status !== "ready" && (
          <div className="mt-4 text-[12px] text-zinc-500">
            {model.status === "error" ? t("index.modelError") : model.status === "downloading"
              ? model.indeterminate ? t("index.modelBusy") : t("index.model", { percent: Math.round(model.percent) })
              : t("index.modelLoad")}
          </div>
        )}
      </div>
  );

  if (standalone) {
    return <div className="flex flex-1 flex-col items-center justify-center px-6 py-10">{content}</div>;
  }
  return (
    <dialog ref={dialogRef} aria-labelledby="onboarding-title" onCancel={(event) => event.preventDefault()}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100%-2rem))] overflow-y-auto rounded-2xl border border-zinc-200 bg-white p-6 text-zinc-900 shadow-xl backdrop:bg-black/25 backdrop:backdrop-blur-md dark:border-zinc-800 dark:bg-zinc-900 dark:text-zinc-100">
      {content}
    </dialog>
  );
}
