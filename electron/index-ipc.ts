import { app, ipcMain, powerMonitor, utilityProcess, type UtilityProcess } from "electron";
import { join, sep } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { indexDir } from "../lib/engine/paths";

let child: UtilityProcess | null = null;
let nextId = 1;
const pending = new Map<
  number,
  { resolve: (v: unknown) => void; reject: (e: Error) => void }
>();
const eventSubscribers = new Set<Electron.WebContents>();
const mainEventListeners = new Set<(event: unknown) => void>();

function dataDir(): string {
  const dir = indexDir();
  mkdirSync(dir, { recursive: true });
  return dir;
}

function hostScript(): string {
  const packed = join(__dirname, "index-host.js");
  const unpacked = packed.replace(`${sep}app.asar${sep}`, `${sep}app.asar.unpacked${sep}`);
  return existsSync(unpacked) ? unpacked : packed;
}

function spawnHost(): UtilityProcess {
  // `pid` is often unset until the process actually spawns. Requiring it here
  // forked a second host from tray/status IPC — two model downloads and two
  // PGlite writers on the same index dir.
  if (child) return child;
  if (!app.isReady()) {
    throw new Error("Index host cannot start before Electron is ready");
  }
  const script = hostScript();
  console.log("[floodlight] starting index host", script);
  const proc = utilityProcess.fork(script, [], {
    serviceName: "floodlight-index",
    stdio: "pipe",
  });
  child = proc;
  proc.stdout?.on("data", (chunk: string | Uint8Array) => {
    process.stdout.write(chunk);
  });
  proc.stderr?.on("data", (chunk: string | Uint8Array) => {
    process.stderr.write(chunk);
  });
  proc.on("message", (message: unknown) => {
    const data = message as {
      type?: string;
      id?: number;
      ok?: boolean;
      result?: unknown;
      error?: string;
      event?: unknown;
    };
    if (data.type === "event") {
      for (const contents of eventSubscribers) {
        if (contents.isDestroyed()) {
          eventSubscribers.delete(contents);
          continue;
        }
        contents.send("index:event", data.event);
      }
      for (const listener of mainEventListeners) {
        try {
          listener(data.event);
        } catch {
          // Tray refresh must not break the host.
        }
      }
      return;
    }
    if (typeof data.id !== "number") return;
    const waiter = pending.get(data.id);
    if (!waiter) return;
    pending.delete(data.id);
    if (data.ok) waiter.resolve(data.result);
    else waiter.reject(new Error(data.error ?? "Index host failed"));
  });
  proc.on("exit", (code) => {
    console.warn("[floodlight] index host exited", code ?? "?");
    if (child === proc) child = null;
    for (const [id, waiter] of pending) {
      waiter.reject(new Error(`Index host exited (${code ?? "?"})`));
      pending.delete(id);
    }
  });
  return proc;
}

function invoke(type: string, payload?: unknown): Promise<unknown> {
  const proc = spawnHost();
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    proc.postMessage({
      id,
      type,
      payload,
      dataDir: dataDir(),
    });
  });
}

export function registerIndexIpc(): void {
  ipcMain.handle("index:invoke", async (_event, type: unknown, payload: unknown) => {
    if (typeof type !== "string") throw new Error("Missing index message type");
    if (type === "setPrefs" && payload && typeof payload === "object") {
      const prefs = payload as { launchAtLogin?: boolean };
      if (typeof prefs.launchAtLogin === "boolean") {
        app.setLoginItemSettings({ openAtLogin: prefs.launchAtLogin });
      }
    }
    if (type === "onboard" && payload && typeof payload === "object") {
      const prefs = payload as { launchAtLogin?: boolean };
      if (typeof prefs.launchAtLogin === "boolean") {
        app.setLoginItemSettings({ openAtLogin: prefs.launchAtLogin });
      }
    }
    return invoke(type, payload);
  });
  ipcMain.on("index:subscribe", (event) => {
    eventSubscribers.add(event.sender);
    event.sender.once("destroyed", () => eventSubscribers.delete(event.sender));
  });
  ipcMain.handle("index:on-battery", () => {
    try {
      return powerMonitor.isOnBatteryPower();
    } catch {
      return false;
    }
  });
}

/** Call from `app.whenReady()` — `utilityProcess.fork` is not valid before that. */
export function startIndexHost(): void {
  spawnHost();
}

export async function stopIndexHost(): Promise<void> {
  if (!child || !child.pid) return;
  try {
    await invoke("close");
  } catch {
    // Process may already be gone.
  }
  try {
    child.kill();
  } catch {
    // Ignore.
  }
  child = null;
}

export function invokeIndex(type: string, payload?: unknown): Promise<unknown> {
  return invoke(type, payload);
}

export function onIndexHostEvent(fn: (event: unknown) => void): () => void {
  mainEventListeners.add(fn);
  return () => mainEventListeners.delete(fn);
}
