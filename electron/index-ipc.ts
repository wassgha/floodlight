import { app, ipcMain, powerMonitor } from "electron";
import { fork, type ChildProcess } from "node:child_process";
import { delimiter, join, sep } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { indexDir } from "../lib/engine/paths";

let child: ChildProcess | null = null;
let nextId = 1;
let crashCount = 0;
let cooldownUntil = 0;
let restartTimer: ReturnType<typeof setTimeout> | null = null;
let stopping = false;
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

function nodePath(): string {
  const appPath = app.getAppPath();
  const unpacked = appPath.replace(/app\.asar$/, "app.asar.unpacked");
  return [join(appPath, "node_modules"), join(unpacked, "node_modules"), process.env.NODE_PATH]
    .filter((p): p is string => Boolean(p))
    .join(delimiter);
}

function attach(proc: ChildProcess): void {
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
    crashCount = 0;
    if (data.ok) waiter.resolve(data.result);
    else waiter.reject(new Error(data.error ?? "Index host failed"));
  });
  proc.on("error", (err) => {
    console.error("[floodlight] index host error", err);
  });
  proc.on("exit", (code) => {
    console.warn("[floodlight] index host exited", code ?? "?");
    if (child === proc) child = null;
    for (const [id, waiter] of pending) {
      waiter.reject(new Error(`Index host exited (${code ?? "?"})`));
      pending.delete(id);
    }
    if (stopping || code === 0) return;
    crashCount += 1;
    const delay = Math.min(10_000, 750 * 2 ** Math.max(0, crashCount - 1));
    cooldownUntil = Date.now() + delay;
    if (crashCount >= 5) {
      console.error("[floodlight] index host crashed repeatedly; not restarting");
      return;
    }
    if (restartTimer) clearTimeout(restartTimer);
    console.warn(`[floodlight] restarting index host in ${delay}ms`);
    restartTimer = setTimeout(() => {
      restartTimer = null;
      try {
        spawnHost();
      } catch (err) {
        console.error("[floodlight] index host restart failed", err);
      }
    }, delay);
  });
}

function spawnHost(): ChildProcess | null {
  if (child && !child.killed) return child;
  if (stopping) return null;
  if (Date.now() < cooldownUntil) return null;
  if (crashCount >= 5) return null;
  if (!app.isReady()) {
    throw new Error("Index host cannot start before Electron is ready");
  }
  const script = hostScript();
  console.log("[floodlight] starting index host", script);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ELECTRON_RUN_AS_NODE: "1",
    NODE_PATH: nodePath(),
  };
  // After a couple of native aborts, stay up with name-only embeddings.
  if (crashCount >= 2) env.FLOODLIGHT_EMBED = "mock";
  const proc = fork(script, [], {
    execPath: process.execPath,
    execArgv: [],
    env,
    cwd: app.getAppPath(),
    stdio: ["pipe", "pipe", "pipe", "ipc"],
    serialization: "json",
  });
  child = proc;
  attach(proc);
  return proc;
}

function invoke(type: string, payload?: unknown): Promise<unknown> {
  const proc = spawnHost();
  if (!proc) return Promise.reject(new Error("Index host unavailable"));
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    proc.send(
      {
        id,
        type,
        payload,
        dataDir: dataDir(),
      },
      (err) => {
        if (!err) return;
        pending.delete(id);
        reject(err);
      }
    );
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

/** Call from `app.whenReady()`. */
export function startIndexHost(): void {
  stopping = false;
  spawnHost();
}

export async function stopIndexHost(): Promise<void> {
  stopping = true;
  if (restartTimer) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  const proc = child;
  if (!proc) return;
  try {
    await new Promise<void>((resolve) => {
      const id = nextId++;
      pending.set(id, {
        resolve: () => resolve(),
        reject: () => resolve(),
      });
      const ok = proc.send({ id, type: "close", payload: {}, dataDir: dataDir() });
      if (!ok) resolve();
      setTimeout(resolve, 1500);
    });
  } catch {
    // Process may already be gone.
  }
  try {
    proc.kill();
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
