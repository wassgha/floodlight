"use client";

import { folderContains } from "@/lib/files/breadcrumbs";
import { create } from "zustand";
import type { FileEntry, FsResult, SpecialFolder } from "@/lib/files/types";
import {
  canPickFolder,
  getFileSource,
} from "@/lib/files/source";
import {
  clearRecentFolders,
  loadRecentFolders,
  rememberFolder,
  type RecentFolder,
} from "@/lib/files/recents";
import type { MessageKey } from "@/lib/i18n";
import { startSessionReporting, trackEvent } from "@/lib/telemetry";
import { indexClient } from "@/lib/index/client";

export type ViewMode = "list" | "grid";

const SPECIALS: SpecialFolder[] = [
  "home",
  "desktop",
  "documents",
  "downloads",
  "pictures",
  "videos",
  "music",
];

interface AppState {
  ready: boolean;
  path: string | null;
  entries: FileEntry[];
  history: Array<string | null>;
  historyIndex: number;
  locations: Array<{ id: SpecialFolder; path: string }>;
  recents: RecentFolder[];
  view: ViewMode;
  error: MessageKey | null;
  accessPath: string | null;
  volumeName: string | null;
  mountingPath: string | null;
  searchOpen: boolean;
  loading: boolean;
  needsGrant: boolean;
  setView: (view: ViewMode) => void;
  setSearchOpen: (open: boolean) => void;
  boot: (opts?: { openFolder?: boolean }) => Promise<void>;
  openPath: (path: string, name?: string) => Promise<void>;
  pickFolder: (mount?: boolean, startIn?: SpecialFolder) => Promise<void>;
  mountFolder: (path: string, name?: string) => Promise<void>;
  retryFolderAccess: (startIn?: SpecialFolder) => Promise<void>;
  dismissNotice: () => void;
  moveHistory: (offset: -1 | 1) => Promise<void>;
  openEntry: (entry: FileEntry) => Promise<void>;
  revealEntry: (entry: FileEntry) => Promise<void>;
  clearFolder: () => void;
  clearRecents: () => void;
}

let sessionStarted = false;

export const useAppStore = create<AppState>((set, get) => {
  let navigation = 0;

  function showFolder(
    path: string | null,
    entries: FileEntry[],
    needsGrant: boolean,
    historyTarget?: number,
    name?: string,
  ) {
    const state = get();
    const addToHistory = historyTarget === undefined && state.path !== path;
    const history = addToHistory
      ? [...state.history.slice(0, state.historyIndex + 1), path]
      : state.history;
    const recents = path
      ? rememberFolder(path, name ?? state.recents.find((folder) => folder.id === path)?.name ?? path.split(/[/\\]/).filter(Boolean).at(-1) ?? path)
      : state.recents;
    set({
      path,
      entries,
      history,
      historyIndex: historyTarget ?? (addToHistory ? history.length - 1 : state.historyIndex),
      recents,
      loading: false,
      error: null,
      searchOpen: false,
      needsGrant,
      accessPath: needsGrant ? path : null,
    });
    if (path) trackEvent("folder_opened");
  }

  async function openFolder(path: string, name?: string, historyTarget?: number) {
    const source = getFileSource();
    if (!source) return;
    const request = ++navigation;
    set({ loading: true, error: null, accessPath: null });
    const res = await source.list(path).catch((): FsResult<never> => ({
      ok: false,
      code: "failed",
    }));
    if (request !== navigation) return;
    if (res.ok) {
      showFolder(res.path, res.entries, false, historyTarget, name);
      return;
    }
    if (res.code === "denied" || (source.kind === "browser" && res.code === "not-found")) {
      showFolder(path, [], true, historyTarget, name);
      return;
    }
    const indexed = await indexClient.listPath(path).catch(() => []);
    if (request !== navigation) return;
    if (indexed.length > 0) {
      showFolder(path, indexed, source.kind === "browser", historyTarget, name);
      return;
    }
    set({
      loading: false,
      error: "error.listFolder",
      accessPath: null,
    });
  }

  return {
    ready: false,
    path: null,
    entries: [],
    history: [],
    historyIndex: -1,
    locations: [],
    recents: [],
    view: "list",
    error: null,
    accessPath: null,
    volumeName: null,
    mountingPath: null,
    searchOpen: false,
    loading: false,
    needsGrant: false,

    dismissNotice: () => set({ error: null, accessPath: null }),
    setView: (view) => set({ view }),
    setSearchOpen: (searchOpen) => set({ searchOpen }),

    boot: async (opts) => {
      if (!sessionStarted) {
        sessionStarted = true;
        startSessionReporting();
      }
      const recents = loadRecentFolders();
      const source = getFileSource();
      const locations: Array<{ id: SpecialFolder; path: string }> = [];
      if (source?.kind === "desktop") {
        const fs = window.floodlightDesktop?.fs;
        void fs?.volumeName?.().then((volumeName) => set({ volumeName })).catch(() => {});
        const folders = await Promise.allSettled(SPECIALS.map((id) => source.special(id)));
        folders.forEach((result, i) => {
          if (result.status === "fulfilled" && result.value.ok) {
            locations.push({ id: SPECIALS[i], path: result.value.path });
          }
        });
      }
      set({ ready: true, recents, locations });
      // Don't open a folder until onboarding finishes — otherwise the wizard
      // never appears (`onboardingNeeded && !store.path`).
      if (opts?.openFolder === false) return;
      // Desktop can restore a special folder. On web, recents have no File
      // handles after refresh — leave the pane empty so search stays global.
      if (source?.kind === "desktop" && !get().path) {
        const first = locations[0] ?? (recents[0] ? { path: recents[0].id } : null);
        if (first) await get().openPath(first.path);
      }
    },

    openPath: openFolder,

    mountFolder: async (path, name) => {
      if (get().mountingPath) return;
      set({ mountingPath: path });
      try {
        const files = getFileSource()?.kind === "browser"
          ? (await import("@/lib/files/web-folder")).filesForWebFolder(path)
          : undefined;
        const drive = await indexClient.addDrive(path, { label: name, files });
        if (!drive.enabled) await indexClient.setDriveEnabled(drive.id, true);
        await indexClient.startIndex(drive.id);
      } catch {
        set({ error: "files.indexError" });
      } finally {
        set({ mountingPath: null });
      }
    },

    pickFolder: async (mount = true, startIn) => {
      const res = await getFileSource()?.pickFolder(startIn);
      if (!res) return;
      if (!res.ok) {
        if (res.code !== "cancelled") {
          set({ error: res.code === "unsupported" ? "files.unsupported" : "error.openFolder" });
        }
        return;
      }
      await openFolder(res.path, res.name);
      if (mount && get().path === res.path && !get().error && !get().needsGrant) {
        await get().mountFolder(res.path, res.name);
      }
    },

    retryFolderAccess: async (startIn) => {
      const { accessPath } = get();
      const source = getFileSource();
      if (!source || !accessPath) return;
      const request = navigation;
      const res = await source.pickFolder(startIn ?? accessPath);
      if (request !== navigation || get().accessPath !== accessPath) return;
      if (!res.ok) {
        if (res.code !== "cancelled") set({ error: "error.permission" });
        return;
      }
      if (!folderContains(res.path, accessPath)) {
        set({ error: "files.selectRequested" });
        return;
      }
      await openFolder(accessPath);
    },

    moveHistory: async (offset) => {
      const { history, historyIndex, loading } = get();
      const target = historyIndex + offset;
      if (loading || target < 0 || target >= history.length) return;
      const path = history[target];
      if (path === null) showFolder(null, [], false, target);
      else await openFolder(path, undefined, target);
    },

    openEntry: async (entry) => {
      const source = getFileSource();
      if (!source) return;
      if (entry.isDirectory) {
        await get().openPath(entry.path, entry.name);
        return;
      }
      const res = await source.open(entry.path);
      if (!res.ok) {
        set({
          error: "files.openError",
          accessPath: source.kind === "browser" ? get().path : null,
        });
      }
    },

    clearFolder: () => {
      navigation += 1;
      showFolder(null, [], false);
    },

    revealEntry: async (entry) => {
      const source = getFileSource();
      if (!source) return;
      await source.reveal(entry.path);
    },

    clearRecents: () => {
      set({ recents: clearRecentFolders() });
    },
  };
});

export { canPickFolder };
