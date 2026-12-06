import type { FileKind } from "@/lib/index/types";

export type SpecialFolder =
  | "home"
  | "desktop"
  | "documents"
  | "downloads"
  | "pictures"
  | "videos"
  | "music";

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  mtime: number;
  extension: string;
  kind: FileKind;
}

export type FsFailure = "not-found" | "denied" | "failed" | "cancelled" | "unsupported";

export type FsResult<T = object> =
  | ({ ok: true } & T)
  | { ok: false; code: FsFailure; detail?: string };

export interface FileSource {
  readonly kind: "desktop" | "browser";
  special(name: SpecialFolder): Promise<FsResult<{ path: string }>>;
  list(dirPath: string): Promise<FsResult<{ entries: FileEntry[]; path: string }>>;
  parent(filePath: string): Promise<FsResult<{ path: string | null }>>;
  open(filePath: string, pdfPage?: number): Promise<FsResult>;
  reveal(filePath: string): Promise<FsResult>;
  pickFolder(defaultPath?: string): Promise<FsResult<{ path: string; name: string; files?: File[] }>>;
}
