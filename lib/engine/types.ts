import type { FileKind, FileState, Modality, SegmentKind } from "../index/types";

export type DriveSpecial =
  | "desktop"
  | "documents"
  | "downloads"
  | "pictures"
  | "videos"
  | "music"
  | "home"
  | null;

export interface DriveRow {
  id: number;
  path: string;
  label: string;
  special: DriveSpecial;
  enabled: boolean;
  tree: string;
  addedAt: string;
}

export interface FileRow {
  id: number;
  driveId: number;
  path: string;
  relpath: string | null;
  kind: FileKind;
  size: number | null;
  mtime: number | null;
  inode: number | null;
  device: number | null;
  state: FileState;
  detail: string | null;
  info: Record<string, unknown> | null;
  indexedAt: string | null;
}

export interface SegmentInput {
  kind: SegmentKind;
  modality: Modality;
  loc: number | null;
  locEnd: number | null;
  excerpt: string | null;
  body: string | null;
  embedding: Float32Array | null;
}

export interface SearchHit {
  fileId: number;
  path: string;
  name: string;
  kind: FileKind;
  size: number | null;
  mtime: number | null;
  score: number;
  loc: number | null;
  locEnd: number | null;
  excerpt: string | null;
  segmentKind: SegmentKind;
  modality: Modality;
  matchLabel: string | null;
}

export interface SearchOptions {
  query: string;
  kind?: FileKind | null;
  limit?: number;
  driveId?: number | null;
  /** When set, only files at or under this folder path are returned. */
  pathPrefix?: string | null;
}

export interface DriveProgress {
  driveId: number;
  enabled?: boolean;
  label: string;
  path: string;
  done: number;
  total: number;
  etaSec: number | null;
  fileName: string | null;
  state: "idle" | "waiting" | "crawling" | "indexing" | "paused" | "done" | "error";
}

export interface ModelProgress {
  phase: "model";
  percent: number;
  file: string | null;
  status: "idle" | "downloading" | "loading" | "ready" | "error";
  error?: string;
  /** True when EmbeddingGemma 2 is loaded (not the name-only fallback). */
  visual?: boolean;
  /** Byte total is unknown; show an indeterminate spinner instead of a stuck %. */
  indeterminate?: boolean;
}

export interface IndexProgress {
  phase: "index";
  mountId: number;
  label: string;
  path?: string;
  done: number;
  total: number;
  etaSec: number | null;
  fileName: string | null;
  state?: DriveProgress["state"];
}

export type EngineEvent =
  | ModelProgress
  | IndexProgress
  | { phase: "status"; paused: boolean; onBattery: boolean };

export interface EngineStatus {
  ready: boolean;
  paused: boolean;
  onBattery: boolean;
  onboarded: boolean;
  indexOnBattery: boolean;
  launchAtLogin: boolean;
  fingerprint: string;
  model: ModelProgress;
  drives: DriveProgress[];
  filesIndexed: number;
  filesTotal?: number;
  filesPending: number;
  filesFailed: number;
}

export interface KindCounts {
  screenshot: number;
  image: number;
  pdf: number;
  doc: number;
  audio: number;
  video: number;
  other: number;
  total: number;
  etaSec: number;
}

export interface HostRequest {
  id: number;
  type: string;
  payload?: unknown;
}

export interface HostReply {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}
