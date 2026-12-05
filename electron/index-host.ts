/**
 * Electron utilityProcess entry. Owns PGlite + the embedder so the
 * renderer never touches the database or model weights.
 */
import { EngineHost, dispatchHost } from "../lib/engine/host";
import { indexDir } from "../lib/engine/paths";

type ParentPort = {
  on: (event: "message", fn: (event: { data: unknown }) => void) => void;
  postMessage: (message: unknown) => void;
};

const parent = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort;

if (!parent) {
  console.error("index-host must run as an Electron utilityProcess");
  process.exit(1);
}

let host: EngineHost | null = null;

function ensureHost(dataDir?: string): EngineHost {
  if (host) return host;
  host = new EngineHost({
    mode: "fs",
    dataDir: dataDir || indexDir(),
  });
  host.onEvent((event) => {
    parent.postMessage({ type: "event", event });
  });
  return host;
}

parent.on("message", (event) => {
  const data = event.data as {
    id?: number;
    type?: string;
    payload?: unknown;
    dataDir?: string;
  };
  void (async () => {
    try {
      const engine = ensureHost(data.dataDir);
      const result = await dispatchHost(engine, String(data.type ?? "status"), data.payload);
      parent.postMessage({ type: "reply", id: data.id, ok: true, result });
    } catch (err) {
      parent.postMessage({
        type: "reply",
        id: data.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  })();
});
