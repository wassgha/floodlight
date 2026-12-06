import { openEngineDb, getMeta, setMeta, type EngineDb, type OpenOptions } from "./db";
import {
  addDrive,
  hasAnyDrive,
  listDrives,
  removeDrive,
  setDriveEnabled,
} from "./drives";
import { createEmbedder, type Embedder } from "./embedder";
import { createNodeAdapter, type FsAdapter } from "./fs-access";
import { Indexer } from "./indexer";
import { fingerprint } from "./schema";
import { listIndexedFolder, type ListedEntry } from "./list-path";
import { hybridSearch } from "./search";
import type {
  DriveProgress,
  DriveSpecial,
  EngineEvent,
  EngineStatus,
  KindCounts,
  ModelProgress,
  SearchHit,
  SearchOptions,
} from "./types";

export interface EngineHostOptions extends OpenOptions {
  adapter?: FsAdapter;
  embedder?: Embedder;
  onEvent?: (event: EngineEvent) => void;
  /** Pause first-pass indexing when on battery. */
  isOnBattery?: () => boolean;
}

export class EngineHost {
  db: EngineDb | null = null;
  private adapter: FsAdapter | null;
  private embedder: Embedder;
  private indexer: Indexer | null = null;
  private indexing: Promise<void> | null = null;
  private cancelled = false;
  private paused = false;
  private model: ModelProgress = {
    phase: "model",
    percent: 0,
    file: null,
    status: "idle",
  };
  private driveProgress = new Map<number, DriveProgress>();
  private listeners = new Set<(event: EngineEvent) => void>();

  constructor(private options: EngineHostOptions = {}) {
    this.adapter = options.adapter ?? null;
    this.embedder = options.embedder ?? createEmbedder();
    if (options.onEvent) this.listeners.add(options.onEvent);
  }

  onEvent(fn: (event: EngineEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(event: EngineEvent): void {
    for (const fn of this.listeners) {
      try {
        fn(event);
      } catch {
        // Listener errors must not stop indexing.
      }
    }
  }

  async open(): Promise<void> {
    if (this.db) return;
    this.db = await openEngineDb(this.options);
    if (!this.adapter) this.adapter = await createNodeAdapter();
    this.indexer = new Indexer(this.db, {
      adapter: this.adapter,
      embedder: this.embedder,
      onEvent: (event) => {
        if (event.phase === "index") {
          const prev = this.driveProgress.get(event.mountId);
          this.driveProgress.set(event.mountId, {
            driveId: event.mountId,
            label: event.label,
            path: event.path ?? prev?.path ?? "",
            done: event.done,
            total: event.total,
            etaSec: event.etaSec,
            fileName: event.fileName,
            state:
              event.state ??
              (event.done >= event.total && event.total > 0 ? "done" : "indexing"),
          });
        }
        this.emit(event);
      },
      shouldPause: () => {
        if (this.paused) return true;
        const onBattery = this.options.isOnBattery?.() ?? false;
        if (!onBattery) return false;
        // Honour the toggle: pause first-pass when on battery.
        return this.indexOnBatteryCached === false;
      },
      isCancelled: () => this.cancelled,
    });
    void this.embedder.load((event) => {
      this.model = event;
      this.emit(event);
    }).then(async () => {
      await this.syncFingerprint();
      // Let the ready event flush before the first ONNX inference.
      await new Promise((r) => setTimeout(r, 50));
      await this.resumePendingIndex();
    });
  }

  private fingerprintKey(): string {
    return `${fingerprint()}|${this.embedder.mock ? "mock" : "gemma"}`;
  }

  /** Extractor/model rev changes require a rebuild; mock↔real suffix alone does not. */
  private shouldInvalidate(stored: string, current: string): boolean {
    const base = (value: string) => value.replace(/\|(mock|gemma)$/, "");
    if (base(stored) !== base(current)) return true;
    return stored.endsWith("|mock") && current.endsWith("|gemma");
  }

  private async syncFingerprint(): Promise<void> {
    if (!this.db) return;
    const current = this.fingerprintKey();
    const stored = await getMeta(this.db, "fingerprint");
    await this.db.transaction(async (tx) => {
      if (stored && this.shouldInvalidate(stored, current)) {
        await tx.query("UPDATE segments SET embedding = NULL WHERE embedding IS NOT NULL");
        await tx.query(
          "UPDATE files SET state = 'pending' WHERE state IN ('done', 'partial', 'failed')"
        );
      }
      await setMeta(tx, "fingerprint", current);
    });
  }

  private async resumePendingIndex(): Promise<void> {
    if (!this.db) return;
    if ((await getMeta(this.db, "onboarded")) !== "1") return;
    const pending = await this.db.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM files WHERE state IN ('pending', 'partial') OR (state = 'failed' AND kind = 'video')`
    );
    if (Number(pending.rows[0]?.n ?? 0) > 0) void this.index();
  }

  private indexOnBatteryCached = true;

  async status(): Promise<EngineStatus> {
    await this.open();
    const db = this.db!;
    const drives = await listDrives(db);
    const indexed = await db.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM files WHERE state IN ('done', 'partial')"
    );
    const pending = await db.query<{ n: string }>(
      "SELECT count(*)::text AS n FROM files WHERE state IN ('pending', 'partial')"
    );
    const onboarded = (await getMeta(db, "onboarded")) === "1";
    const indexOnBattery = (await getMeta(db, "index_on_battery")) !== "0";
    this.indexOnBatteryCached = indexOnBattery;
    const launchAtLogin = (await getMeta(db, "launch_at_login")) === "1";
    const progress: DriveProgress[] = [];
    for (const d of drives) {
      const live = this.driveProgress.get(d.id);
      if (live) {
        progress.push({ ...live, path: d.path, label: d.label });
        continue;
      }
      const counts = await db.query<{ done: string; total: string }>(
        `SELECT
           count(*) FILTER (WHERE state IN ('done'))::text AS done,
           count(*)::text AS total
         FROM files WHERE drive_id = $1`,
        [d.id]
      );
      const done = Number(counts.rows[0]?.done ?? 0);
      const total = Number(counts.rows[0]?.total ?? 0);
      progress.push({
        driveId: d.id,
        label: d.label,
        path: d.path,
        done,
        total,
        etaSec: null,
        fileName: null,
        state:
          this.model.status === "downloading" || this.model.status === "loading"
            ? "waiting"
            : total === 0
              ? "idle"
              : done >= total
                ? "done"
                : "idle",
      });
    }
    return {
      ready: true,
      paused: this.paused,
      onBattery: this.options.isOnBattery?.() ?? false,
      onboarded,
      indexOnBattery,
      launchAtLogin,
      fingerprint: (await getMeta(db, "fingerprint")) ?? fingerprint(),
      model: {
        ...this.model,
        visual: this.embedder.ready && !this.embedder.mock && this.embedder.visual,
      },
      drives: progress,
      filesIndexed: Number(indexed.rows[0]?.n ?? 0),
      filesPending: Number(pending.rows[0]?.n ?? 0),
    };
  }

  async listDrives() {
    await this.open();
    return listDrives(this.db!);
  }

  async addDrive(path: string, options: { label?: string; special?: DriveSpecial } = {}) {
    await this.open();
    const drive = await addDrive(this.db!, path, options);
    return drive;
  }

  async removeDrive(id: number) {
    await this.open();
    return removeDrive(this.db!, id);
  }

  async setDriveEnabled(id: number, enabled: boolean) {
    await this.open();
    await setDriveEnabled(this.db!, id, enabled);
  }

  async previewCounts(path: string): Promise<KindCounts> {
    await this.open();
    return this.indexer!.preview(path);
  }

  async index(driveId?: number): Promise<void> {
    await this.open();
    if (this.indexing) return this.indexing;
    this.cancelled = false;
    this.paused = false;
    this.indexing = this.indexer!.run(driveId)
      .catch((err) => {
        console.error("[floodlight] index failed", err);
      })
      .finally(() => {
        this.indexing = null;
      });
    return this.indexing;
  }

  pause(): void {
    this.paused = true;
    this.indexer?.pause();
    this.emit({ phase: "status", paused: true, onBattery: this.options.isOnBattery?.() ?? false });
  }

  resume(): void {
    this.paused = false;
    this.indexer?.resume();
    this.emit({ phase: "status", paused: false, onBattery: this.options.isOnBattery?.() ?? false });
  }

  async search(options: SearchOptions): Promise<SearchHit[]> {
    await this.open();
    return hybridSearch(this.db!, this.embedder, options);
  }

  async listPath(dirPath: string): Promise<ListedEntry[]> {
    await this.open();
    return listIndexedFolder(this.db!, dirPath);
  }

  async onboard(input: {
    drives: Array<{ path: string; label?: string; special?: DriveSpecial }>;
    launchAtLogin: boolean;
    indexOnBattery: boolean;
  }): Promise<EngineStatus> {
    await this.open();
    for (const d of input.drives) {
      await addDrive(this.db!, d.path, { label: d.label, special: d.special ?? null });
    }
    await setMeta(this.db!, "onboarded", "1");
    await setMeta(this.db!, "launch_at_login", input.launchAtLogin ? "1" : "0");
    await setMeta(this.db!, "index_on_battery", input.indexOnBattery ? "1" : "0");
    this.indexOnBatteryCached = input.indexOnBattery;
    void this.index();
    return this.status();
  }

  async setPrefs(prefs: { launchAtLogin?: boolean; indexOnBattery?: boolean }) {
    await this.open();
    if (prefs.launchAtLogin != null) {
      await setMeta(this.db!, "launch_at_login", prefs.launchAtLogin ? "1" : "0");
    }
    if (prefs.indexOnBattery != null) {
      await setMeta(this.db!, "index_on_battery", prefs.indexOnBattery ? "1" : "0");
      this.indexOnBatteryCached = prefs.indexOnBattery;
    }
  }

  async needsOnboarding(): Promise<boolean> {
    await this.open();
    const flag = await getMeta(this.db!, "onboarded");
    if (flag === "1") return false;
    return !(await hasAnyDrive(this.db!));
  }

  async close(): Promise<void> {
    this.cancelled = true;
    if (this.db) {
      await this.db.close();
      this.db = null;
    }
  }
}

export async function dispatchHost(
  host: EngineHost,
  type: string,
  payload: unknown
): Promise<unknown> {
  const p = (payload ?? {}) as Record<string, unknown>;
  switch (type) {
    case "init":
    case "open":
      await host.open();
      return host.status();
    case "status":
      return host.status();
    case "search":
      return host.search({
        query: String(p.query ?? ""),
        kind: (p.kind as SearchOptions["kind"]) ?? null,
        limit: typeof p.limit === "number" ? p.limit : 40,
        driveId: typeof p.driveId === "number" ? p.driveId : null,
        pathPrefix: typeof p.pathPrefix === "string" && p.pathPrefix ? p.pathPrefix : null,
      });
    case "listPath":
      return host.listPath(String(p.path ?? ""));
    case "listDrives":
      return host.listDrives();
    case "addDrive":
      return host.addDrive(String(p.path ?? ""), {
        label: typeof p.label === "string" ? p.label : undefined,
        special: (p.special as DriveSpecial) ?? null,
      });
    case "removeDrive":
      return host.removeDrive(Number(p.id));
    case "setDriveEnabled":
      await host.setDriveEnabled(Number(p.id), p.enabled === true);
      return host.status();
    case "index":
      void host.index(typeof p.driveId === "number" ? p.driveId : undefined);
      return host.status();
    case "pause":
      host.pause();
      return host.status();
    case "resume":
      host.resume();
      return host.status();
    case "previewCounts":
      return host.previewCounts(String(p.path ?? ""));
    case "onboard":
      return host.onboard({
        drives: Array.isArray(p.drives)
          ? (p.drives as Array<{ path: string; label?: string; special?: DriveSpecial }>)
          : [],
        launchAtLogin: p.launchAtLogin === true,
        indexOnBattery: p.indexOnBattery !== false,
      });
    case "setPrefs":
      await host.setPrefs({
        launchAtLogin: typeof p.launchAtLogin === "boolean" ? p.launchAtLogin : undefined,
        indexOnBattery:
          typeof p.indexOnBattery === "boolean" ? p.indexOnBattery : undefined,
      });
      return host.status();
    case "needsOnboarding":
      return host.needsOnboarding();
    case "close":
      await host.close();
      return { ok: true };
    default:
      throw new Error(`Unknown host message: ${type}`);
  }
}
