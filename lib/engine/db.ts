import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { ltree } from "@electric-sql/pglite/contrib/ltree";
import {
  fingerprint,
  SCHEMA_SQL,
  SCHEMA_SQL_VECTOR,
  SCHEMA_VERSION,
} from "./schema";
import type { DriveRow, FileRow } from "./types";

export type EngineDb = PGlite;

/** Set during migrate so inserts/search cast to the type this PGlite build has. */
export let VECTOR_SQL_TYPE: "halfvec" | "vector" = "halfvec";

export type OpenMode = "memory" | "fs" | "idb" | "opfs";

export interface OpenOptions {
  mode?: OpenMode;
  /** Filesystem directory (Node) or PGlite URL (idb://, opfs://). */
  dataDir?: string;
}

const extensions = { vector, ltree };

export async function openEngineDb(options: OpenOptions = {}): Promise<EngineDb> {
  const mode = options.mode ?? (options.dataDir ? "fs" : "memory");
  try {
    const db = await createPglite(mode, options.dataDir);
    await migrate(db);
    return db;
  } catch (err) {
    if (mode === "memory") throw err;
    // Desktop/CLI must not silently switch to RAM — that index vanishes on quit
    // and the next launch looks like a brand-new install.
    if (mode === "fs") {
      console.warn("Persistent index open failed; retrying.", err);
      try {
        const db = await createPglite(mode, options.dataDir);
        await migrate(db);
        return db;
      } catch (retryErr) {
        console.error("Persistent index open failed.", retryErr);
        throw retryErr;
      }
    }
    console.warn("Persistent index open failed; using in-memory PGlite.", err);
    const db = await createPglite("memory");
    await migrate(db);
    return db;
  }
}

async function createPglite(mode: OpenMode, dataDir?: string): Promise<PGlite> {
  if (mode === "memory") {
    return PGlite.create({ extensions });
  }
  if (mode === "idb") {
    return PGlite.create(dataDir ?? "idb://floodlight-index", { extensions });
  }
  if (mode === "opfs") {
    return PGlite.create(dataDir ?? "opfs://floodlight-index", { extensions });
  }
  if (!dataDir) throw new Error("dataDir is required for fs mode");
  return PGlite.create({ dataDir, extensions });
}

export async function migrate(db: EngineDb): Promise<void> {
  await db.exec("CREATE EXTENSION IF NOT EXISTS vector;");
  await db.exec("CREATE EXTENSION IF NOT EXISTS ltree;");

  const hasHalfvec = await probeHalfvec(db);
  const sql = hasHalfvec ? SCHEMA_SQL : SCHEMA_SQL_VECTOR;
  await db.exec(sql);

  await ensureHnsw(db, hasHalfvec);

  const version = await getMeta(db, "schema_version");
  if (version !== SCHEMA_VERSION) {
    await setMeta(db, "schema_version", SCHEMA_VERSION);
  }
  if (!(await getMeta(db, "fingerprint"))) {
    await setMeta(db, "fingerprint", fingerprint());
  }
  if (!(await getMeta(db, "onboarded"))) {
    await setMeta(db, "onboarded", "0");
  }
  if (!(await getMeta(db, "index_on_battery"))) {
    await setMeta(db, "index_on_battery", "1");
  }
  if (!(await getMeta(db, "launch_at_login"))) {
    await setMeta(db, "launch_at_login", "0");
  }
  VECTOR_SQL_TYPE = hasHalfvec ? "halfvec" : "vector";
  await setMeta(db, "embedding_kind", VECTOR_SQL_TYPE);
}

async function probeHalfvec(db: EngineDb): Promise<boolean> {
  try {
    const res = await db.query<{ ok: number }>(
      "SELECT 1 AS ok FROM pg_type WHERE typname = 'halfvec' LIMIT 1"
    );
    return (res.rows[0]?.ok ?? 0) === 1;
  } catch {
    return false;
  }
}

async function ensureHnsw(db: EngineDb, halfvec: boolean): Promise<void> {
  const ops = halfvec ? "halfvec_cosine_ops" : "vector_cosine_ops";
  try {
    await db.exec(
      `CREATE INDEX IF NOT EXISTS segments_hnsw ON segments USING hnsw (embedding ${ops});`
    );
  } catch {
    // HNSW is optional; exact cosine scan is fine while the index is small.
  }
}

export async function getMeta(db: EngineDb, key: string): Promise<string | null> {
  const res = await db.query<{ value: string }>(
    "SELECT value FROM meta WHERE key = $1",
    [key]
  );
  return res.rows[0]?.value ?? null;
}

export async function setMeta(
  db: Pick<EngineDb, "query">,
  key: string,
  value: string
): Promise<void> {
  await db.query(
    `INSERT INTO meta (key, value) VALUES ($1, $2)
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
    [key, value]
  );
}

export function vecLiteral(vec: Float32Array): string {
  let out = "[";
  for (let i = 0; i < vec.length; i++) {
    if (i > 0) out += ",";
    const n = vec[i];
    out += Number.isFinite(n) ? n.toFixed(6) : "0";
  }
  return out + "]";
}

export function mapDrive(row: {
  id: number | string;
  path: string;
  label: string;
  special: string | null;
  enabled: boolean;
  tree: string;
  added_at: string;
}): DriveRow {
  return {
    id: Number(row.id),
    path: row.path,
    label: row.label,
    special: (row.special as DriveRow["special"]) ?? null,
    enabled: row.enabled,
    tree: row.tree,
    addedAt: row.added_at,
  };
}

export function mapFile(row: {
  id: number | string;
  drive_id: number | string;
  path: string;
  relpath: string | null;
  kind: FileRow["kind"];
  size: number | string | null;
  mtime: number | null;
  inode: number | string | null;
  device: number | string | null;
  state: FileRow["state"];
  detail: string | null;
  info: Record<string, unknown> | string | null;
  indexed_at: string | null;
}): FileRow {
  let info: Record<string, unknown> | null = null;
  if (row.info && typeof row.info === "object") info = row.info;
  else if (typeof row.info === "string") {
    try {
      info = JSON.parse(row.info) as Record<string, unknown>;
    } catch {
      info = null;
    }
  }
  return {
    id: Number(row.id),
    driveId: Number(row.drive_id),
    path: row.path,
    relpath: row.relpath,
    kind: row.kind,
    size: row.size == null ? null : Number(row.size),
    mtime: row.mtime,
    inode: row.inode == null ? null : Number(row.inode),
    device: row.device == null ? null : Number(row.device),
    state: row.state,
    detail: row.detail,
    info,
    indexedAt: row.indexed_at,
  };
}
