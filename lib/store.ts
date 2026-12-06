"use client";

import { create } from "zustand";
import type { FileEntry, SpecialFolder } from "@/lib/files/types";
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
  locations: Array<{ id: SpecialFolder; path: string }>;
  recents: RecentFolder[];
  view: ViewMode;
  error: MessageKey | null;
  searchOpen: boolean;
  loading: boolean;
  needsGrant: boolean;
  setView: (view: ViewMode) => void;
  setSearchOpen: (open: boolean) => void;
  boot: (opts?: { openFolder?: boolean }) => Promise<void>;
  openPath: (path: string, name?: string) => Promise<void>;
  pickFolder: () => Promise<void>;
  goUp: () => Promise<void>;
  openEntry: (entry: FileEntry) => Promise<void>;
  revealEntry: (entry: FileEntry) => Promise<void>;
  clearFolder: () => void;
  clearRecents: () => void;
}

let sessionStarted = false;

export const useAppStore = create<AppState>((set, get) => ({
  ready: false,
  path: null,
  entries: [],
  locations: [],
  recents: [],
  view: "list",
  error: null,
  searchOpen: false,
  loading: false,
  needsGrant: false,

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
      for (const id of SPECIALS) {
        const res = await source.special(id);
        if (res.ok) locations.push({ id, path: res.path });
      }
    }
    set({ ready: true, recents, locations });
    // Don't open a folder until onboarding finishes — otherwise the wizard
    // never appears (`onboardingNeeded && !store.path`).
    if (opts?.openFolder === false) return;
    // Desktop can restore a special folder. On web, recents have no File
    // handles after refresh — leave the pane empty so search stays global.
    if (source?.kind === "desktop") {
      const first = locations[0] ?? (recents[0] ? { path: recents[0].id } : null);
      if (first) await get().openPath(first.path);
    }
  },

  openPath: async (path, name) => {
    const source = getFileSource();
    if (!source) return;
    set({ loading: true, error: null });
    const res = await source.list(path);
    if (res.ok) {
      const folderName = name ?? path.split(/[/\\]/).filter(Boolean).at(-1) ?? path;
      const recents = rememberFolder(res.path, folderName);
      set({
        path: res.path,
        entries: res.entries,
        recents,
        loading: false,
        error: null,
        searchOpen: false,
        needsGrant: false,
      });
      trackEvent("folder_opened");
      return;
    }
    try {
      const indexed = await indexClient.listPath(path);
      if (indexed.length > 0) {
        const folderName = name ?? path.split(/[/\\]/).filter(Boolean).at(-1) ?? path;
        const recents = rememberFolder(path, folderName);
        set({
          path,
          entries: indexed,
          recents,
          loading: false,
          error: null,
          searchOpen: false,
          needsGrant: source.kind === "browser",
        });
        trackEvent("folder_opened");
        return;
      }
    } catch {
      // Index host may not be ready; fall through to the list error.
    }
    set({
      loading: false,
      error: res.code === "denied" ? "error.permission" : "error.listFolder",
      needsGrant: false,
    });
  },

  pickFolder: async () => {
    const source = getFileSource();
    if (!source) return;
    const res = await source.pickFolder();
    if (!res.ok) {
      if (res.code === "cancelled") return;
      set({
        error: res.code === "unsupported" ? "files.unsupported" : "error.openFolder",
      });
      return;
    }
    try {
      const files = "files" in res ? res.files : undefined;
      if (files?.length) {
        const { rememberWebFolder } = await import("@/lib/files/web-folder");
        rememberWebFolder({ path: res.path, name: res.name, files });
      }
      await indexClient.addDrive(res.path, {
        label: res.name,
        files,
      });
      void indexClient.startIndex();
    } catch {
      // Browsing still works if the index host is unavailable.
    }
    await get().openPath(res.path, res.name);
  },

  goUp: async () => {
    const source = getFileSource();
    const { path } = get();
    if (!source || !path) return;
    const res = await source.parent(path);
    if (res.ok && res.path) await get().openPath(res.path);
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
        error: source.kind === "browser" ? null : "files.openError",
        needsGrant: source.kind === "browser",
      });
    }
  },

  clearFolder: () => {
    set({
      path: null,
      entries: [],
      error: null,
      needsGrant: false,
      searchOpen: false,
    });
  },

  revealEntry: async (entry) => {
    const source = getFileSource();
    if (!source) return;
    await source.reveal(entry.path);
  },

  clearRecents: () => {
    set({ recents: clearRecentFolders() });
  },
}));

export { canPickFolder };
