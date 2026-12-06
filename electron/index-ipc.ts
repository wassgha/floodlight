import { app, ipcMain, powerMonitor } from "electron";
import { execFileSync, fork, type ChildProcess } from "node:child_process";
import { delimiter, dirname, join, sep } from "node:path";
import { existsSync, mkdirSync } from "node:fs";
import { decodeDesktopVideo } from "./video-decoder";
import { indexDir } from "../lib/engine/paths";

let child: ChildProcess | null = null;
let nextId = 1;
let crashCount = 0;
let useMockEmbedder = false;
let useCpuVision = false;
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
  return [
    join(unpacked, "node_modules"),
    join(appPath, "node_modules"),
    app.isPackaged ? join(process.resourcesPath, "node", "node_modules") : undefined,
    process.env.NODE_PATH,
  ]
    .filter((p): p is string => Boolean(p))
    .join(delimiter);
}

/** ONNX inference uses stock Node because Electron-as-Node can abort in native kernels. */
function workerExec(): { execPath: string; electronAsNode: boolean } {
  const override = process.env.FLOODLIGHT_NODE;
  if (override && existsSync(override)) {
    return { execPath: override, electronAsNode: /electron/i.test(override) };
  }
  if (app.isPackaged) {
    const bundled = join(process.resourcesPath, "node", process.platform === "win32" ? "node.exe" : "node");
    if (!existsSync(bundled)) throw new Error("The packaged index worker runtime is missing");
    return { execPath: bundled, electronAsNode: false };
  }
  try {
    const resolved = execFileSync("node", ["-p", "process.execPath"], {
      encoding: "utf8",
      env: process.env,
      timeout: 4000,
    }).trim();
    if (resolved && existsSync(resolved) && !/Electron\.app|\.Electron\//i.test(resolved)) {
      return { execPath: resolved, electronAsNode: false };
    }
  } catch {
    // Fall through to Electron's binary for development without Node on PATH.
  }
  return { execPath: process.execPath, electronAsNode: true };
}

function mcpDiscoveryFile() {
  return join(app.getPath("userData"), "mcp-endpoint");
}

export async function desktopMcpConfig() {
  await invoke("enableDesktopMcp");
  const runtime = workerExec();
  return {
    command: runtime.execPath,
    args: [join(dirname(hostScript()), "desktop-relay.mjs"), mcpDiscoveryFile()],
    ...(runtime.electronAsNode ? { env: { ELECTRON_RUN_AS_NODE: "1" } } : {}),
  };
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
      path?: string;
    };
    if (data.type === "decode-video" && typeof data.path === "string" && typeof data.id === "number") {
      const { path, id } = data;
      void decodeDesktopVideo(path).catch(() => []).then((clips) => {
        if (proc.connected) proc.send({ type: "video-decoded", id, clips }, () => {});
      });
      return;
    }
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
  proc.on("error", (err) => {
    console.error("[floodlight] index host error", err);
  });
  proc.on("exit", (code, signal) => {
    const why = signal ? `signal ${signal}` : `code ${code ?? "?"}`;
    console.warn("[floodlight] index host exited", why);
    if (child === proc) child = null;
    for (const [id, waiter] of pending) {
      waiter.reject(new Error(`Index host exited (${why})`));
      pending.delete(id);
    }
    if (stopping || code === 0) return;
    crashCount += 1;
    // Native device failures can terminate the host before JS can catch them.
    if (process.platform === "darwin" && process.arch === "arm64" &&
        process.env.FLOODLIGHT_VISION_GPU !== "0" && !useCpuVision) {
      useCpuVision = true;
    } else {
      useMockEmbedder = true;
    }
    const delay = Math.min(8_000, 1000 * crashCount);
    cooldownUntil = Date.now() + delay;
    if (crashCount >= 5) {
      console.error("[floodlight] index host crashed repeatedly; not restarting");
      return;
    }
    if (restartTimer) clearTimeout(restartTimer);
    console.warn(`[floodlight] restarting index host in ${delay}ms (${useMockEmbedder ? "filename search" : "CPU inference"})`);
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
  const worker = workerExec();
  console.log("[floodlight] starting index host", script, "via", worker.execPath);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_PATH: nodePath(),
    FLOODLIGHT_MCP_DISCOVERY: mcpDiscoveryFile(),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  if (worker.electronAsNode) env.ELECTRON_RUN_AS_NODE = "1";
  if (useMockEmbedder) env.FLOODLIGHT_EMBED = "mock";
  if (useCpuVision) env.FLOODLIGHT_VISION_GPU = "0";
  const proc = fork(script, [], {
    execPath: worker.execPath,
    execArgv: [],
    env,
    cwd: app.isPackaged ? dirname(script) : app.getAppPath(),
    stdio: ["pipe", "pipe", "pipe", "ipc"],
    serialization: "advanced",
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
