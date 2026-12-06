import type { EngineDb } from "./db";
import { vecLiteral, VECTOR_SQL_TYPE } from "./db";
import { getDrive, listDrives } from "./drives";
import { crawlDrive, countKinds, type CrawledFile } from "./crawl";
import type { Embedder } from "./embedder";
import { extractFile, indexOrder } from "./extract";
import type { FsAdapter } from "./fs-access";
import { pathToLtree } from "./ltree";
import type { DriveProgress, EngineEvent, KindCounts } from "./types";
import { IMAGE_BATCH } from "./constants";

export interface IndexerOptions {
  adapter: FsAdapter;
  embedder: Embedder;
  onEvent?: (event: EngineEvent) => void;
  shouldPause?: () => boolean;
  /** Stop cooperative loop. */
  isCancelled?: () => boolean;
}

export class Indexer {
  private paused = false;
  constructor(
    private db: EngineDb,
    private options: IndexerOptions
  ) {}

  pause(): void {
    this.paused = true;
  }
  resume(): void {
    this.paused = false;
  }

  async preview(path: string): Promise<KindCounts> {
    const files = await crawlDrive(this.options.adapter, path, { maxFiles: 20_000 });
    return countKinds(files);
  }

  async run(driveId?: number, retryFailures = true): Promise<void> {
    const processed = new Set<number>();
    const want = driveId == null ? null : Number(driveId);
    const single = want != null && Number.isFinite(want);
    while (!this.options.isCancelled?.()) {
      const drives = (await listDrives(this.db)).filter((d) => d.enabled);
      const selected = single ? drives.filter((d) => d.id === want) : drives;
      const remaining = selected.filter((d) => !processed.has(d.id));
      for (const drive of remaining) {
        this.emitIndex(drive.id, drive.label, 0, 0, "waiting", null, null, drive.path);
      }
      const next = remaining[0];
      if (!next) break;
      processed.add(next.id);
      await this.runDrive(next.id, next.path, next.label, retryFailures);
      if (single) break;
    }
  }

  private async runDrive(driveId: number, root: string, label: string, retryFailures: boolean): Promise<void> {
    const live = await getDrive(this.db, Number(driveId));
    if (!live || !live.enabled) {
      console.warn("[floodlight] skip missing drive", driveId);
      return;
    }
    // Browser folder grants are session-scoped. Preserve the previous index
    // when a later session cannot list a previously selected root.
    if (!(await this.options.adapter.exists(live.path))) return;
    driveId = live.id;
    root = live.path;
    label = live.label;
    this.emitIndex(driveId, label, 0, 1, "crawling", null, null, root);
    const unreadable: string[] = [];
    const crawled = await crawlDrive(this.options.adapter, root, {
      onUnreadable: (path) => unreadable.push(path),
    });
    try {
      await this.syncFiles(driveId, crawled, unreadable);
    } catch (err) {
      console.error("[floodlight] file sync failed", root, err);
      this.emitIndex(driveId, label, 0, 0, "error", null, null, root);
      return;
    }
    const pending = await this.pendingFiles(driveId, retryFailures);
    const ordered = pending.sort(
      (a, b) => indexOrder(a.kind) - indexOrder(b.kind) || a.path.localeCompare(b.path)
    );
    const total = ordered.length;
    const started = Date.now();
    let done = 0;
    let i = 0;
    while (i < ordered.length) {
      if (this.options.isCancelled?.()) return;
      while (this.paused || this.options.shouldPause?.()) {
        await sleep(250);
        if (this.options.isCancelled?.()) return;
      }
      const batch: typeof ordered = [];
      const first = ordered[i];
      if (first.kind === "image" || first.kind === "screenshot") {
        while (
          i < ordered.length &&
          batch.length < IMAGE_BATCH &&
          (ordered[i].kind === "image" || ordered[i].kind === "screenshot")
        ) {
          batch.push(ordered[i]);
          i += 1;
        }
      } else {
        batch.push(first);
        i += 1;
      }
      await Promise.all(
        batch.map(async (file) => {
          try {
            await this.indexOne(file);
          } catch (err) {
            console.warn("[floodlight] index failed", file.path, err);
            try {
              await this.db.query(
                `UPDATE files SET state = 'failed', detail = $1 WHERE id = $2`,
                [pgText(err instanceof Error ? err.message : String(err)), file.id]
              );
            } catch {
              // Keep crawling even if the error row cannot be written.
            }
          }
        })
      );
      done += batch.length;
      const elapsed = (Date.now() - started) / 1000;
      const rate = done / Math.max(elapsed, 0.2);
      const etaSec = rate > 0 ? Math.round((total - done) / rate) : null;
      const last = batch[batch.length - 1];
      this.emitIndex(driveId, label, done, total, "indexing", last?.name ?? null, etaSec, root);
    }
    this.emitIndex(driveId, label, total, total, "done", null, 0, root);
  }

  private emitIndex(
    driveId: number,
    label: string,
    done: number,
    total: number,
    state: DriveProgress["state"],
    fileName: string | null,
    etaSec: number | null = null,
    path?: string
  ): void {
    this.options.onEvent?.({
      phase: "index",
      mountId: driveId,
      label,
      path,
      done,
      total,
      etaSec,
      fileName,
      state,
    });
  }

  private async syncFiles(driveId: number, crawled: CrawledFile[], unreadable: string[]): Promise<void> {
    const id = Number(driveId);
    if (!Number.isFinite(id) || id < 1) return;
    const present = await this.db.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM drives WHERE id = $1",
      [id]
    );
    if (Number(present.rows[0]?.n ?? 0) < 1) {
      console.warn("[floodlight] skip file sync; drive missing", id);
      return;
    }
    const existing = await this.db.query<{
      id: string;
      path: string;
      mtime: number | null;
      inode: string | null;
      device: string | null;
      size: string | null;
    }>(
      "SELECT id, path, mtime, inode, device, size FROM files WHERE drive_id = $1",
      [id]
    );
    const byPath = new Map(existing.rows.map((r) => [r.path, r]));
    const byInode = new Map<string, (typeof existing.rows)[0]>();
    for (const row of existing.rows) {
      if (row.inode != null && row.device != null) {
        byInode.set(`${row.device}:${row.inode}`, row);
      }
    }
    const seen = new Set(crawled.map((file) => file.path));
    const movedIds = new Set<string>();
    await this.db.transaction(async (tx) => {
      for (const file of crawled) {
        const inodeKey =
          file.inode != null && file.device != null
            ? `${file.device}:${file.inode}`
            : null;
        const moved = inodeKey ? byInode.get(inodeKey) : undefined;
        const current = byPath.get(file.path);
        const rel = pathToLtree(file.relative);
        if (!current && moved && !seen.has(moved.path) && !movedIds.has(moved.id)) {
          await tx.query(
            `UPDATE files SET path = $1, relpath = $2::ltree, mtime = $3, size = $4, kind = $5,
              state = 'pending', info = NULL WHERE id = $6`,
            [file.path, rel, file.mtime, file.size, file.kind, Number(moved.id)]
          );
          movedIds.add(moved.id);
          await tx.query("DELETE FROM segments WHERE file_id = $1", [Number(moved.id)]);
          continue;
        }
        if (!current) {
          await tx.query(
            `INSERT INTO files (drive_id, path, relpath, kind, size, mtime, inode, device, state)
             VALUES ($1, $2, $3::ltree, $4, $5, $6, $7, $8, 'pending')
             ON CONFLICT (drive_id, path) DO UPDATE SET
               mtime = excluded.mtime,
               size = excluded.size,
               kind = excluded.kind,
               state = 'pending'`,
            [
              id,
              file.path,
              rel,
              file.kind,
              file.size,
              file.mtime,
              file.inode,
              file.device,
            ]
          );
          continue;
        }
        const changed =
          Number(current.mtime ?? 0) !== file.mtime ||
          Number(current.size ?? 0) !== file.size ||
          (current.inode !== null && file.inode !== null && Number(current.inode) !== file.inode);
        if (changed) {
          await tx.query(
            `UPDATE files SET mtime = $1, size = $2, kind = $3, state = 'pending',
              relpath = $4::ltree, inode = $5, device = $6 WHERE id = $7`,
            [
              file.mtime,
              file.size,
              file.kind,
              rel,
              file.inode,
              file.device,
              Number(current.id),
            ]
          );
          await tx.query("DELETE FROM segments WHERE file_id = $1", [
            Number(current.id),
          ]);
        }
      }
      for (const row of existing.rows) {
        const normalized = row.path.replace(/\\/g, "/");
        if (!seen.has(row.path) && !movedIds.has(row.id) && !unreadable.some((path) => {
          const prefix = path.replace(/\\/g, "/").replace(/\/$/, "");
          return normalized === prefix || normalized.startsWith(prefix + "/");
        })) {
          await tx.query("DELETE FROM files WHERE id = $1", [Number(row.id)]);
        }
      }
    });
  }

  private async pendingFiles(driveId: number, retryFailures: boolean): Promise<
    Array<{ id: number; path: string; name: string; kind: CrawledFile["kind"]; state: string; info: Record<string, unknown> | null }>
  > {
    const res = await this.db.query<{
      id: string;
      path: string;
      kind: CrawledFile["kind"];
      state: string;
      info: Record<string, unknown> | null;
    }>(
      `SELECT id, path, kind, state, info FROM files
       WHERE drive_id = $1 AND (state IN ('pending', 'partial') OR ($2::boolean AND state = 'failed'))
       ORDER BY id`,
      [driveId, retryFailures]
    );
    return res.rows.map((r) => ({
      id: Number(r.id),
      path: r.path,
      name: r.path.replace(/\\/g, "/").split("/").pop() ?? r.path,
      kind: r.kind,
      state: r.state,
      info: r.info,
    }));
  }

  private async indexOne(file: {
    id: number;
    path: string;
    name: string;
    kind: CrawledFile["kind"];
    state: string;
    info: Record<string, unknown> | null;
  }): Promise<void> {
    const continueFrom =
      file.state === "partial" && typeof file.info?.read_to === "number"
        ? Number(file.info.read_to)
        : 0;
    const extracted = await extractFile(
      this.options.adapter,
      { path: file.path, name: file.name, kind: file.kind },
      this.options.embedder,
      { continueFrom }
    );
    await this.db.transaction(async (tx) => {
      if (continueFrom === 0) {
        await tx.query("DELETE FROM segments WHERE file_id = $1", [file.id]);
      }
      const segments = extracted.segments;
      await tx.query(
        `INSERT INTO segments (file_id, kind, modality, loc, loc_end, excerpt, body, embedding)
         SELECT $1, kind, modality, loc, loc_end, excerpt, body, embedding::${VECTOR_SQL_TYPE}
         FROM unnest($2::text[], $3::text[], $4::float8[], $5::float8[],
                     $6::text[], $7::text[], $8::text[])
           AS batch(kind, modality, loc, loc_end, excerpt, body, embedding)`,
        [
          file.id,
          segments.map((seg) => seg.kind),
          segments.map((seg) => seg.modality),
          segments.map((seg) => seg.loc),
          segments.map((seg) => seg.locEnd),
          segments.map((seg) => pgText(seg.excerpt)),
          segments.map((seg) => pgText(seg.body)),
          segments.map((seg) => seg.embedding ? vecLiteral(seg.embedding) : null),
        ]
      );
      await tx.query(
        `UPDATE files SET state = $1, detail = $2, info = $3::jsonb, indexed_at = now()
         WHERE id = $4`,
        [
          extracted.state,
          pgText(extracted.detail),
          JSON.stringify(extracted.info),
          file.id,
        ]
      );
    });
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/** PGlite rejects NUL bytes in text columns (`invalid byte sequence for encoding "UTF8": 0x00`). */
function pgText(value: string | null | undefined): string | null {
  if (value == null) return null;
  return value.replace(/\0/g, "");
}
