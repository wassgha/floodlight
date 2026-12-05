import type { FileKind } from "@/lib/index/types";

const IMAGE = new Set([
  "jpg",
  "jpeg",
  "png",
  "gif",
  "webp",
  "heic",
  "heif",
  "avif",
  "bmp",
  "tif",
  "tiff",
  "svg",
  "raw",
  "cr2",
  "nef",
  "arw",
  "dng",
]);

const VIDEO = new Set([
  "mp4",
  "mov",
  "m4v",
  "mkv",
  "webm",
  "avi",
  "wmv",
  "m2ts",
  "mts",
  "mpeg",
  "mpg",
]);

const AUDIO = new Set([
  "mp3",
  "wav",
  "m4a",
  "aac",
  "flac",
  "ogg",
  "opus",
  "aiff",
  "wma",
]);

const DOCUMENT = new Set([
  "doc",
  "docx",
  "rtf",
  "odt",
  "txt",
  "md",
  "pages",
  "xls",
  "xlsx",
  "csv",
  "ppt",
  "pptx",
  "key",
  "numbers",
]);

const CODE = new Set([
  "js",
  "ts",
  "tsx",
  "jsx",
  "py",
  "rb",
  "go",
  "rs",
  "java",
  "kt",
  "swift",
  "c",
  "cc",
  "cpp",
  "h",
  "hpp",
  "cs",
  "php",
  "sh",
  "zsh",
  "ps1",
  "sql",
  "html",
  "css",
  "scss",
  "json",
  "yml",
  "yaml",
  "toml",
  "xml",
  "ipynb",
]);

const ARCHIVE = new Set(["zip", "tar", "gz", "tgz", "rar", "7z", "bz2"]);

export function isScreenshotName(name: string): boolean {
  return /screenshot|screen[ _-]?shot|screen capture|captura de pantalla/i.test(
    name
  );
}

/** MPEG-TS packets are 188 bytes starting with sync byte 0x47. */
export function isMpegTs(bytes: Uint8Array): boolean {
  if (bytes.length < 188) return false;
  let hits = 0;
  let probes = 0;
  for (let i = 0; i + 188 <= bytes.length && probes < 4; i += 188) {
    probes += 1;
    if (bytes[i] === 0x47) hits += 1;
  }
  return probes > 0 && hits === probes;
}

export function kindFromExtension(
  extension: string,
  isDirectory: boolean
): FileKind {
  if (isDirectory) return "folder";
  const ext = extension.replace(/^\./, "").toLowerCase();
  if (!ext) return "other";
  if (ext === "pdf") return "pdf";
  if (IMAGE.has(ext)) return "image";
  if (VIDEO.has(ext)) return "video";
  if (AUDIO.has(ext)) return "audio";
  if (DOCUMENT.has(ext)) return "doc";
  if (CODE.has(ext)) return "code";
  if (ARCHIVE.has(ext)) return "other";
  return "other";
}

export function classifyKind(
  name: string,
  extension: string,
  isDirectory: boolean,
  sniff?: Uint8Array
): FileKind {
  if (isDirectory) return "folder";
  const ext = extension.replace(/^\./, "").toLowerCase();
  if ((ext === "ts" || ext === "mts") && sniff && isMpegTs(sniff)) return "video";
  const base = kindFromExtension(ext, false);
  if (base === "image" && isScreenshotName(name)) return "screenshot";
  return base;
}

export function kindLabelKey(
  kind: FileKind
):
  | "kind.folder"
  | "kind.image"
  | "kind.screenshot"
  | "kind.video"
  | "kind.audio"
  | "kind.pdf"
  | "kind.document"
  | "kind.code"
  | "kind.archive"
  | "kind.other" {
  switch (kind) {
    case "folder":
      return "kind.folder";
    case "screenshot":
      return "kind.screenshot";
    case "image":
      return "kind.image";
    case "video":
      return "kind.video";
    case "audio":
      return "kind.audio";
    case "pdf":
      return "kind.pdf";
    case "doc":
      return "kind.document";
    case "code":
      return "kind.code";
    default:
      return "kind.other";
  }
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = value >= 10 || unit === 0 ? 0 : 1;
  return `${value.toFixed(digits)} ${units[unit]}`;
}
