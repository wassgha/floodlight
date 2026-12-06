import { kindFromExtension } from "./kinds";
import type { FileEntry, FileSource, FsResult, SpecialFolder } from "./types";

function mapDesktopEntries(raw: unknown[]): FileEntry[] {
  const entries: FileEntry[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object") continue;
    const item = row as {
      name?: unknown;
      path?: unknown;
      isDirectory?: unknown;
      size?: unknown;
      mtime?: unknown;
      extension?: unknown;
    };
    if (typeof item.name !== "string" || typeof item.path !== "string") continue;
    const isDirectory = item.isDirectory === true;
    const extension = typeof item.extension === "string" ? item.extension : "";
    entries.push({
      name: item.name,
      path: item.path,
      isDirectory,
      size: typeof item.size === "number" ? item.size : 0,
      mtime: typeof item.mtime === "number" ? item.mtime : 0,
      extension,
      kind: kindFromExtension(extension, isDirectory),
    });
  }
  return entries;
}

function desktopSource(): FileSource {
  const fs = window.floodlightDesktop!.fs!;
  return {
    kind: "desktop",
    async special(name) {
      const res = await fs.special(name);
      if (!res.ok) return res;
      return { ok: true, path: String(res.path ?? "") };
    },
    async list(dirPath) {
      const res = await fs.list(dirPath);
      if (!res.ok) return res;
      const entries = mapDesktopEntries(Array.isArray(res.entries) ? res.entries : []);
      return { ok: true, entries, path: String(res.path ?? dirPath) };
    },
    async parent(filePath) {
      const res = await fs.parent(filePath);
      if (!res.ok) return res;
      return { ok: true, path: typeof res.path === "string" ? res.path : null };
    },
    open: (filePath, pdfPage) => pdfPage != null && window.floodlightDesktop?.openAt
      ? window.floodlightDesktop.openAt(filePath, pdfPage)
      : fs.open(filePath),
    reveal: (filePath) => fs.reveal(filePath),
    async pickFolder(defaultPath) {
      const res = await fs.pickFolder(defaultPath);
      if (!res.ok) return res;
      return {
        ok: true,
        path: String(res.path ?? ""),
        name: String(res.name ?? ""),
      };
    },
  };
}

type DirectoryHandle = {
  name: string;
  kind: "directory";
  entries: () => AsyncIterableIterator<[string, FileSystemHandle]>;
  getDirectoryHandle: (name: string) => Promise<DirectoryHandle>;
  getFileHandle: (name: string) => Promise<FileSystemFileHandle>;
  queryPermission?: (descriptor: { mode: "read" }) => Promise<PermissionState>;
  requestPermission?: (descriptor: { mode: "read" }) => Promise<PermissionState>;
};

type FileSystemHandle = DirectoryHandle | FileSystemFileHandle;

const browserRoots = new Map<string, DirectoryHandle>();

function browserPath(rootName: string, relative: string): string {
  if (!relative) return rootName;
  return `${rootName}/${relative}`;
}

function splitBrowserPath(path: string): { root: string; rest: string[] } {
  const parts = path.split("/").filter(Boolean);
  return { root: parts[0] ?? "", rest: parts.slice(1) };
}

async function walkHandle(path: string): Promise<DirectoryHandle | null> {
  const { root, rest } = splitBrowserPath(path);
  let handle = browserRoots.get(root);
  if (!handle) return null;
  for (const part of rest) {
    try {
      handle = await handle.getDirectoryHandle(part);
    } catch {
      return null;
    }
  }
  return handle;
}

async function fileFromHandle(path: string): Promise<File | null> {
  const { root, rest } = splitBrowserPath(path);
  if (rest.length === 0) return null;
  let dir = browserRoots.get(root);
  if (!dir) return null;
  const fileName = rest[rest.length - 1];
  for (const part of rest.slice(0, -1)) {
    try {
      dir = await dir.getDirectoryHandle(part);
    } catch {
      return null;
    }
  }
  try {
    const handle = await dir.getFileHandle(fileName);
    return await handle.getFile();
  } catch {
    return null;
  }
}

async function listBrowser(dirPath: string): Promise<FsResult<{ entries: FileEntry[]; path: string }>> {
  const handle = await walkHandle(dirPath);
  if (!handle) {
    const { listRememberedFolder } = await import("./web-folder");
    const remembered = await listRememberedFolder(dirPath);
    if (remembered) return { ok: true, entries: remembered, path: dirPath };
    return { ok: false, code: "not-found" };
  }
  const { rememberFile } = await import("./web-folder");
  const entries: FileEntry[] = [];
  try {
    for await (const [name, child] of handle.entries()) {
      if (name.startsWith(".")) continue;
      const isDirectory = child.kind === "directory";
      let size = 0;
      let mtime = 0;
      let extension = "";
      if (!isDirectory && "getFile" in child) {
        try {
          const file = await (child as FileSystemFileHandle).getFile();
          size = file.size;
          mtime = file.lastModified;
          const dot = name.lastIndexOf(".");
          extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
          rememberFile(browserPath(dirPath, name), file);
        } catch {
          // Skip unreadable files.
          continue;
        }
      }
      entries.push({
        name,
        path: browserPath(dirPath, name),
        isDirectory,
        size,
        mtime,
        extension,
        kind: kindFromExtension(extension, isDirectory),
      });
    }
  } catch (err) {
    return {
      ok: false,
      code: err instanceof DOMException && err.name === "NotAllowedError" ? "denied" : "failed",
      detail: err instanceof Error ? err.message : String(err),
    };
  }
  entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
  return { ok: true, entries, path: dirPath };
}

function browserSource(): FileSource {
  return {
    kind: "browser",
    async special() {
      return { ok: false, code: "unsupported" };
    },
    list: listBrowser,
    async parent(filePath) {
      const slash = filePath.lastIndexOf("/");
      if (slash <= 0) return { ok: true, path: null };
      return { ok: true, path: filePath.slice(0, slash) };
    },
    async open(filePath, pdfPage) {
      const { openRememberedFile } = await import("./web-folder");
      if (await openRememberedFile(filePath, pdfPage)) return { ok: true };
      return { ok: false, code: "unsupported" };
    },
    async reveal() {
      return { ok: false, code: "unsupported" };
    },
    async pickFolder(defaultPath) {
      const picker = (window as Window & {
        showDirectoryPicker?: (options: { startIn: string; mode: "read" }) => Promise<DirectoryHandle>;
      }).showDirectoryPicker;
      if (picker && defaultPath && ["pictures", "videos", "music"].includes(defaultPath)) {
        try {
          const root = await picker.call(window, { startIn: defaultPath, mode: "read" });
          const files: File[] = [];
          async function collect(dir: DirectoryHandle, path: string) {
            for await (const [name, child] of dir.entries()) {
              if (name.startsWith(".")) continue;
              const relative = `${path}/${name}`;
              if (child.kind === "directory") {
                await collect(child, relative);
              } else {
                const file = await child.getFile();
                Object.defineProperty(file, "webkitRelativePath", { value: relative, configurable: true });
                files.push(file);
              }
            }
          }
          await collect(root, root.name);
          const folder = { path: root.name, name: root.name, files };
          const { rememberWebFolder } = await import("./web-folder");
          rememberWebFolder(folder);
          browserRoots.set(root.name, root);
          return { ok: true, ...folder };
        } catch (error) {
          return { ok: false, code: error instanceof DOMException && error.name === "AbortError" ? "cancelled" : "denied" };
        }
      }
      // Chrome's showDirectoryPicker refuses Desktop/Downloads/Documents
      // ("contains system files"); webkitdirectory can open those folders.
      const { pickWebFolder } = await import("./web-folder");
      const folder = await pickWebFolder();
      if (!folder) return { ok: false, code: "cancelled" };
      return { ok: true, path: folder.path, name: folder.name, files: folder.files };
    },
  };
}

let browser: FileSource | null = null;

export function getFileSource(): FileSource | null {
  if (typeof window === "undefined") return null;
  if (window.floodlightDesktop?.fs) return desktopSource();
  if (!browser) {
    browser = browserSource();
    void import("./web-folder").then(({ setWebFileResolver }) => {
      setWebFileResolver(fileFromHandle);
    });
  }
  return browser;
}

export function canPickFolder(): boolean {
  if (typeof window === "undefined") return false;
  if (window.floodlightDesktop?.fs) return true;
  return true;
}

export type { FileEntry, FileSource, FsResult, SpecialFolder };
