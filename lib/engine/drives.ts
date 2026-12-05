import { basename } from "node:path";
import type { EngineDb } from "./db";
import { mapDrive } from "./db";
import { driveTree, ltreeLabel } from "./ltree";
import type { DriveRow, DriveSpecial } from "./types";

export async function listDrives(db: EngineDb): Promise<DriveRow[]> {
  const res = await db.query<{
    id: string;
    path: string;
    label: string;
    special: string | null;
    enabled: boolean;
    tree: string;
    added_at: string;
  }>("SELECT id, path, label, special, enabled, tree::text AS tree, added_at FROM drives ORDER BY id");
  return res.rows.map(mapDrive);
}

export async function getDrive(db: EngineDb, id: number): Promise<DriveRow | null> {
  const res = await db.query<{
    id: string;
    path: string;
    label: string;
    special: string | null;
    enabled: boolean;
    tree: string;
    added_at: string;
  }>(
    "SELECT id, path, label, special, enabled, tree::text AS tree, added_at FROM drives WHERE id = $1",
    [id]
  );
  return res.rows[0] ? mapDrive(res.rows[0]) : null;
}

export async function addDrive(
  db: EngineDb,
  path: string,
  options: { label?: string; special?: DriveSpecial } = {}
): Promise<DriveRow> {
  const existing = await db.query<{ id: string }>(
    "SELECT id FROM drives WHERE path = $1",
    [path]
  );
  if (existing.rows[0]) {
    const row = await getDrive(db, Number(existing.rows[0].id));
    if (row) return row;
  }
  const label = options.label?.trim() || basename(path.replace(/\\/g, "/")) || path;
  const special = options.special ?? null;
  const placeholder = `d.tmp_${Date.now()}_${ltreeLabel(label)}`;
  const inserted = await db.query<{ id: string }>(
    `INSERT INTO drives (path, label, special, tree)
     VALUES ($1, $2, $3, $4::ltree)
     RETURNING id`,
    [path, label, special, placeholder]
  );
  const id = Number(inserted.rows[0].id);
  const tree = driveTree(special, id);
  await db.query("UPDATE drives SET tree = $1::ltree WHERE id = $2", [tree, id]);
  const row = await getDrive(db, id);
  if (!row) throw new Error("Failed to add drive");
  return row;
}

export async function removeDrive(db: EngineDb, id: number): Promise<boolean> {
  const res = await db.query("DELETE FROM drives WHERE id = $1", [id]);
  return (res.affectedRows ?? 0) > 0;
}

export async function setDriveEnabled(
  db: EngineDb,
  id: number,
  enabled: boolean
): Promise<void> {
  await db.query("UPDATE drives SET enabled = $1 WHERE id = $2", [enabled, id]);
}

export async function hasAnyDrive(db: EngineDb): Promise<boolean> {
  const res = await db.query<{ n: string }>("SELECT count(*)::text AS n FROM drives");
  return Number(res.rows[0]?.n ?? 0) > 0;
}
