/**
 * Index worker: PGlite + the embedder. Spawned as a real Node process when
 * possible so onnxruntime-node's prebuild matches the ABI.
 */
import { existsSync } from "node:fs";
import { EngineHost, dispatchHost } from "../lib/engine/host";
import { createNodeAdapter } from "../lib/engine/fs-access";
import type { VideoClip } from "../lib/engine/video";
import { indexDir } from "../lib/engine/paths";

type ParentPort = {
  on: (event: "message", fn: (event: { data: unknown }) => void) => void;
  postMessage: (message: unknown) => void;
};

function channel(): {
  onMessage: (fn: (data: unknown) => void) => void;
  post: (message: unknown) => void;
} | null {
  const port = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort;
  if (port) {
    return {
      onMessage: (fn) => port.on("message", (event) => fn(event.data)),
      post: (message) => port.postMessage(message),
    };
  }
  if (typeof process.send === "function") {
    return {
      onMessage: (fn) => {
        process.on("message", fn);
      },
      post: (message) => {
        process.send?.(message);
      },
    };
  }
  return null;
}

const parent = channel();
if (!parent) {
  console.error("index-host must run as a child process");
  process.exit(1);
}
const ipc = parent;
console.log("[floodlight] index host node", process.version, process.execPath);

process.on("uncaughtException", (err) => {
  console.error("[floodlight] index host crash", err);
});
process.on("unhandledRejection", (err) => {
  console.error("[floodlight] index host rejection", err);
});

let host: Promise<EngineHost> | null = null;
let videoRequestId = 0;
const pendingVideos = new Map<number, (clips: VideoClip[]) => void>();

function decodeVideo(path: string): Promise<VideoClip[]> {
  return new Promise((resolve) => {
    const id = ++videoRequestId;
    pendingVideos.set(id, resolve);
    ipc.post({ type: "decode-video", id, path });
  });
}

let mcpListener: Promise<void> | undefined;
function enableMcp(engine: EngineHost) {
  const file = process.env.FLOODLIGHT_MCP_DISCOVERY;
  if (!file) throw new Error("Missing desktop MCP endpoint path");
  mcpListener ??= import("./mcp-listener").then(({ listenForMcp }) => listenForMcp(engine, file)).catch((error) => {
    mcpListener = undefined;
    throw error;
  });
  return mcpListener;
}

function ensureHost(dataDir?: string): Promise<EngineHost> {
  host ??= createNodeAdapter().then((adapter) => {
    const engine = new EngineHost({
      mode: "fs",
      watchFolders: true,
      dataDir: dataDir || indexDir(),
      adapter: { ...adapter, videoClips: decodeVideo },
    });
    if (process.env.FLOODLIGHT_MCP_DISCOVERY && existsSync(process.env.FLOODLIGHT_MCP_DISCOVERY)) {
      void enableMcp(engine).catch((error) => console.error("Desktop MCP unavailable", error));
    }
    engine.onEvent((event) => ipc.post({ type: "event", event }));
    return engine;
  });
  return host;
}

ipc.onMessage((raw) => {
  const data = raw as {
    id?: number;
    type?: string;
    payload?: unknown;
    dataDir?: string;
    clips?: VideoClip[];
  };
  if (data.type === "video-decoded" && data.id !== undefined) {
    const resolve = pendingVideos.get(data.id);
    pendingVideos.delete(data.id);
    resolve?.(data.clips ?? []);
    return;
  }
  void (async () => {
    try {
      const engine = await ensureHost(data.dataDir);
      const result = data.type === "enableDesktopMcp" ? await enableMcp(engine) : await dispatchHost(engine, String(data.type ?? "status"), data.payload);
      ipc.post({ type: "reply", id: data.id, ok: true, result });
    } catch (err) {
      ipc.post({
        type: "reply",
        id: data.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  })();
});
