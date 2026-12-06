import { openEngineDb, getMeta, setMeta, type EngineDb, type OpenOptions } from "./db";
import {
  addDrive,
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
  /** Live rescans are enabled by the persistent desktop host. */
  watchFolders?: boolean;
}

export class EngineHost {
  db: EngineDb | null = null;
  private adapter: FsAdapter | null;
  private embedder: Embedder;
  private indexer: Indexer | null = null;
  private opening: Promise<void> | null = null;
  private indexing: Promise<void> | null = null;
  private queuedIndex = new Map<number | undefined, boolean>();
  private readonly watched = new Map<number, { stop: () => void }>();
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
    if (this.opening) return this.opening;
    if (this.db) return;
    this.opening = this.openDatabase().finally(() => { this.opening = null; });
    return this.opening;
  }

  private async openDatabase(): Promise<void> {
    if (!this.adapter) this.adapter = await createNodeAdapter();
    this.db = await openEngineDb(this.options);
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
      if (this.options.watchFolders) {
        await this.syncWatchedFolders();
        const db = this.db;
        if (db && (await getMeta(db, "onboarded")) === "1" && !this.indexing) void this.index();
      } else {
        await this.resumePendingIndex();
      }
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

  private async syncWatchedFolders(): Promise<void> {
    if (!this.options.watchFolders || !this.adapter?.watch || !this.db || this.cancelled) return;
    const drives = await listDrives(this.db);
    if (this.cancelled) return;
    const enabled = new Set(drives.filter((drive) => drive.enabled).map((drive) => drive.id));
    for (const [id, watch] of this.watched) {
      if (enabled.has(id)) continue;
      watch.stop();
      this.watched.delete(id);
      this.queuedIndex.delete(id);
    }
    for (const drive of drives) {
      const { id, path } = drive;
      if (!enabled.has(id) || this.watched.has(id)) continue;
      let pending: ReturnType<typeof setTimeout> | undefined;
      const schedule = () => {
        if (pending || this.cancelled || !this.watched.has(id)) return;
        pending = setTimeout(() => {
          pending = undefined;
          void this.index(id, false).catch((error) => console.warn("[floodlight] Folder rescan failed", error));
        }, 1200);
      };
      let stop: () => void;
      try {
        stop = this.adapter.watch(path, schedule);
      } catch {
        const timer = setInterval(schedule, 60_000);
        stop = () => clearInterval(timer);
      }
      this.watched.set(id, {
        stop: () => {
          clearTimeout(pending);
          stop();
        },
      });
    }
  }

  private async resumePendingIndex(): Promise<void> {
    if (!this.db) return;
    if ((await getMeta(this.db, "onboarded")) !== "1") return;
    const pending = await this.db.query<{ n: string }>(
      `SELECT count(*)::text AS n FROM files f JOIN drives d ON d.id = f.drive_id
       WHERE d.enabled AND (f.state IN ('pending', 'partial') OR (f.state = 'failed' AND f.kind = 'video'))`
    );
    if (!this.indexing && Number(pending.rows[0]?.n ?? 0) > 0) void this.index();
  }

  private indexOnBatteryCached = true;

  async status(): Promise<EngineStatus> {
    await this.open();
    const db = this.db!;
    const drives = await listDrives(db);
    const { rows: counts } = await db.query<{
      drive_id: number;
      done: number;
      indexed: number;
      pending: number;
      failed: number;
      total: number;
      retryable: number;
    }>(
      `SELECT drive_id,
              count(*) FILTER (WHERE state = 'done')::int AS done,
              count(*) FILTER (WHERE state IN ('done', 'partial'))::int AS indexed,
              count(*) FILTER (WHERE state IN ('pending', 'partial'))::int AS pending,
              count(*) FILTER (WHERE state = 'failed')::int AS failed,
              count(*)::int AS total,
              count(*) FILTER (WHERE state IN ('pending', 'partial') OR
                (state = 'failed' AND kind = 'video'))::int AS retryable
       FROM files GROUP BY drive_id`
    );
    const countsByDrive = new Map(counts.map((count) => [Number(count.drive_id), count]));
    const totals = { indexed: 0, pending: 0, failed: 0, total: 0 };
    const { rows: meta } = await db.query<{ key: string; value: string }>(
      "SELECT key, value FROM meta WHERE key IN ('onboarded', 'index_on_battery', 'launch_at_login', 'fingerprint')"
    );
    const settings = new Map(meta.map(({ key, value }) => [key, value]));
    const onboarded = settings.get("onboarded") === "1";
    const indexOnBattery = settings.get("index_on_battery") !== "0";
    this.indexOnBatteryCached = indexOnBattery;
    const launchAtLogin = settings.get("launch_at_login") === "1";
    const progress: DriveProgress[] = [];
    for (const d of drives) {
      const count = countsByDrive.get(d.id);
      if (d.enabled && count) {
        totals.indexed += count.indexed;
        totals.pending += count.pending;
        totals.failed += count.failed;
        totals.total += count.total;
      }
      const live = this.driveProgress.get(d.id);
      const liveActive = Boolean(
        live &&
          d.enabled &&
          (live.state === "crawling" || live.state === "indexing" || live.state === "paused")
      );
      if (liveActive && live) {
        progress.push({ ...live, path: d.path, label: d.label, enabled: d.enabled });
        continue;
      }
      const done = count?.done ?? 0;
      const total = count?.total ?? 0;
      const retryable = count?.retryable ?? 0;
      const indexBusy = this.indexing != null || this.queuedIndex.size > 0;
      const queued = live?.state === "waiting";
      const modelPrep = ["idle", "loading", "downloading"].includes(this.model.status);
      const waiting =
        d.enabled &&
        ((retryable > 0 && modelPrep) ||
          ((indexBusy || queued) && (retryable > 0 || total === 0) && done < (total || 1)));
      progress.push({
        driveId: d.id,
        enabled: d.enabled,
        label: d.label,
        path: d.path,
        done,
        total,
        etaSec: null,
        fileName: null,
        state:
          waiting ? "waiting"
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
      fingerprint: settings.get("fingerprint") ?? fingerprint(),
      model: {
        ...this.model,
        visual: this.embedder.ready && !this.embedder.mock && this.embedder.visual,
      },
      drives: progress,
      filesIndexed: totals.indexed,
      filesTotal: totals.total,
      filesPending: totals.pending,
      filesFailed: totals.failed,
    };
  }

  async listDrives() {
    await this.open();
    return listDrives(this.db!);
  }

  async addDrive(path: string, options: { label?: string; special?: DriveSpecial } = {}) {
    await this.open();
    const drive = await addDrive(this.db!, path, options);
    this.markDriveWaiting(drive);
    await this.syncWatchedFolders();
    this.emitStatus();
    return drive;
  }

  async removeDrive(id: number) {
    await this.open();
    const removed = await removeDrive(this.db!, id);
    if (removed) {
      this.driveProgress.delete(id);
      this.queuedIndex.delete(id);
      await this.syncWatchedFolders();
      this.emitStatus();
    }
    return removed;
  }

  async setDriveEnabled(id: number, enabled: boolean) {
    await this.open();
    await setDriveEnabled(this.db!, id, enabled);
    await this.syncWatchedFolders();
    this.emitStatus();
  }

  async previewCounts(path: string): Promise<KindCounts> {
    await this.open();
    return this.indexer!.preview(path);
  }

  async index(driveId?: number, retryFailures = true): Promise<void> {
    await this.open();
    this.queuedIndex.set(driveId, retryFailures || this.queuedIndex.get(driveId) === true);
    if (this.indexing) return this.indexing;
    this.cancelled = false;
    this.indexing = (async () => {
      while (!this.cancelled && this.queuedIndex.size > 0) {
        const next = this.queuedIndex.has(undefined) ? undefined : this.queuedIndex.keys().next().value;
        const retry = this.queuedIndex.get(next) ?? true;
        if (next === undefined) this.queuedIndex.clear();
        else this.queuedIndex.delete(next);
        try {
          await this.indexer!.run(next, retry);
        } catch (err) {
          console.error("[floodlight] index failed", err);
        }
      }
    })().finally(() => {
      this.indexing = null;
    });
    return this.indexing;
  }

  pause(): void {
    this.paused = true;
    this.indexer?.pause();
    this.emitStatus();
  }

  resume(): void {
    this.paused = false;
    this.indexer?.resume();
    this.emitStatus();
  }

  private emitStatus(): void {
    this.emit({ phase: "status", paused: this.paused, onBattery: this.options.isOnBattery?.() ?? false });
  }

  private markDriveWaiting(drive: { id: number; label: string; path: string; enabled: boolean }): void {
    const prev = this.driveProgress.get(drive.id);
    if (
      prev &&
      (prev.state === "indexing" || prev.state === "crawling" || prev.state === "done")
    ) {
      return;
    }
    this.driveProgress.set(drive.id, {
      driveId: drive.id,
      enabled: drive.enabled,
      label: drive.label,
      path: drive.path,
      done: prev?.done ?? 0,
      total: prev?.total ?? 0,
      etaSec: null,
      fileName: null,
      state: "waiting",
    });
    this.emit({
      phase: "index",
      mountId: drive.id,
      label: drive.label,
      path: drive.path,
      done: prev?.done ?? 0,
      total: prev?.total ?? 0,
      etaSec: null,
      fileName: null,
      state: "waiting",
    });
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
      await this.addDrive(d.path, { label: d.label, special: d.special ?? null });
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
    this.emitStatus();
  }

  async needsOnboarding(): Promise<boolean> {
    await this.open();
    return (await getMeta(this.db!, "onboarded")) !== "1";
  }

  async close(): Promise<void> {
    this.cancelled = true;
    this.queuedIndex.clear();
    for (const { stop } of this.watched.values()) stop();
    this.watched.clear();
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
