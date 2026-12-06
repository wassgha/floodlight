"use client";

import { decodeVideo } from "@/lib/files/video-decoder";
import type { ListedEntry } from "@/lib/engine/list-path";
import type { EngineEvent, EngineStatus, KindCounts, SearchHit } from "@/lib/engine/types";
import type { DriveRow, DriveSpecial } from "@/lib/engine/types";
import type { IndexBridge, IndexRequestType } from "./protocol";
import { relativePathsOf, type PickedWebFolder } from "@/lib/files/web-folder";

let bridge: IndexBridge | null = null;
let bridgePromise: Promise<IndexBridge> | null = null;
const listeners = new Set<(event: EngineEvent) => void>();

function emit(event: EngineEvent): void {
  for (const fn of listeners) {
    try {
      fn(event);
    } catch {
      // ignore
    }
  }
}

async function getBridge(): Promise<IndexBridge> {
  if (bridge) return bridge;
  if (bridgePromise) return bridgePromise;
  bridgePromise = connect();
  bridge = await bridgePromise;
  return bridge;
}

async function connect(): Promise<IndexBridge> {
  const desktop = typeof window !== "undefined" ? window.floodlightDesktop : undefined;
  if (desktop?.index) {
    const unsub = desktop.index.onEvent((event) => emit(event as EngineEvent));
    void unsub;
    return {
      invoke: (type, payload) => desktop.index!.invoke(type, payload),
      subscribe: (fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    };
  }
  try {
    const worker = new Worker(new URL("../../workers/index.worker.ts", import.meta.url), {
      type: "module",
    });
    let nextId = 1;
    const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
    worker.onerror = () => {
      for (const [id, waiter] of pending) {
        pending.delete(id);
        waiter.reject(new Error("Index worker crashed"));
      }
    };
    worker.onmessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: string;
        id?: number;
        ok?: boolean;
        result?: unknown;
        error?: string;
        event?: EngineEvent;
        file?: File;
      };
      if (!data || typeof data !== "object") return;
      if (data.type === "decode-video" && typeof data.id === "number" && data.file instanceof File) {
        const { file, id } = data;
        void decodeVideo(file).catch(() => []).then((clips) => {
          const transfers = clips.flatMap((clip) => clip.frames.map((frame) => frame.buffer as ArrayBuffer));
          worker.postMessage({ type: "video-decoded", id, clips }, transfers);
        });
        return;
      }
      if (data.type === "event" && data.event) {
        emit(data.event);
        return;
      }
      if (typeof data.id === "number") {
        const waiter = pending.get(data.id);
        if (!waiter) return;
        pending.delete(data.id);
        if (data.ok) waiter.resolve(data.result);
        else waiter.reject(new Error(data.error ?? "Index worker failed"));
      }
    };
    const invoke = (type: IndexRequestType, payload?: unknown) =>
      new Promise<unknown>((resolve, reject) => {
        const id = nextId++;
        pending.set(id, { resolve, reject });
        worker.postMessage({ id, type, payload });
      });
    await invoke("open");
    return {
      invoke,
      subscribe: (fn) => {
        listeners.add(fn);
        return () => listeners.delete(fn);
      },
    };
  } catch (err) {
    console.warn("Index worker unavailable; name search only.", err);
    return stubBridge();
  }
}

function stubBridge(): IndexBridge {
  return {
    async invoke(type) {
      if (type === "search") return [];
      if (type === "listDrives") return [];
      if (type === "needsOnboarding") return false;
      if (type === "status") {
        return {
          ready: false,
          paused: false,
          onBattery: false,
          onboarded: true,
          indexOnBattery: true,
          launchAtLogin: false,
          fingerprint: "",
          model: { phase: "model", percent: 0, file: null, status: "idle" },
          drives: [],
          filesIndexed: 0,
          filesPending: 0,
          filesFailed: 0,
        };
      }
      return null;
    },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}

export function subscribeIndex(fn: (event: EngineEvent) => void): () => void {
  listeners.add(fn);
  void getBridge().catch(() => undefined);
  return () => listeners.delete(fn);
}

export async function indexInvoke<T>(
  type: IndexRequestType,
  payload?: unknown
): Promise<T> {
  const b = await getBridge();
  return (await b.invoke(type, payload)) as T;
}

export const indexClient = {
  status: () => indexInvoke<EngineStatus>("status"),
  search: (
    query: string,
    opts?: { kind?: string; limit?: number; pathPrefix?: string | null }
  ) => indexInvoke<SearchHit[]>("search", { query, ...opts }),
  listPath: (path: string) => indexInvoke<ListedEntry[]>("listPath", { path }),
  listDrives: () => indexInvoke("listDrives"),
  addDrive: (
    path: string,
    opts?: { label?: string; special?: DriveSpecial; files?: File[] }
  ) =>
    indexInvoke<DriveRow>("addDrive", {
      path,
      ...opts,
      relativePaths: relativePathsOf(opts?.files, path),
    }),
  removeDrive: (id: number) => indexInvoke("removeDrive", { id }),
  setDriveEnabled: (id: number, enabled: boolean) =>
    indexInvoke("setDriveEnabled", { id, enabled }),
  startIndex: (driveId?: number) => indexInvoke("index", { driveId }),
  pause: () => indexInvoke("pause"),
  resume: () => indexInvoke("resume"),
  previewCounts: (path: string, files?: File[]) => indexInvoke<KindCounts>("previewCounts", { path, files, relativePaths: relativePathsOf(files, path) }),
  onboard: (payload: {
    drives: Array<{
      path: string;
      label?: string;
      special?: DriveSpecial;
      files?: File[];
    }>;
    launchAtLogin: boolean;
    indexOnBattery: boolean;
  }) =>
    indexInvoke<EngineStatus>("onboard", {
      ...payload,
      drives: payload.drives.map((drive) => ({
        ...drive,
        relativePaths: relativePathsOf(drive.files, drive.path),
      })),
    }),
  ingestFolder: async (folder: PickedWebFolder) => {
    await indexInvoke("addDrive", {
      path: folder.path,
      label: folder.name,
      files: folder.files,
      relativePaths: relativePathsOf(folder.files, folder.path),
    });
    return indexInvoke("index", {});
  },
  setPrefs: (prefs: { launchAtLogin?: boolean; indexOnBattery?: boolean }) =>
    indexInvoke("setPrefs", prefs),
  needsOnboarding: () => indexInvoke<boolean>("needsOnboarding"),
};
