import { kindFromExtension } from "../files/kinds";
import type { FileKind } from "../index/types";
import type { EngineDb } from "./db";

export interface ListedEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  size: number;
  mtime: number;
  extension: string;
  kind: FileKind;
}

export async function listIndexedFolder(
  db: EngineDb,
  dirPath: string
): Promise<ListedEntry[]> {
  const root = normalizeDir(dirPath);
  if (!root) return [];
  const res = await db.query<{
    path: string;
    kind: FileKind;
    size: string | null;
    mtime: number | null;
  }>(
    `SELECT f.path, f.kind, f.size, f.mtime
     FROM files f JOIN drives d ON d.id = f.drive_id
     WHERE d.enabled AND (f.path = $1 OR starts_with(f.path, $1 || '/'))`,
    [root]
  );
  return childrenFromRows(root, res.rows);
}

export function childrenFromRows(
  dirPath: string,
  rows: Array<{
    path: string;
    kind: FileKind;
    size: string | number | null;
    mtime: number | null;
  }>
): ListedEntry[] {
  const root = normalizeDir(dirPath);
  const prefix = `${root}/`;
  const dirs = new Set<string>();
  const entries: ListedEntry[] = [];
  for (const row of rows) {
    const p = row.path.replace(/\\/g, "/");
    if (p === root) continue;
    if (!p.startsWith(prefix)) continue;
    const rest = p.slice(prefix.length);
    const slash = rest.indexOf("/");
    if (slash >= 0) {
      dirs.add(rest.slice(0, slash));
      continue;
    }
    const name = rest;
    const dot = name.lastIndexOf(".");
    const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
    entries.push({
      name,
      path: p,
      isDirectory: false,
      size: row.size == null ? 0 : Number(row.size),
      mtime: row.mtime ?? 0,
      extension,
      kind: row.kind,
    });
  }
  for (const name of dirs) {
    entries.push({
      name,
      path: `${root}/${name}`,
      isDirectory: true,
      size: 0,
      mtime: 0,
      extension: "",
      kind: kindFromExtension("", true),
    });
  }
  entries.sort((a, b) => {
    if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
    return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  });
  return entries;
}

function normalizeDir(dirPath: string): string {
  return dirPath.replace(/\\/g, "/").replace(/\/+$/, "");
}
