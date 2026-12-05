/// <reference lib="webworker" />

import { EngineHost, dispatchHost } from "@/lib/engine/host";
import { createHandleAdapter, type DirectoryHandleLike, type FsAdapter } from "@/lib/engine/fs-access";

const handles = new Map<string, DirectoryHandleLike>();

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

function adapterFor(path: string): FsAdapter | null {
  const key = path.split("/")[0];
  const handle = handles.get(path) ?? handles.get(key);
  if (!handle) return null;
  const rootKey = handles.has(path) ? path : key;
  return createHandleAdapter(handle, rootKey);
}

const host = new EngineHost({
  mode: "idb",
  dataDir: "idb://floodlight-index",
  adapter,
});

host.onEvent((event) => {
  postMessage({ type: "event", event });
});

self.onmessage = async (event: MessageEvent) => {
  const { id, type, payload } = event.data as {
    id: number;
    type: string;
    payload?: Record<string, unknown>;
  };
  try {
    if (type === "addDrive" && payload?.handle) {
      const handle = payload.handle as DirectoryHandleLike;
      const path = String(payload.path ?? handle.name);
      handles.set(path, handle);
    }
    if (type === "onboard" && payload && Array.isArray(payload.drives)) {
      for (const d of payload.drives as Array<{ path: string; handle?: DirectoryHandleLike }>) {
        if (d.handle) handles.set(d.path, d.handle);
      }
    }
    const result = await dispatchHost(host, type, payload);
    postMessage({ id, ok: true, result });
  } catch (err) {
    postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};
