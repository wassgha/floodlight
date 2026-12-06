/**
 * Index worker: PGlite + the embedder. Spawned with ELECTRON_RUN_AS_NODE so
 * native addons (onnxruntime, PGlite wasm) are not loaded inside a Chromium
 * utility process — that path was aborting with exit code 5 and restarting.
 */
import { EngineHost, dispatchHost } from "../lib/engine/host";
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

process.on("uncaughtException", (err) => {
  console.error("[floodlight] index host crash", err);
});
process.on("unhandledRejection", (err) => {
  console.error("[floodlight] index host rejection", err);
});

let host: EngineHost | null = null;

function ensureHost(dataDir?: string): EngineHost {
  if (host) return host;
  host = new EngineHost({
    mode: "fs",
    dataDir: dataDir || indexDir(),
  });
  host.onEvent((event) => {
    ipc.post({ type: "event", event });
  });
  return host;
}

ipc.onMessage((raw) => {
  const data = raw as {
    id?: number;
    type?: string;
    payload?: unknown;
    dataDir?: string;
  };
  void (async () => {
    try {
      const engine = ensureHost(data.dataDir);
      const result = await dispatchHost(engine, String(data.type ?? "status"), data.payload);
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
