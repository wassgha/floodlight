import { SKIP_DIRS } from "./constants";
import type { VideoClip } from "./video";

/**
 * Filesystem adapters so the crawler/indexer share one code path
 * between Node (desktop, CLI) and the browser (directory handles).
 */

export interface ListedEntry {
  name: string;
  path: string;
  relative: string;
  isDirectory: boolean;
  size: number;
  mtime: number;
  inode: number | null;
  device: number | null;
}

export interface FileBytes {
  bytes: Uint8Array;
  size: number;
  mtime: number;
}

export interface FsAdapter {
  list(dirPath: string): Promise<ListedEntry[]>;
  read(filePath: string, maxBytes?: number): Promise<FileBytes>;
  exists(path: string): Promise<boolean>;
  videoClips?(path: string): Promise<VideoClip[]>;
  getFile?(path: string): Promise<File>;
  watch?(path: string, onChange: () => void): () => void;
}

export function isHiddenName(name: string): boolean {
  if (!name) return true;
  if (name.startsWith(".")) return true;
  const lower = name.toLowerCase();
  return lower === "thumbs.db" || lower === "desktop.ini" || lower === ".ds_store";
}

export async function createNodeAdapter(): Promise<FsAdapter> {
  const fs = await import("node:fs/promises");
  const pathMod = await import("node:path");
  const { watch } = await import("node:fs");
  const { appDataRoot } = await import("./paths");
  const dataRoot = pathMod.resolve(appDataRoot());
  return {
    watch(root, onChange) {
      const watcher = watch(root, { recursive: true, persistent: false }, (_event, name) => {
        if (name) {
          const absolute = pathMod.resolve(root, name);
          if (absolute === dataRoot || absolute.startsWith(dataRoot + pathMod.sep)) return;
          if (name.split(pathMod.sep).some((part) => isHiddenName(part) || SKIP_DIRS.has(part))) return;
        }
        onChange();
      });
      // Recover from lost events by rescanning periodically until the drive is removed.
      let fallback: ReturnType<typeof setInterval> | undefined;
      watcher.on("error", () => {
        if (!fallback) fallback = setInterval(onChange, 60_000);
      });
      return () => {
        watcher.close();
        if (fallback) clearInterval(fallback);
      };
    },
    async list(dirPath) {
      const names = await fs.readdir(dirPath);
      const out: ListedEntry[] = [];
      for (const name of names) {
        if (isHiddenName(name)) continue;
        const child = pathMod.join(dirPath, name);
        try {
          const st = await fs.stat(child);
          out.push({
            name,
            path: child,
            relative: name,
            isDirectory: st.isDirectory(),
            size: st.isDirectory() ? 0 : st.size,
            mtime: st.mtimeMs,
            inode: Number(st.ino),
            device: Number(st.dev),
          });
        } catch {
          // Skip unreadable entries.
        }
      }
      return out;
    },
    async read(filePath, maxBytes) {
      if (maxBytes != null && maxBytes >= 0) {
        const fh = await fs.open(filePath, "r");
        try {
          const st = await fh.stat();
          const n = Math.min(st.size, maxBytes);
          const buf = Buffer.alloc(n);
          await fh.read(buf, 0, n, 0);
          return { bytes: new Uint8Array(buf), size: st.size, mtime: st.mtimeMs };
        } finally {
          await fh.close();
        }
      }
      const buf = await fs.readFile(filePath);
      const st = await fs.stat(filePath);
      return { bytes: new Uint8Array(buf), size: st.size, mtime: st.mtimeMs };
    },
    async exists(p) {
      try {
        await fs.access(p);
        return true;
      } catch {
        return false;
      }
    },
  };
}

export type DirectoryHandleLike = {
  name: string;
  kind?: string;
  entries: () => AsyncIterableIterator<[string, FileSystemHandleLike]>;
  getDirectoryHandle: (name: string) => Promise<DirectoryHandleLike>;
  getFileHandle: (name: string) => Promise<FileHandleLike>;
};

type FileHandleLike = {
  kind?: string;
  getFile: () => Promise<File>;
};

type FileSystemHandleLike = DirectoryHandleLike | FileHandleLike;

export function createHandleAdapter(
  root: DirectoryHandleLike,
  rootKey: string
): FsAdapter {
  async function walk(path: string): Promise<DirectoryHandleLike | FileHandleLike | null> {
    const parts = path.split("/").filter(Boolean);
    if (parts[0] === rootKey) parts.shift();
    let dir: DirectoryHandleLike = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const last = i === parts.length - 1;
      try {
        if (last) {
          try {
            return await dir.getFileHandle(part);
          } catch {
            return await dir.getDirectoryHandle(part);
          }
        }
        dir = await dir.getDirectoryHandle(part);
      } catch {
        return null;
      }
    }
    return dir;
  }

  async function getFile(path: string): Promise<File> {
    const handle = await walk(path);
    if (!handle || !("getFile" in handle)) throw new Error(`Not a file: ${path}`);
    return handle.getFile();
  }

  return {
    async list(dirPath) {
      const handle = (await walk(dirPath)) as DirectoryHandleLike | null;
      if (!handle || typeof handle.entries !== "function") return [];
      const out: ListedEntry[] = [];
      for await (const [name, child] of handle.entries()) {
        if (isHiddenName(name)) continue;
        const isDirectory = (child as DirectoryHandleLike).kind === "directory"
          || typeof (child as DirectoryHandleLike).entries === "function";
        let size = 0;
        let mtime = 0;
        if (!isDirectory && "getFile" in child) {
          try {
            const file = await (child as FileHandleLike).getFile();
            size = file.size;
            mtime = file.lastModified;
          } catch {
            continue;
          }
        }
        out.push({
          name,
          path: `${dirPath.replace(/\/$/, "")}/${name}`,
          relative: name,
          isDirectory,
          size,
          mtime,
          inode: null,
          device: null,
        });
      }
      return out;
    },
    getFile,
    async read(filePath) {
      const file = await getFile(filePath);
      const buf = new Uint8Array(await file.arrayBuffer());
      return { bytes: buf, size: file.size, mtime: file.lastModified };
    },
    async exists(p) {
      return (await walk(p)) != null;
    },
  };
}

/** Index files picked via &lt;input webkitdirectory&gt; or a drop, with no directory handle. */
export function createFileMapAdapter(
  files: Map<string, File>,
  rootKey: string
): FsAdapter {
  function childPrefix(dirPath: string): string {
    if (dirPath === rootKey) return "";
    const rest = dirPath.startsWith(`${rootKey}/`)
      ? dirPath.slice(rootKey.length + 1)
      : dirPath;
    return rest ? `${rest}/` : "";
  }

  async function getFile(filePath: string): Promise<File> {
    const rel = filePath.startsWith(`${rootKey}/`) ? filePath.slice(rootKey.length + 1) : filePath;
    const file = files.get(rel) ?? files.get(filePath);
    if (!file) throw new Error(`Not a file: ${filePath}`);
    return file;
  }

  return {
    async list(dirPath) {
      const prefix = childPrefix(dirPath);
      const dirs = new Set<string>();
      const out: ListedEntry[] = [];
      for (const [rel, file] of files) {
        if (prefix && !rel.startsWith(prefix)) continue;
        const rest = prefix ? rel.slice(prefix.length) : rel;
        if (!rest) continue;
        const slash = rest.indexOf("/");
        if (slash >= 0) {
          dirs.add(rest.slice(0, slash));
          continue;
        }
        if (isHiddenName(rest)) continue;
        out.push({
          name: rest,
          path: `${dirPath.replace(/\/$/, "")}/${rest}`,
          relative: rest,
          isDirectory: false,
          size: file.size,
          mtime: file.lastModified,
          inode: null,
          device: null,
        });
      }
      for (const name of dirs) {
        if (isHiddenName(name)) continue;
        out.push({
          name,
          path: `${dirPath.replace(/\/$/, "")}/${name}`,
          relative: name,
          isDirectory: true,
          size: 0,
          mtime: 0,
          inode: null,
          device: null,
        });
      }
      return out;
    },
    getFile,
    async read(filePath) {
      const file = await getFile(filePath);
      const buf = new Uint8Array(await file.arrayBuffer());
      return { bytes: buf, size: file.size, mtime: file.lastModified };
    },
    async exists(p) {
      const rel = p.startsWith(`${rootKey}/`) ? p.slice(rootKey.length + 1) : p;
      if (p === rootKey || rel === "") return true;
      if (files.has(rel) || files.has(p)) return true;
      const prefix = `${rel}/`;
      for (const key of files.keys()) {
        if (key.startsWith(prefix) || key === rel) return true;
      }
      return false;
    },
  };
}
