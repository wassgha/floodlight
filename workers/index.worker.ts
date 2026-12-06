/// <reference lib="webworker" />

import { EngineHost, dispatchHost } from "@/lib/engine/host";
import {
  createFileMapAdapter,
  createHandleAdapter,
  type DirectoryHandleLike,
  type FsAdapter,
} from "@/lib/engine/fs-access";
import { indexedDbAvailable } from "@/lib/storage/idb-available";

const handles = new Map<string, DirectoryHandleLike>();
const fileMaps = new Map<string, Map<string, File>>();

const adapter: FsAdapter = {
  async list(dirPath) {
    const inner = adapterFor(dirPath);
    return inner ? inner.list(dirPath) : [];
  },
  async read(filePath, maxBytes) {
    const inner = adapterFor(filePath);
    if (!inner) throw new Error(`No folder handle for ${filePath}`);
    return inner.read(filePath, maxBytes);
  },
  async exists(p) {
    const inner = adapterFor(p);
    return inner ? inner.exists(p) : false;
  },
};

function rootKeyOf(path: string): string {
  return path.split("/")[0] ?? path;
}

function adapterFor(path: string): FsAdapter | null {
  const key = rootKeyOf(path);
  const files = fileMaps.get(path) ?? fileMaps.get(key);
  if (files) {
    const root = fileMaps.has(path) ? path : key;
    return createFileMapAdapter(files, root);
  }
  const handle = handles.get(path) ?? handles.get(key);
  if (!handle) return null;
  const rootKey = handles.has(path) ? path : key;
  return createHandleAdapter(handle, rootKey);
}

function registerFiles(root: string, files: File[], relativePaths?: string[]): void {
  const map = fileMaps.get(root) ?? new Map<string, File>();
  files.forEach((file, i) => {
    let rel =
      relativePaths?.[i] ||
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name;
    if (rel.startsWith(`${root}/`)) rel = rel.slice(root.length + 1);
    map.set(rel, file);
  });
  fileMaps.set(root, map);
}

function registerPayload(payload?: Record<string, unknown>): void {
  if (!payload) return;
  if (payload.handle && payload.path) {
    handles.set(String(payload.path), payload.handle as DirectoryHandleLike);
  }
  if (Array.isArray(payload.files) && payload.path) {
    registerFiles(
      String(payload.path),
      payload.files as File[],
      Array.isArray(payload.relativePaths) ? (payload.relativePaths as string[]) : undefined
    );
  }
  if (Array.isArray(payload.drives)) {
    for (const d of payload.drives as Array<{
      path: string;
      handle?: DirectoryHandleLike;
      files?: File[];
      relativePaths?: string[];
    }>) {
      if (d.handle) handles.set(d.path, d.handle);
      if (d.files) registerFiles(d.path, d.files, d.relativePaths);
    }
  }
}

let hostPromise: Promise<EngineHost> | null = null;

async function getHost(): Promise<EngineHost> {
  if (hostPromise) return hostPromise;
  hostPromise = (async () => {
    const persistent = await indexedDbAvailable();
    const next = new EngineHost({
      mode: persistent ? "idb" : "memory",
      dataDir: persistent ? "idb://floodlight-index" : undefined,
      adapter,
    });
    next.onEvent((event) => {
      postMessage({ type: "event", event });
    });
    return next;
  })();
  return hostPromise;
}

self.onmessage = async (event: MessageEvent) => {
  const { id, type, payload } = event.data as {
    id: number;
    type: string;
    payload?: Record<string, unknown>;
  };
  try {
    registerPayload(payload);
    const result = await dispatchHost(await getHost(), type, payload);
    postMessage({ id, ok: true, result });
  } catch (err) {
    postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
