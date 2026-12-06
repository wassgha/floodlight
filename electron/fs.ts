import { app, BrowserWindow, dialog, ipcMain, shell, type OpenDialogOptions } from "electron";
import {
  readdirSync,
  statSync,
  existsSync,
  realpathSync,
} from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { homedir } from "node:os";
import { execFile, spawn } from "node:child_process";

export type SpecialFolder =
  | "home"
  | "desktop"
  | "documents"
  | "downloads"
  | "pictures"
  | "videos"
  | "music";

export interface FsEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  mtime: number;
  extension: string;
}

export type FsResult<T = object> =
  | ({ ok: true } & T)
  | { ok: false; code: "not-found" | "denied" | "failed" | "cancelled"; detail?: string };

const SPECIAL_TO_APP: Record<SpecialFolder, Parameters<typeof app.getPath>[0] | "home"> = {
  home: "home",
  desktop: "desktop",
  documents: "documents",
  downloads: "downloads",
  pictures: "pictures",
  videos: "videos",
  music: "music",
};

function fail(code: "not-found" | "denied" | "failed" | "cancelled", detail?: string): FsResult<never> {
  return { ok: false, code, detail };
}

function isHiddenName(name: string): boolean {
  return name.startsWith(".") || name === "Thumbs.db" || name === "desktop.ini";
}

function extensionOf(name: string, isDirectory: boolean): string {
  if (isDirectory) return "";
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  return name.slice(dot + 1).toLowerCase();
}

/** Absolute path the renderer may read (home, or any path that exists on disk). */
export function allowedUserPath(input: string): string | null {
  return resolveUserPath(input);
}

function resolveUserPath(input: string): string | null {
  if (typeof input !== "string" || input.length === 0) return null;
  try {
    const resolved = resolve(input);
    const home = homedir();
    const prefix = home.endsWith(sep) ? home : home + sep;
    if (resolved === home || resolved.startsWith(prefix)) return resolved;
    // Indexed drives may live outside $HOME (external disks, extra folders).
    // Consent is the folder picker / drive wizard; require the path to exist.
    if (existsSync(resolved)) return resolved;
    return null;
  } catch {
    return null;
  }
}

function listDirectory(dirPath: string): FsResult<{ entries: FsEntry[]; path: string }> {
  const resolved = resolveUserPath(dirPath);
  if (!resolved) return fail("denied", "That folder is outside the allowed roots.");
  try {
    const stat = statSync(resolved);
    if (!stat.isDirectory()) return fail("not-found", "Not a folder.");
    const names = readdirSync(resolved);
    const entries: FsEntry[] = [];
    for (const name of names) {
      if (isHiddenName(name)) continue;
      const child = join(resolved, name);
      try {
        const childStat = statSync(child);
        const isDirectory = childStat.isDirectory();
        entries.push({
          name,
          path: child,
          isDirectory,
          size: isDirectory ? 0 : childStat.size,
          mtime: childStat.mtimeMs,
          extension: extensionOf(name, isDirectory),
        });
      } catch {
        // Skip entries we cannot stat (broken links, permissions).
      }
    }
    entries.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
    });
    return { ok: true, entries, path: resolved };
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return fail("not-found");
    if (code === "EACCES" || code === "EPERM") return fail("denied");
    return fail("failed", err instanceof Error ? err.message : String(err));
  }
}

function parentPath(filePath: string): string | null {
  const resolved = resolveUserPath(filePath);
  if (!resolved) return null;
  const parent = dirname(resolved);
  if (parent === resolved) return null;
  return parent;
}

export function registerFsIpc(): void {
  ipcMain.handle("fs:volume-name", async (): Promise<string | null> => {
    if (process.platform !== "darwin") return null;
    try {
      for (const volume of readdirSync("/Volumes", { withFileTypes: true })) {
        if (volume.isSymbolicLink() && realpathSync(join("/Volumes", volume.name)) === "/") return volume.name;
      }
    } catch {
      // Fall back to Disk Utility when the root has no readable volume alias.
    }
    return new Promise((resolveName) => {
      execFile("/usr/sbin/diskutil", ["info", "/"], {
        timeout: 3000,
        env: { ...process.env, LC_ALL: "C" },
      }, (error, stdout) => {
        resolveName(error ? null : stdout.match(/^\s*Volume Name:\s*(.+)$/m)?.[1].trim() || null);
      });
    });
  });

  ipcMain.handle("fs:special", (_event, name: unknown): FsResult<{ path: string }> => {
    if (typeof name !== "string" || !(name in SPECIAL_TO_APP)) {
      return fail("failed", "Unknown special folder.");
    }
    try {
      const key = SPECIAL_TO_APP[name as SpecialFolder];
      const path = key === "home" ? app.getPath("home") : app.getPath(key);
      return { ok: true, path };
    } catch (err) {
      return fail("failed", err instanceof Error ? err.message : String(err));
    }
  });

  ipcMain.handle("fs:list", (_event, dirPath: unknown): FsResult<{ entries: FsEntry[]; path: string }> => {
    if (typeof dirPath !== "string") return fail("failed", "Missing path.");
    return listDirectory(dirPath);
  });

  ipcMain.handle("fs:parent", (_event, filePath: unknown): FsResult<{ path: string | null }> => {
    if (typeof filePath !== "string") return fail("failed", "Missing path.");
    return { ok: true, path: parentPath(filePath) };
  });

  ipcMain.handle("fs:open", async (_event, filePath: unknown): Promise<FsResult> => {
    if (typeof filePath !== "string") return fail("failed", "Missing path.");
    const resolved = resolveUserPath(filePath);
    if (!resolved) return fail("denied");
    const error = await shell.openPath(resolved);
    if (error) return fail("failed", error);
    return { ok: true };
  });

  ipcMain.handle("fs:reveal", (_event, filePath: unknown): FsResult => {
    if (typeof filePath !== "string") return fail("failed", "Missing path.");
    const resolved = resolveUserPath(filePath);
    if (!resolved) return fail("denied");
    shell.showItemInFolder(resolved);
    return { ok: true };
  });

  ipcMain.handle("fs:pick-folder", async (event, defaultPath: unknown): Promise<FsResult<{ path: string; name: string }>> => {
    const win = event.sender ? BrowserWindow.fromWebContents(event.sender) : null;
    const options: OpenDialogOptions = {
      properties: ["openDirectory"],
      defaultPath: typeof defaultPath === "string" ? defaultPath : undefined,
    };
    const result = await (win ? dialog.showOpenDialog(win, options) : dialog.showOpenDialog(options));
    if (result.canceled || result.filePaths.length === 0) return fail("cancelled");
    const path = result.filePaths[0];
    let real = path;
    try {
      real = realpathSync(path);
    } catch {
      // Keep the dialog path if realpath fails (some network volumes).
    }
    return { ok: true, path: real, name: basename(real) };
  });

  ipcMain.handle(
    "fs:open-at",
    async (_event, filePath: unknown, location: unknown): Promise<FsResult> => {
      if (typeof filePath !== "string") return fail("failed", "Missing path.");
      const resolved = resolveUserPath(filePath);
      if (!resolved) return fail("denied");
      const loc = typeof location === "number" && Number.isFinite(location) ? Math.max(0, location) : 0;
      if (extname(resolved).toLowerCase() === ".pdf") {
        if (loc >= 1 && await openPdfPage(resolved, Math.floor(loc))) return { ok: true };
      } else if (loc > 0 && tryOpenAtTime(resolved, loc)) {
        return { ok: true };
      }
      const error = await shell.openPath(resolved);
      if (error) return fail("failed", error);
      return { ok: true };
    }
  );
}

async function openPdfPage(filePath: string, page: number): Promise<boolean> {
  const url = pathToFileURL(filePath);
  url.hash = `page=${page}`;
  const win = new BrowserWindow({
    title: basename(filePath),
    width: 960,
    height: 760,
    show: false,
    webPreferences: { plugins: true, sandbox: true },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  try {
    await win.loadURL(url.href);
    if (!win.isDestroyed()) win.show();
    return true;
  } catch {
    if (!win.isDestroyed()) win.destroy();
    return false;
  }
}

function tryOpenAtTime(filePath: string, seconds: number): boolean {
  const start = String(Math.floor(seconds));
  const attempts: Array<[string, string[]]> = [
    ["mpv", ["--start=" + start, filePath]],
    ["vlc", ["--start-time=" + start, filePath]],
    ["ffplay", ["-ss", start, "-autoexit", filePath]],
  ];
  if (process.platform === "darwin") {
    attempts.unshift(["open", ["-a", "IINA", filePath]]);
  }
  for (const [cmd, args] of attempts) {
    try {
      const child = spawn(cmd, args, { detached: true, stdio: "ignore" });
      child.unref();
      return true;
    } catch {
      // Try the next player.
    }
  }
  return false;
}
