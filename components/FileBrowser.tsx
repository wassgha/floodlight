"use client";

import { useEffect, useMemo, useState } from "react";
import {
  ChevronRight,
  FolderOpen,
  Grid2x2,
  List as ListIcon,
  Search,
  FolderUp,
  X,
} from "lucide-react";
import DesktopAppBanner from "./DesktopAppBanner";
import FileKindIcon, { kindTint } from "./FileKindIcon";
import FilePreview from "./FilePreview";
import { LogoGlyph } from "./LogoMark";
import SearchPalette from "./SearchPalette";
import SettingsMenu from "./SettingsMenu";
import OnboardingWizard from "./OnboardingWizard";
import IndexProgress from "./IndexProgress";
import { DriveIndexRing, driveProgressForPath, isModelDownloading } from "./IndexRing";
import { useI18n } from "./I18nProvider";
import { indexClient } from "@/lib/index/client";
import { useIndexStatus } from "@/lib/index/use-index";
import { subscribeWebFolder } from "@/lib/files/web-folder";
import { getFileSource } from "@/lib/files/source";
import type { DriveProgress, DriveRow, SearchHit } from "@/lib/engine/types";
import { useWindowChrome } from "@/hooks/useWindowChrome";
import { formatBytes, kindLabelKey } from "@/lib/files/kinds";
import { formatRelativeTime, type Translate } from "@/lib/i18n";
import { isElectron } from "@/lib/platform";
import { canPickFolder, useAppStore } from "@/lib/store";
import { isTypingTarget, modifierSymbol } from "@/lib/keyboard";
import type { FileEntry, SpecialFolder } from "@/lib/files/types";
import type { MenuCommand } from "@/types/floodlight-desktop";

const LOCATION_KEYS: Record<SpecialFolder, "files.home" | "files.desktop" | "files.documents" | "files.downloads" | "files.pictures" | "files.videos" | "files.music"> = {
  home: "files.home",
  desktop: "files.desktop",
  documents: "files.documents",
  downloads: "files.downloads",
  pictures: "files.pictures",
  videos: "files.videos",
  music: "files.music",
};

function crumbParts(path: string): string[] {
  return path.replace(/\\/g, "/").split("/").filter(Boolean);
}

export default function FileBrowser() {
  const { t, locale } = useI18n();
  const chrome = useWindowChrome();
  const store = useAppStore();
  const pickerOk = canPickFolder();
  const index = useIndexStatus();
  const [inlineQuery, setInlineQuery] = useState("");
  const [onboardingNeeded, setOnboardingNeeded] = useState(false);
  const [searchHits, setSearchHits] = useState<SearchHit[]>([]);
  const folderLabel = store.path
    ? store.path.split(/[/\\]/).filter(Boolean).at(-1) ?? store.path
    : null;

  useEffect(() => {
    const desktop = window.floodlightDesktop;
    if (desktop) {
      window.floodlightOpenFolderPicker = () => {
        void store.pickFolder();
      };
    }
    const finishOnboard = () => {
      setOnboardingNeeded(false);
      void indexClient.listDrives().then((rows) => {
        const drives = rows as DriveRow[];
        const first = drives[0];
        if (first) void store.openPath(first.path, first.label);
        else void store.boot();
      });
    };
    const unsub = desktop?.onMenuCommand((command: MenuCommand) => {
      if (command.type === "open-path") void store.openPath(command.path);
      if (command.type === "clear-recents") store.clearRecents();
      if (command.type === "toggle-search") {
        if (desktop?.showSearch) desktop.showSearch();
        else store.setSearchOpen(true);
      }
      if (command.type === "onboard-done") finishOnboard();
    });
    let cancelled = false;
    void (async () => {
      let needed = false;
      for (let i = 0; i < 25; i++) {
        try {
          needed = await indexClient.needsOnboarding();
          break;
        } catch {
          if (i === 24) {
            needed = Boolean(window.floodlightDesktop);
          } else {
            await new Promise((r) => setTimeout(r, 200));
          }
        }
      }
      if (cancelled) return;
      if (needed) {
        setOnboardingNeeded(true);
        await store.boot({ openFolder: false });
        desktop?.openOnboard();
        return;
      }
      await store.boot();
    })();
    return () => {
      cancelled = true;
      unsub?.();
      delete window.floodlightOpenFolderPicker;
    };
    // boot once on mount
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (onboardingNeeded && !store.path) return;
    return subscribeWebFolder((folder) => {
      setOnboardingNeeded(false);
      void indexClient.ingestFolder(folder);
      void store.openPath(folder.path, folder.name);
    });
  }, [onboardingNeeded, store, store.path]);

  useEffect(() => {
    if (isElectron) return;
    const onKey = (event: KeyboardEvent) => {
      if (isTypingTarget(event.target)) {
        if (event.key === "Escape") store.setSearchOpen(false);
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.key.toLowerCase() === "k") {
        event.preventDefault();
        store.setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [store]);

  useEffect(() => {
    const trimmed = inlineQuery.trim();
    if (!trimmed) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const next = await indexClient.search(trimmed, {
            limit: 60,
            pathPrefix: store.path,
          });
          if (!cancelled) setSearchHits(next);
        } catch {
          if (!cancelled) setSearchHits([]);
        }
      })();
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [inlineQuery, store.path]);

  const visible = useMemo(() => {
    if (inlineQuery.trim()) return searchHits.map(hitToEntry);
    return store.entries;
  }, [inlineQuery, searchHits, store.entries]);

  const crumbs = store.path ? crumbParts(store.path) : [];
  const modelDownloading = isModelDownloading(index);

  async function openHit(hit: SearchHit | FileEntry, loc?: number | null) {
    if (loc != null && window.floodlightDesktop?.openAt) {
      await window.floodlightDesktop.openAt(hit.path, loc);
      return;
    }
    if ("isDirectory" in hit) {
      await store.openEntry(hit);
      return;
    }
    await getFileSource()?.open(hit.path);
  }

  async function revealHit(hit: SearchHit | FileEntry) {
    if ("isDirectory" in hit) {
      await store.revealEntry(hit);
      return;
    }
    await getFileSource()?.reveal(hit.path);
  }

  return (
    <div className="flex h-dvh flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <DesktopAppBanner />
      <header
        className={`flex h-12 shrink-0 items-center gap-3 border-b border-zinc-200/80 bg-white/80 px-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/80 ${
          chrome.draggable ? "app-drag" : ""
        } ${chrome.trafficLights ? "pl-[5.25rem]" : ""}`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <LogoGlyph size={22} className="app-no-drag shrink-0 text-zinc-800 dark:text-zinc-100" />
          <span className="hidden text-[13px] font-medium tracking-tight sm:inline">
            {t("app.name")}
          </span>
          {crumbs.length > 0 ? (
            <nav
              className="app-no-drag ml-2 hidden min-w-0 items-center gap-1 overflow-hidden text-[12px] text-zinc-500 md:flex"
              aria-label={t("files.name")}
            >
              {crumbs.slice(-4).map((part, i, arr) => (
                <span key={`${part}-${i}`} className="flex min-w-0 items-center gap-1">
                  {i > 0 ? <ChevronRight size={12} className="shrink-0 opacity-50" /> : null}
                  <span className={i === arr.length - 1 ? "truncate font-medium text-zinc-700 dark:text-zinc-200" : "truncate"}>
                    {part}
                  </span>
                </span>
              ))}
            </nav>
          ) : null}
        </div>
        <div className="app-no-drag flex items-center gap-1">
          <button
            type="button"
            onClick={() => void store.pickFolder()}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 md:hidden dark:hover:bg-zinc-800"
            title={t("files.chooseFolder")}
            aria-label={t("files.chooseFolder")}
          >
            <FolderOpen size={16} />
          </button>
          <button
            type="button"
            onClick={() => {
              if (isElectron) window.floodlightDesktop?.showSearch();
              else store.setSearchOpen(true);
            }}
            aria-label={t("common.search")}
            title={t("common.search")}
            className="flex h-8 items-center gap-2 rounded-lg border border-zinc-200 px-2 text-[12px] text-zinc-500 transition hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800 sm:px-2.5"
          >
            <Search size={13} />
            <span className="hidden sm:inline">{t("common.search")}</span>
            <kbd className="hidden rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-400 sm:inline dark:bg-zinc-800">
              {modifierSymbol()}K
            </kbd>
          </button>
          <SettingsMenu />
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside
          className={`w-[15.5rem] shrink-0 flex-col border-r border-zinc-200/80 bg-white/60 dark:border-zinc-800 dark:bg-zinc-950/40 ${
            onboardingNeeded && !isElectron ? "hidden" : "hidden md:flex"
          }`}
        >
          <div className="px-3 pt-4 pb-2 text-[11px] font-medium tracking-wide text-zinc-400">
            {t("files.locations")}
          </div>
          <div className="flex flex-col gap-0.5 px-2">
            {store.locations.map((loc) => (
              <button
                key={loc.id}
                type="button"
                onClick={() => void store.openPath(loc.path, t(LOCATION_KEYS[loc.id]))}
                className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] ${
                  store.path === loc.path
                    ? "bg-zinc-200/70 font-medium dark:bg-zinc-800"
                    : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
                }`}
              >
                <FileKindIcon kind="folder" size={15} className={kindTint("folder")} />
                <span className="min-w-0 flex-1 truncate">{t(LOCATION_KEYS[loc.id])}</span>
                <DriveIndexRing
                  progress={driveProgressForPath(loc.path, index.drives)}
                  waiting={
                    modelDownloading &&
                    index.drives.some((d) => d.path === loc.path)
                  }
                />
              </button>
            ))}
            <button
              type="button"
              onClick={() => void store.pickFolder()}
              className="mt-1 flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
            >
              <FolderOpen size={15} />
              {t("files.chooseFolder")}
            </button>
          </div>
          {store.recents.length > 0 || index.drives.length > 0 ? (
            <div className="mt-4 px-2">
              <div className="px-1 pb-2 text-[11px] font-medium tracking-wide text-zinc-400">
                {t("files.openFolder")}
              </div>
              {store.recents.slice(0, 6).map((recent) => (
                <button
                  key={recent.id}
                  type="button"
                  onClick={() => void store.openPath(recent.id, recent.name)}
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] ${
                    store.path === recent.id
                      ? "bg-zinc-200/70 font-medium dark:bg-zinc-800"
                      : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
                  }`}
                >
                  <FileKindIcon kind="folder" size={15} className={kindTint("folder")} />
                  <span className="min-w-0 flex-1 truncate">{recent.name}</span>
                  <DriveIndexRing
                    progress={driveProgressForPath(recent.id, index.drives)}
                    waiting={
                      modelDownloading &&
                      index.drives.some((d) => d.path === recent.id)
                    }
                  />
                </button>
              ))}
              {index.drives
                .filter((d) => d.path && !store.recents.some((r) => r.id === d.path))
                .map((d) => (
                  <button
                    key={`drive-${d.driveId}`}
                    type="button"
                    onClick={() => void store.openPath(d.path, d.label)}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] ${
                      store.path === d.path
                        ? "bg-zinc-200/70 font-medium dark:bg-zinc-800"
                        : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
                    }`}
                  >
                    <FileKindIcon kind="folder" size={15} className={kindTint("folder")} />
                    <span className="min-w-0 flex-1 truncate">{d.label}</span>
                    <DriveIndexRing progress={d} waiting={modelDownloading} />
                  </button>
                ))}
            </div>
          ) : null}
          <IndexProgress />
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-zinc-200/70 px-4 py-2 dark:border-zinc-800">
            <button
              type="button"
              onClick={() => void store.goUp()}
              disabled={!store.path}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-100 disabled:opacity-40 dark:hover:bg-zinc-800"
              title={t("files.up")}
              aria-label={t("files.up")}
            >
              <FolderUp size={16} />
            </button>
            <div className="relative min-w-0 flex-1">
              <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-zinc-400" />
              <input
                value={inlineQuery}
                onChange={(e) => setInlineQuery(e.target.value)}
                placeholder={t("search.placeholder")}
                className="h-8 w-full rounded-lg border border-zinc-200 bg-white pr-[7.5rem] pl-8 text-[13px] outline-none focus:border-zinc-400 dark:border-zinc-700 dark:bg-zinc-900"
              />
              {folderLabel ? (
                <button
                  type="button"
                  onClick={() => store.clearFolder()}
                  title={t("search.clearFolder")}
                  className="absolute top-1/2 right-1 flex max-w-[7rem] -translate-y-1/2 items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] text-zinc-600 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300 dark:hover:bg-zinc-700"
                >
                  <span className="truncate">{t("search.inFolder", { folder: folderLabel })}</span>
                  <X size={10} className="shrink-0 opacity-70" />
                </button>
              ) : (
                <span className="absolute top-1/2 right-2 -translate-y-1/2 text-[10px] text-zinc-400">
                  {t("search.everywhere")}
                </span>
              )}
            </div>
            <div className="flex rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800">
              <button
                type="button"
                onClick={() => store.setView("list")}
                className={`flex h-7 w-7 items-center justify-center rounded-md ${
                  store.view === "list" ? "bg-white shadow-sm dark:bg-zinc-700" : "text-zinc-400"
                }`}
                aria-label={t("files.list")}
              >
                <ListIcon size={14} />
              </button>
              <button
                type="button"
                onClick={() => store.setView("grid")}
                className={`flex h-7 w-7 items-center justify-center rounded-md ${
                  store.view === "grid" ? "bg-white shadow-sm dark:bg-zinc-700" : "text-zinc-400"
                }`}
                aria-label={t("files.grid")}
              >
                <Grid2x2 size={14} />
              </button>
            </div>
          </div>

          {store.error ? (
            <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[12px] text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100">
              <span>{t(store.error)}</span>
              <button
                type="button"
                onClick={() => void store.pickFolder()}
                className="shrink-0 font-medium underline"
              >
                {t("files.chooseFolder")}
              </button>
            </div>
          ) : null}
          {store.needsGrant ? (
            <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white px-3 py-2 text-[12px] text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-300">
              <span>{t("files.grantAccess")}</span>
              <button
                type="button"
                onClick={() => void store.pickFolder()}
                className="shrink-0 font-medium underline"
              >
                {t("files.chooseFolder")}
              </button>
            </div>
          ) : null}

          {onboardingNeeded && isElectron ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6">
              <p className="text-[15px] font-medium">{t("onboard.welcomeTitle")}</p>
              <p className="max-w-sm text-center text-[13px] leading-relaxed text-zinc-500">
                {t("onboard.welcomeBody")}
              </p>
              <button
                type="button"
                onClick={() => window.floodlightDesktop?.openOnboard()}
                className="rounded-full bg-zinc-900 px-4 py-2 text-[13px] font-medium text-white dark:bg-white dark:text-zinc-900"
              >
                {t("onboard.continue")}
              </button>
            </div>
          ) : onboardingNeeded ? (
            <OnboardingWizard
              onDone={() => {
                setOnboardingNeeded(false);
                void indexClient.listDrives().then((rows) => {
                  const drives = rows as DriveRow[];
                  const first = drives[0];
                  if (first) void store.openPath(first.path, first.label);
                  else void store.boot();
                });
              }}
            />
          ) : inlineQuery.trim() && visible.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-[13px] text-zinc-400">
              {t("search.noResults")}
            </div>
          ) : inlineQuery.trim() ? (
            store.view === "grid" ? (
              <Grid
                entries={visible}
                drives={index.drives}
                waiting={modelDownloading}
                onOpen={(e) => void store.openEntry(e)}
              />
            ) : (
              <List
                entries={visible}
                drives={index.drives}
                waiting={modelDownloading}
                onOpen={(e) => void store.openEntry(e)}
                locale={locale}
                t={t}
              />
            )
          ) : !store.path ? (
            <EmptyState
              pickerOk={pickerOk}
              onPick={() => void store.pickFolder()}
            />
          ) : store.loading ? (
            <div className="flex flex-1 items-center justify-center text-zinc-400">
              {t("common.loading")}
            </div>
          ) : visible.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-[13px] text-zinc-400">
              {inlineQuery ? t("search.noResults") : t("files.emptyFolder")}
            </div>
          ) : store.view === "grid" ? (
            <Grid
              entries={visible}
              drives={index.drives}
              waiting={modelDownloading}
              onOpen={(e) => void store.openEntry(e)}
            />
          ) : (
            <List
              entries={visible}
              drives={index.drives}
              waiting={modelDownloading}
              onOpen={(e) => void store.openEntry(e)}
              locale={locale}
              t={t}
            />
          )}

          <footer className="flex h-9 shrink-0 items-center justify-between border-t border-zinc-200/70 px-4 text-[11px] text-zinc-400 dark:border-zinc-800">
            <span>
              {visible.length === 1
                ? t("files.items", { count: 1 })
                : t("files.itemsPlural", { count: visible.length })}
            </span>
            {isElectron ? (
              <span>{t("search.shortcutHint", { mod: modifierSymbol() })}</span>
            ) : null}
          </footer>
        </main>
      </div>

      {!isElectron && store.searchOpen ? (
        <div className="fixed inset-0 z-50 flex items-start justify-center bg-zinc-950/40 px-4 pt-[12vh] backdrop-blur-sm dark:bg-black/50">
          <button
            type="button"
            className="absolute inset-0 cursor-default"
            aria-label={t("common.close")}
            onClick={() => store.setSearchOpen(false)}
          />
          <div className="relative z-10 w-full max-w-[44rem]">
            <SearchPalette
              items={store.entries}
              autoFocus
              overlay
              folderPath={store.path}
              folderLabel={folderLabel}
              onEscape={() => store.setSearchOpen(false)}
              onOpen={(hit, loc) => {
                store.setSearchOpen(false);
                void openHit(hit, loc);
              }}
              onReveal={(hit) => {
                store.setSearchOpen(false);
                void revealHit(hit);
              }}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function hitToEntry(hit: SearchHit): FileEntry {
  const name = hit.name || hit.path.replace(/\\/g, "/").split("/").pop() || hit.path;
  const dot = name.lastIndexOf(".");
  return {
    name,
    path: hit.path,
    isDirectory: hit.kind === "folder",
    size: hit.size ?? 0,
    mtime: hit.mtime ?? 0,
    extension: dot > 0 ? name.slice(dot + 1).toLowerCase() : "",
    kind: hit.kind,
  };
}

function EmptyState({
  pickerOk,
  onPick,
}: {
  pickerOk: boolean;
  onPick: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-4 px-6 text-center">
      <LogoGlyph size={56} className="text-zinc-300 dark:text-zinc-600" />
      <div className="max-w-md">
        <h1 className="text-[17px] font-medium tracking-tight">{t("app.name")}</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-zinc-500">
          {pickerOk ? t("files.webPrompt") : t("files.unsupportedHelp")}
        </p>
      </div>
      {pickerOk ? (
        <button
          type="button"
          onClick={onPick}
          className="rounded-full bg-zinc-900 px-4 py-2 text-[13px] font-medium text-white dark:bg-white dark:text-zinc-900"
        >
          {t("files.chooseFolder")}
        </button>
      ) : null}
    </div>
  );
}

function List({
  entries,
  drives,
  waiting = false,
  onOpen,
  locale,
  t,
}: {
  entries: FileEntry[];
  drives: DriveProgress[];
  waiting?: boolean;
  onOpen: (entry: FileEntry) => void;
  locale: string;
  t: Translate;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-auto scrollbar-thin">
      <table className="w-full text-left text-[13px]">
        <thead className="sticky top-0 bg-zinc-50 text-[11px] font-medium tracking-wide text-zinc-400 dark:bg-zinc-950">
          <tr>
            <th className="px-4 py-2 font-medium">{t("files.name")}</th>
            <th className="w-32 px-4 py-2 font-medium">{t("files.kind")}</th>
            <th className="w-28 px-4 py-2 font-medium">{t("files.size")}</th>
            <th className="w-36 px-4 py-2 font-medium">{t("files.modified")}</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr
              key={entry.path}
              onDoubleClick={() => onOpen(entry)}
              onClick={() => onOpen(entry)}
              className="cursor-pointer border-t border-zinc-100 hover:bg-white dark:border-zinc-800/80 dark:hover:bg-zinc-900"
            >
              <td className="flex items-center gap-2.5 px-4 py-2">
                {entry.isDirectory ? (
                  <FileKindIcon kind="folder" size={16} className={kindTint("folder")} />
                ) : (
                  <FilePreview
                    path={entry.path}
                    kind={entry.kind}
                    size={16}
                    className="h-8 w-8 rounded object-cover"
                  />
                )}
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                {entry.isDirectory ? (
                  <DriveIndexRing
                    progress={driveProgressForPath(entry.path, drives)}
                    waiting={
                      waiting && drives.some((d) => d.path === entry.path)
                    }
                  />
                ) : null}
              </td>
              <td className="px-4 py-2 text-zinc-500">{t(kindLabelKey(entry.kind))}</td>
              <td className="px-4 py-2 text-zinc-500">
                {entry.isDirectory ? "—" : formatBytes(entry.size)}
              </td>
              <td className="px-4 py-2 text-zinc-500">
                {entry.mtime
                  ? formatRelativeTime(locale as never, entry.mtime)
                  : "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Grid({
  entries,
  drives,
  waiting = false,
  onOpen,
}: {
  entries: FileEntry[];
  drives: DriveProgress[];
  waiting?: boolean;
  onOpen: (entry: FileEntry) => void;
}) {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] content-start gap-3 overflow-auto p-4 scrollbar-thin">
      {entries.map((entry) => (
        <button
          key={entry.path}
          type="button"
          onClick={() => onOpen(entry)}
          className="flex flex-col items-center gap-2 rounded-xl p-3 text-center hover:bg-white dark:hover:bg-zinc-900"
        >
          {entry.isDirectory ? (
            <FileKindIcon kind="folder" size={32} className={kindTint("folder")} />
          ) : (
            <FilePreview
              path={entry.path}
              kind={entry.kind}
              size={32}
              className="h-16 w-16 rounded-lg object-cover"
            />
          )}
          <span className="flex w-full items-start justify-center gap-1">
            <span className="line-clamp-2 min-w-0 text-[12px] leading-snug">{entry.name}</span>
            {entry.isDirectory ? (
              <DriveIndexRing
                progress={driveProgressForPath(entry.path, drives)}
                waiting={waiting && drives.some((d) => d.path === entry.path)}
                size={14}
              />
            ) : null}
          </span>
        </button>
      ))}
    </div>
  );
}
