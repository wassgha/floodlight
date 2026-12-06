import { INDEXABLE, SKIP_DIRS } from "./constants";
import type { FsAdapter, ListedEntry } from "./fs-access";
import { classifyKind, isMpegTs } from "../files/kinds";
import type { FileKind } from "../index/types";
import type { KindCounts } from "./types";

export interface CrawledFile {
  path: string;
  relative: string;
  name: string;
  kind: FileKind;
  size: number;
  mtime: number;
  inode: number | null;
  device: number | null;
}

const ETA_SEC: Record<string, number> = {
  screenshot: 0.12,
  image: 0.08,
  pdf: 0.45,
  doc: 0.2,
  audio: 1.2,
  video: 8,
};

export async function crawlDrive(
  adapter: FsAdapter,
  root: string,
  options: { maxFiles?: number; onUnreadable?: (path: string) => void } = {}
): Promise<CrawledFile[]> {
  const out: CrawledFile[] = [];
  const max = options.maxFiles ?? 500_000;
  const stack: Array<{ abs: string; rel: string }> = [{ abs: root, rel: "" }];

  while (stack.length > 0 && out.length < max) {
    const { abs, rel } = stack.pop()!;
    let entries: ListedEntry[];
    try {
      entries = await adapter.list(abs);
    } catch {
      options.onUnreadable?.(abs);
      continue;
    }
    for (const entry of entries) {
      if (entry.isDirectory) {
        if (SKIP_DIRS.has(entry.name)) continue;
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        stack.push({ abs: entry.path, rel: childRel });
        continue;
      }
      const ext = extensionOf(entry.name);
      let sniff: Uint8Array | undefined;
      if (ext === "ts") {
        try {
          const head = await adapter.read(entry.path, 564);
          sniff = head.bytes;
        } catch {
          sniff = undefined;
        }
      }
      const kind = classifyKind(entry.name, ext, false, sniff);
      if (!INDEXABLE.has(kind)) continue;
      out.push({
        path: entry.path,
        relative: rel ? `${rel}/${entry.name}` : entry.name,
        name: entry.name,
        kind,
        size: entry.size,
        mtime: entry.mtime,
        inode: entry.inode,
        device: entry.device,
      });
      if (out.length >= max) break;
    }
  }
  return out;
}

export function countKinds(files: CrawledFile[]): KindCounts {
  const counts: KindCounts = {
    screenshot: 0,
    image: 0,
    pdf: 0,
    doc: 0,
    audio: 0,
    video: 0,
    other: 0,
    total: 0,
    etaSec: 0,
  };
  for (const f of files) {
    counts.total += 1;
    if (f.kind === "screenshot") counts.screenshot += 1;
    else if (f.kind === "image") counts.image += 1;
    else if (f.kind === "pdf") counts.pdf += 1;
    else if (f.kind === "doc") counts.doc += 1;
    else if (f.kind === "audio") counts.audio += 1;
    else if (f.kind === "video") counts.video += 1;
    else counts.other += 1;
    counts.etaSec += ETA_SEC[f.kind] ?? 0.05;
  }
  counts.etaSec = Math.round(counts.etaSec);
  return counts;
}

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "";
  return name.slice(dot + 1).toLowerCase();
}

export { isMpegTs };
