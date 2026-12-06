"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Plus,
  Grid2x2,
  List as ListIcon,
  Search,
  Star,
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
import UnmountButton from "./UnmountButton";
import { DriveIndexRing, driveProgressForPath } from "./IndexRing";
import { useI18n } from "./I18nProvider";
import { indexClient } from "@/lib/index/client";
import { useIndexStatus } from "@/lib/index/use-index";
import { folderBreadcrumbs, folderContains } from "@/lib/files/breadcrumbs";
import { getFileSource } from "@/lib/files/source";
import type { DriveProgress, DriveRow, ModelProgress, SearchHit } from "@/lib/engine/types";
import { useWindowChrome } from "@/hooks/useWindowChrome";
import { formatBytes, kindLabelKey } from "@/lib/files/kinds";
import { formatRelativeTime, type Translate } from "@/lib/i18n";
import { isElectron } from "@/lib/platform";
import { canPickFolder, useAppStore } from "@/lib/store";
import SearchShortcut from "./SearchShortcut";
import { isTypingTarget } from "@/lib/keyboard";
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

const WEB_ONBOARDING_KEY = "floodlight.onboarding";

function rememberWebOnboarding(needed: boolean) {
  try {
    localStorage.setItem(WEB_ONBOARDING_KEY, needed ? "pending" : "complete");
  } catch { /* The index still records completion when storage is unavailable. */ }
}

const WEB_PRESETS = [
  ["desktop", "Desktop"], ["documents", "Documents"], ["downloads", "Downloads"],
  ["pictures", "Pictures"], ["videos", "Movies"], ["music", "Music"],
] as const;

const NAV_BUTTON =
  "flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-zinc-500 enabled:hover:bg-zinc-100 disabled:opacity-40 dark:enabled:hover:bg-zinc-800";

export default function FileBrowser() {
  const { t, locale } = useI18n();
  const chrome = useWindowChrome();
  const store = useAppStore();
  const pickerOk = canPickFolder();
  const index = useIndexStatus();
  const completedWebOnboarding = useRef(false);
  const [onboardingNeeded, setOnboardingNeeded] = useState(false);
  const [webFavorites, setWebFavorites] = useState<string[]>(() => {
    if (isElectron || typeof window === "undefined") return [];
    try {
      const saved: unknown = JSON.parse(localStorage.getItem("floodlight.favorite-folders") ?? "[]");
      if (Array.isArray(saved)) return saved.filter((p): p is string => typeof p === "string");
    } catch { /* Storage may be unavailable in private browsing. */ }
    return [];
  });

  function toggleFavorite(folder: string) {
    const next = webFavorites.includes(folder)
      ? webFavorites.filter((p) => p !== folder)
      : [...webFavorites, folder];
    setWebFavorites(next);
    try { localStorage.setItem("floodlight.favorite-folders", JSON.stringify(next)); } catch { /* Session only. */ }
  }

  const breadcrumbNav = useRef<HTMLElement>(null);
  const { openPath, path, setSearchOpen } = store;

  useEffect(() => {
    const nav = breadcrumbNav.current;
    if (nav) nav.scrollLeft = nav.scrollWidth;
  }, [path]);
  const folderLabel = path
    ? path.split(/[/\\]/).filter(Boolean).at(-1) ?? store.volumeName ?? path
    : null;

  useEffect(() => {
    window.floodlightDesktop?.setSearchFolder?.(path && folderLabel ? { path, label: folderLabel } : null);
  }, [path, folderLabel]);

  useEffect(() => {
    const desktop = window.floodlightDesktop;
    if (desktop) {
      window.floodlightOpenFolderPicker = () => {
        void store.pickFolder();
      };
    }
    let finishedHere = false;
    const finishOnboard = () => {
      finishedHere = true;
      setOnboardingNeeded(false);
      void (async () => {
        await store.boot({ openFolder: false });
        const rows = await indexClient.listDrives();
        const drives = rows as DriveRow[];
        const first = drives[0];
        if (first) void store.openPath(first.path, first.label);
        else if (!useAppStore.getState().path) void store.boot();
      })();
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
    let checked = false;
    if (!desktop) {
      // Read the cheap startup hint before waiting for the search worker.
      // Existing installations without a hint migrate from the engine below.
      void (async () => {
        try {
          const hint = localStorage.getItem(WEB_ONBOARDING_KEY);
          const fresh = hint === null && typeof indexedDB.databases === "function" &&
            (await indexedDB.databases()).every((db) => db.name === "floodlight-idb-probe");
          if ((hint === "pending" || fresh) && !cancelled && !checked && !completedWebOnboarding.current) {
            setOnboardingNeeded(true);
          }
        } catch { /* Use the engine check below. */ }
      })();
    }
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
      checked = true;
      if (cancelled || finishedHere || completedWebOnboarding.current) return;
      if (!desktop) {
        rememberWebOnboarding(needed);
        setOnboardingNeeded(needed);
      }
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
    if (isElectron) return;
    const onKey = (event: KeyboardEvent) => {
      if (onboardingNeeded || isTypingTarget(event.target)) return;
      const mod = event.metaKey || event.ctrlKey;
      if (mod && event.shiftKey && !event.altKey && event.code === "Space") {
        event.preventDefault();
        setSearchOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onboardingNeeded, setSearchOpen]);

  const visible = store.entries;
  const crumbs = path ? folderBreadcrumbs(path, store.volumeName) : [];
  const isFavorite = path !== null && webFavorites.includes(path);
  const favoriteLabel = t(isFavorite ? "files.removeFavorite" : "files.addFavorite");
  const findPreset = (folder: string) => WEB_PRESETS.find(([id, name]) =>
    folder === name || folder === t(LOCATION_KEYS[id]) || (id === "videos" && folder === "Videos"));
  const favorites = isElectron
    ? store.locations.map((loc) => ({ ...loc, label: t(LOCATION_KEYS[loc.id]) }))
    : (store.ready ? webFavorites : []).filter((folder) => !findPreset(folder)).map((path) => ({ id: path, path, label: path.split("/").at(-1) || path }));
  const mounted = index.drives.filter((drive) => drive.enabled !== false && drive.path);
  const coveringMount = path && mounted
    .filter((drive) => folderContains(drive.path, path))
    .sort((a, b) => b.path.length - a.path.length)[0];
  const retryAccess = () => void store.retryFolderAccess(!isElectron && store.accessPath ? findPreset(store.accessPath.split("/")[0])?.[0] : undefined);
  const showGrantBar = Boolean(path && store.accessPath === path);
  const showMountPrompt = Boolean(path && index.ready && !store.loading && !store.needsGrant && !coveringMount);
  async function openHit(hit: SearchHit | FileEntry, loc?: number | null) {
    if (loc != null && hit.kind !== "pdf" && window.floodlightDesktop?.openAt) {
      await window.floodlightDesktop.openAt(hit.path, loc);
      return;
    }
    if ("isDirectory" in hit) {
      await store.openEntry(hit);
      return;
    }
    await getFileSource()?.open(hit.path, hit.kind === "pdf" ? loc ?? undefined : undefined);
  }

  return (
    <div className="flex h-dvh flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <DesktopAppBanner />
      <div className="relative flex min-h-0 flex-1 flex-col">
      <header
        className={`flex h-12 shrink-0 items-center gap-3 border-b border-zinc-200/80 bg-white/80 px-3 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/80 ${
          chrome.draggable ? "app-drag" : ""
        } ${chrome.trafficLights ? "pl-[5.875rem]" : ""}`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span role="img" aria-label={t("app.name")} className="shrink-0">
            <LogoGlyph size={18} className="text-zinc-800 dark:text-zinc-100" />
          </span>
          <div className="app-no-drag ml-1 flex shrink-0 items-center">
            <button
              type="button"
              onClick={() => void store.moveHistory(-1)}
              disabled={store.loading || store.historyIndex <= 0}
              className={NAV_BUTTON}
              title={t("common.back")}
              aria-label={t("common.back")}
            >
              <ChevronLeft size={17} />
            </button>
            <button
              type="button"
              onClick={() => void store.moveHistory(1)}
              disabled={store.loading || store.historyIndex >= store.history.length - 1}
              className={NAV_BUTTON}
              title={t("files.forward")}
              aria-label={t("files.forward")}
            >
              <ChevronRight size={17} />
            </button>
          </div>
          {crumbs.length > 0 ? (
            <nav
              ref={breadcrumbNav}
              className="app-no-drag flex min-w-0 items-center gap-1 overflow-x-auto [scrollbar-width:none] text-[12px] text-zinc-500"
              aria-label={t("files.path")}
            >
              {crumbs.map((crumb, i) => (
                <span key={crumb.path} className="flex shrink-0 items-center gap-1">
                  {i > 0 ? <ChevronRight size={12} className="opacity-50" aria-hidden="true" /> : null}
                  {i === crumbs.length - 1 ? (
                    <span aria-current="location" className="px-1 font-medium text-zinc-700 dark:text-zinc-200">
                      {crumb.label}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="rounded px-1 py-1 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100"
                      onClick={() => void store.openPath(crumb.path, crumb.label)}
                    >
                      {crumb.label}
                    </button>
                  )}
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
            title={t("settings.addDrive")}
            aria-label={t("settings.addDrive")}
          >
            <FolderOpen size={16} />
          </button>
          <button
            type="button"
            onClick={() => {
              if (isElectron) window.floodlightDesktop?.showSearch(true);
              else store.setSearchOpen(true);
            }}
            aria-label={t("common.search")}
            title={t("common.search")}
            className="flex h-8 items-center gap-2 rounded-lg border border-zinc-200 px-2 text-[12px] text-zinc-500 transition hover:bg-zinc-50 dark:border-zinc-700 dark:hover:bg-zinc-800 sm:px-2.5"
          >
            <Search size={13} />
            <span className="hidden sm:inline">{t("common.search")}</span>
            <SearchShortcut className="max-lg:hidden" />
          </button>
          <SettingsMenu />
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside
          className={`w-48 shrink-0 flex-col border-r border-zinc-200/80 bg-white/60 lg:w-[15.5rem] dark:border-zinc-800 dark:bg-zinc-950/40 ${
            isElectron ? "flex" : "hidden md:flex"
          }`}
        >
          <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
            <section>
              <h2 className="px-1 pt-4 pb-2 text-[11px] font-medium tracking-wide text-zinc-400">
                {t("files.locations")}
              </h2>
              <div className="flex flex-col gap-0.5">
                {store.ready && !isElectron && WEB_PRESETS.map(([id, name]) => {
                  const label = t(LOCATION_KEYS[id]);
                  const names = [name, label, ...(id === "videos" ? ["Videos"] : [])];
                  const known = [path, ...mounted.map((drive) => drive.path), ...store.recents.map((folder) => folder.id)]
                    .find((folder) => folder && names.includes(folder));
                  return <SidebarFolder key={id} label={label} selected={Boolean(known && path === known)}
                    onClick={() => known ? void openPath(known, label) : void store.pickFolder(false, id)} />;
                })}
                {favorites.map((loc) => (
                  <SidebarFolder key={loc.id} label={loc.label} selected={path === loc.path}
                    onClick={() => void openPath(loc.path, loc.label)} />
                ))}
              </div>
            </section>
            <section>
              <h2 className="px-1 pt-5 pb-2 text-[11px] font-medium tracking-wide text-zinc-400">
                {t("files.mounted")}
              </h2>
              <div className="flex flex-col gap-0.5">
                {!index.ready ? (
                  <div role="status" className="flex flex-col gap-0.5 motion-safe:animate-pulse">
                    <span className="sr-only">{t("common.loading")}</span>
                    {[0, 1].map((row) => (
                      <div key={row} aria-hidden="true" className="flex h-8 items-center gap-2 px-2">
                        <span className="size-4 rounded bg-zinc-200 dark:bg-zinc-800" />
                        <span className="h-3 w-20 rounded bg-zinc-200 dark:bg-zinc-800" />
                      </div>
                    ))}
                  </div>
                ) : mounted.map((drive) => (
                  <SidebarFolder
                    key={drive.driveId}
                    label={drive.label}
                    selected={Boolean(coveringMount && coveringMount.driveId === drive.driveId)}
                    progress={drive}
                    model={index.model}
                    drives={index.drives}
                    onClick={() => void openPath(drive.path, drive.label)}
                  />
                ))}
                <button
                  type="button"
                  onClick={() => void store.pickFolder()}
                  className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[13px] text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
                >
                  <Plus size={15} aria-hidden="true" />
                  {t("settings.addDrive")}
                </button>
              </div>
            </section>
          </div>
          <IndexProgress status={index} />
        </aside>

        <main className="flex min-w-0 flex-1 flex-col">
          <div className="flex items-center justify-end gap-2 border-b border-zinc-200/70 px-4 py-2 dark:border-zinc-800">
            {store.ready && !isElectron && !(path && findPreset(path)) && (
              <button type="button" title={favoriteLabel} aria-label={favoriteLabel} aria-pressed={isFavorite}
                className="flex size-8 items-center justify-center rounded-lg text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
                onClick={async () => {
                  if (path) return toggleFavorite(path);
                  const picked = await getFileSource()?.pickFolder();
                  if (picked?.ok) {
                    if (!webFavorites.includes(picked.path)) toggleFavorite(picked.path);
                    await openPath(picked.path, picked.name);
                  }
                }}>
                <Star size={16} fill={isFavorite ? "currentColor" : "none"} aria-hidden="true" />
              </button>
            )}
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

          {showGrantBar && visible.length > 0 ? (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-red-900/15 bg-red-50 px-4 py-2.5 text-[12px] text-red-900 dark:border-red-800/40 dark:bg-red-950/35 dark:text-red-200">
              <span role="status">{t(store.error ?? "files.grantAccess")}</span>
              <button type="button" onClick={retryAccess}
                className="rounded-md bg-red-100 px-2.5 py-1 font-medium hover:bg-red-200 dark:bg-red-900/60 dark:hover:bg-red-900">
                {t("files.requestAccess")}
              </button>
            </div>
          ) : showMountPrompt && path ? (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-zinc-900/10 dark:border-zinc-100/10 bg-zinc-100 px-4 py-2.5 text-[12px] text-zinc-700 dark:bg-zinc-900 dark:text-zinc-200">
              <span>{t("files.indexPrompt")}</span>
              <button type="button" onClick={() => void store.mountFolder(path, folderLabel ?? undefined)}
                disabled={Boolean(store.mountingPath)}
                className="rounded-md bg-zinc-900 px-2.5 py-1 text-[12px] font-medium text-white disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-900">
                {t("files.indexFolder")}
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
          ) : !store.path ? (
            <EmptyState
              pickerOk={pickerOk}
              onPick={() => void store.pickFolder(false)}
            />
          ) : store.loading ? (
            <div className="flex flex-1 items-center justify-center text-zinc-400">
              {t("common.loading")}
            </div>
          ) : showGrantBar && visible.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
              <FolderOpen size={32} aria-hidden="true" className="text-zinc-400" />
              <p role="status" className="text-[13px] text-zinc-600 dark:text-zinc-300">
                {t(store.error ?? "files.grantAccess")}
              </p>
              <button type="button" onClick={retryAccess}
                className="rounded-md bg-zinc-900 px-3 py-1.5 text-[13px] font-medium text-white dark:bg-white dark:text-zinc-900">
                {t("files.requestAccess")}
              </button>
            </div>
          ) : visible.length === 0 ? (
            <div className="flex flex-1 items-center justify-center text-[13px] text-zinc-400">
              {t("files.emptyFolder")}
            </div>
          ) : store.view === "grid" ? (
            <Grid
              entries={visible}
              drives={index.drives}
              model={index.model}
              onOpen={(e) => void store.openEntry(e)}
            />
          ) : (
            <List
              entries={visible}
              drives={index.drives}
              model={index.model}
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
              <SearchShortcut />
            ) : null}
          </footer>
        </main>
      </div>

      {onboardingNeeded && !isElectron && (
        <OnboardingWizard
          onDone={() => {
            completedWebOnboarding.current = true;
            rememberWebOnboarding(false);
            setOnboardingNeeded(false);
            void store.boot({ openFolder: false });
            void indexClient.listDrives().then((rows) => {
              const drives = rows as DriveRow[];
              const first = drives[0];
              if (first) void store.openPath(first.path, first.label);
              else void store.boot();
            });
          }}
        />
      )}

      {!showGrantBar && (store.error || store.accessPath) ? (
        <div className="fixed right-4 bottom-4 z-40 flex w-[min(22rem,calc(100vw-2rem))] items-start gap-3 rounded-lg border border-zinc-200 bg-white p-3 text-[13px] text-zinc-800 shadow-lg dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-100">
          <div className="min-w-0 flex-1">
            <div role="status">
              <p>{t(store.error ?? "files.grantAccess")}</p>
            </div>
            {store.accessPath ? (
              <button type="button" onClick={retryAccess}
                className="mt-2 rounded-md bg-zinc-100 px-2.5 py-1 font-medium hover:bg-zinc-200 dark:bg-zinc-800 dark:hover:bg-zinc-700">
                {t("files.requestAccess")}
              </button>
            ) : null}
          </div>
          <button type="button" aria-label={t("common.close")} onClick={store.dismissNotice}
            className="rounded p-1 text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800">
            <X size={14} />
          </button>
        </div>
      ) : null}

      {!isElectron && store.searchOpen ? (
        <div className="web-modal-backdrop absolute inset-0 z-50 flex items-start justify-center px-4 pt-[12vh]">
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
            />
          </div>
        </div>
      ) : null}
      </div>
    </div>
  );
}

function SidebarFolder({ label, selected, progress, model, drives, onClick }: {
  label: string;
  selected: boolean;
  progress?: DriveProgress;
  model?: ModelProgress;
  drives?: DriveProgress[];
  onClick: () => void;
}) {
  return (
    <div className={`flex min-w-0 items-center gap-1 rounded-lg text-[13px] ${progress ? "pr-1" : ""} ${
      selected ? "bg-zinc-200/70 font-medium dark:bg-zinc-800"
        : "text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800/70"
    }`}>
      <button type="button" aria-current={selected ? "location" : undefined} onClick={onClick}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left">
        <FileKindIcon kind="folder" size={15} className={`shrink-0 ${kindTint("folder")}`} />
        <span className="truncate">{label}</span>
      </button>
      {progress ? (
        <>
          <DriveIndexRing progress={progress} model={model} drives={drives} />
          <UnmountButton drive={progress} />
        </>
      ) : null}
    </div>
  );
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
  model,
  onOpen,
  locale,
  t,
}: {
  entries: FileEntry[];
  drives: DriveProgress[];
  model: ModelProgress;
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
                <FilePreview
                  path={entry.path}
                  kind={entry.isDirectory ? "folder" : entry.kind}
                  size={16}
                  className="h-8 w-8 rounded object-cover"
                />
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                {entry.isDirectory ? (
                  <DriveIndexRing
                    progress={driveProgressForPath(entry.path, drives)}
                    model={model}
                    drives={drives}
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
  model,
  onOpen,
}: {
  entries: FileEntry[];
  drives: DriveProgress[];
  model: ModelProgress;
  onOpen: (entry: FileEntry) => void;
}) {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] content-start gap-3 overflow-auto p-4 scrollbar-thin">
      {entries.map((entry) => (
        <div key={entry.path} className="relative min-w-0">
          <button
            type="button"
            onClick={() => onOpen(entry)}
            className="flex w-full flex-col items-center gap-2 rounded-xl p-3 text-center hover:bg-white dark:hover:bg-zinc-900"
          >
            <FilePreview
              path={entry.path}
              kind={entry.isDirectory ? "folder" : entry.kind}
              size={32}
              className="h-16 w-16 rounded-lg object-cover"
            />
            <span className="flex w-full items-start justify-center gap-1">
              <span className="line-clamp-2 min-w-0 text-[12px] leading-snug">{entry.name}</span>
              {entry.isDirectory ? (
                <DriveIndexRing
                  progress={driveProgressForPath(entry.path, drives)}
                  model={model}
                  drives={drives}
                  focusable={false}
                  size={14}
                />
              ) : null}
            </span>
          </button>
        </div>
      ))}
    </div>
  );
}
