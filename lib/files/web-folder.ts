"use client";

import { kindFromExtension } from "./kinds";
import type { FileEntry } from "./types";

export interface PickedWebFolder {
  path: string;
  name: string;
  files: File[];
}

type Listener = (folder: PickedWebFolder) => void;
type FileResolver = (path: string) => Promise<File | null>;

const listeners = new Set<Listener>();
const fileMaps = new Map<string, Map<string, File>>();
const previewUrls = new Map<string, string>();
let input: HTMLInputElement | null = null;
let fileResolver: FileResolver | null = null;

export function setWebFileResolver(fn: FileResolver | null): void {
  fileResolver = fn;
}

export function relativePathOf(file: File, root?: string): string {
  const raw =
    (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
  if (!root) return raw;
  if (raw === root) return file.name;
  if (raw.startsWith(`${root}/`)) return raw.slice(root.length + 1);
  return raw;
}

export function relativePathsOf(files: File[] | undefined, root?: string): string[] | undefined {
  if (!files) return undefined;
  return files.map((file) => relativePathOf(file, root));
}

function relativePath(file: File): string {
  return relativePathOf(file);
}

function rootOf(path: string): string {
  return path.split("/")[0] ?? path;
}

export function folderFromFiles(files: File[]): PickedWebFolder | null {
  if (files.length === 0) return null;
  const rels = files.map(relativePath);
  const top = rels[0].split("/")[0] || "Folder";
  const sameRoot = rels.every((r) => r === top || r.startsWith(`${top}/`));
  const name = sameRoot ? top : "Dropped files";
  const withRel = files.map((file, i) => {
    let rel = rels[i];
    if (!sameRoot) rel = `${name}/${file.name}`;
    else if (rel.startsWith(`${name}/`)) rel = rel.slice(name.length + 1);
    else if (rel === name) rel = file.name;
    const next = file;
    Object.defineProperty(next, "webkitRelativePath", {
      value: `${name}/${rel}`,
      configurable: true,
    });
    return next;
  });
  return { path: name, name, files: withRel };
}

export function rememberFile(path: string, file: File): string {
  const prev = previewUrls.get(path);
  if (prev) URL.revokeObjectURL(prev);
  const url = URL.createObjectURL(file);
  previewUrls.set(path, url);
  const root = rootOf(path);
  const map = fileMaps.get(root) ?? new Map<string, File>();
  const rel = path.startsWith(`${root}/`) ? path.slice(root.length + 1) : file.name;
  map.set(rel, file);
  fileMaps.set(root, map);
  return url;
}

export function rememberWebFolder(folder: PickedWebFolder): void {
  for (const [path, url] of previewUrls) {
    if (!path.startsWith(`${folder.path}/`)) continue;
    URL.revokeObjectURL(url);
    previewUrls.delete(path);
  }
  fileMaps.set(folder.path, new Map());
  for (const file of folder.files) {
    const rel = relativePathOf(file, folder.path);
    rememberFile(`${folder.path}/${rel}`, file);
  }
}

export function filesForWebFolder(path: string): File[] | undefined {
  const root = rootOf(path);
  const files = fileMaps.get(root);
  if (!files) return undefined;
  if (path === root) return [...files.values()];
  const prefix = path.slice(root.length + 1) + "/";
  return [...files].filter(([relative]) => relative.startsWith(prefix)).map(([, file]) => file);
}

export function previewUrlFor(path: string): string | null {
  return previewUrls.get(path) ?? null;
}

export function rememberedFile(path: string): File | null {
  const root = rootOf(path);
  const map = fileMaps.get(root);
  if (!map) return null;
  if (map.has(path)) return map.get(path) ?? null;
  const rel = path.startsWith(`${root}/`) ? path.slice(root.length + 1) : path;
  return map.get(rel) ?? null;
}

export async function resolvePreviewUrl(path: string): Promise<string | null> {
  const existing = previewUrls.get(path);
  if (existing) return existing;
  const mapped = rememberedFile(path);
  if (mapped) return rememberFile(path, mapped);
  const file = await fileResolver?.(path);
  if (file) return rememberFile(path, file);
  return null;
}

export async function openRememberedFile(path: string, pdfPage?: number): Promise<boolean> {
  const url = await resolvePreviewUrl(path);
  if (!url || typeof window === "undefined") return false;
  window.open(pdfPage != null ? `${url}#page=${pdfPage}` : url, "_blank", "noopener,noreferrer");
  return true;
}

export async function listRememberedFolder(dirPath: string): Promise<FileEntry[] | null> {
  const root = fileMaps.has(dirPath) ? dirPath : dirPath.split("/")[0] ?? dirPath;
  const map = fileMaps.get(root);
  if (!map) return null;
  const rest =
    dirPath === root ? "" : dirPath.startsWith(`${root}/`) ? dirPath.slice(root.length + 1) : dirPath;
  const prefix = rest ? `${rest}/` : "";
  const dirs = new Set<string>();
  const entries: FileEntry[] = [];
  for (const [rel, file] of map) {
    if (prefix && !rel.startsWith(prefix)) continue;
    const child = prefix ? rel.slice(prefix.length) : rel;
    if (!child) continue;
    const slash = child.indexOf("/");
    if (slash >= 0) {
      dirs.add(child.slice(0, slash));
      continue;
    }
    const dot = child.lastIndexOf(".");
    const extension = dot > 0 ? child.slice(dot + 1).toLowerCase() : "";
    entries.push({
      name: child,
      path: `${dirPath.replace(/\/$/, "")}/${child}`,
      isDirectory: false,
      size: file.size,
      mtime: file.lastModified,
      extension,
      kind: kindFromExtension(extension, false),
    });
  }
  for (const name of dirs) {
    entries.push({
      name,
      path: `${dirPath.replace(/\/$/, "")}/${name}`,
      isDirectory: true,
      size: 0,
      mtime: 0,
      extension: "",
      kind: "folder",
    });
  }
  entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
  return entries;
}

function emit(files: File[]) {
  const folder = folderFromFiles(files);
  if (!folder) return;
  rememberWebFolder(folder);
  for (const fn of listeners) {
    try {
      fn(folder);
    } catch {
      // Listener errors must not break picking.
    }
  }
}

export function ensureFolderInput(): HTMLInputElement {
  if (typeof document === "undefined") {
    throw new Error("Folder picker is browser-only");
  }
  if (input && document.body.contains(input)) return input;
  input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.setAttribute("webkitdirectory", "");
  input.setAttribute("directory", "");
  input.setAttribute("data-testid", "floodlight-folder-input");
  input.className = "pointer-events-none fixed h-px w-px opacity-0";
  input.tabIndex = -1;
  input.addEventListener("change", () => {
    const files = Array.from(input?.files ?? []);
    if (input) input.value = "";
    emit(files);
  });
  document.body.appendChild(input);
  return input;
}

export function subscribeWebFolder(fn: Listener): () => void {
  listeners.add(fn);
  if (typeof document !== "undefined") ensureFolderInput();
  return () => listeners.delete(fn);
}

export function openWebFolderPicker(): void {
  ensureFolderInput().click();
}

/**
 * Chromium's File System Access picker refuses Desktop/Downloads/Documents
 * ("contains system files"). webkitdirectory can open those folders.
 * Cancel is detected via the input `cancel` event.
 */
export function pickWebFolder(): Promise<PickedWebFolder | null> {
  return new Promise((resolve) => {
    const el = ensureFolderInput();
    let settled = false;
    const finish = (folder: PickedWebFolder | null) => {
      if (settled) return;
      settled = true;
      listeners.delete(onFolder);
      el.removeEventListener("cancel", onCancel);
      resolve(folder);
    };
    const onFolder: Listener = (folder) => finish(folder);
    const onCancel = () => finish(null);
    listeners.add(onFolder);
    el.addEventListener("cancel", onCancel);
    el.click();
  });
}

export function filesFromDrop(data: DataTransfer | null): File[] {
  if (!data) return [];
  return Array.from(data.files ?? []);
}
