/**
 * On-disk index contract for the visual search engine.
 *
 * Vectors live as BLOBs next to file metadata and an FTS keyword row so a
 * crash cannot desync them. The first search release will persist this in
 * two SQLite files under the app data directory:
 *
 *   index.sqlite  — photos, documents, audio, video
 *   code.sqlite   — opt-in source search (never mixed into ordinary results)
 *
 * Each vector is 768 × float16 (EmbeddingGemma 2), L2-normalized.
 */

export type FileKind =
  | "screenshot"
  | "image"
  | "pdf"
  | "doc"
  | "audio"
  | "video"
  | "code"
  | "folder"
  | "other";

export type FileState = "pending" | "done" | "partial" | "skipped" | "failed";

export type SegmentKind =
  | "name"
  | "image"
  | "ocr"
  | "page"
  | "page_image"
  | "chunk"
  | "audio"
  | "frame"
  | "lines"
  | "cells";

export type Modality = "none" | "text" | "image" | "audio";

export interface IndexedFile {
  id: number;
  path: string;
  kind: FileKind;
  size: number;
  mtime: number;
  inode: number | null;
  device: number | null;
  state: FileState;
  detail: string | null;
  info: Record<string, unknown> | null;
  indexedAt: number | null;
}

export interface IndexedSegment {
  id: number;
  fileId: number;
  kind: SegmentKind;
  modality: Modality;
  loc: number | null;
  locEnd: number | null;
  excerpt: string | null;
  /** 768 × float16, L2-normalized. Null for keyword-only rows. */
  vec: Uint8Array | null;
}

export const VECTOR_DIMS = 768;
export const SCHEMA_VERSION = 1;

export const DEFAULT_INDEX_OPTIONS = {
  photoTokens: 140,
  screenshotTokens: 280,
  frameTokens: 70,
  frameIntervalSec: 3,
  audioWindowSec: 30,
  audioHopSec: 25,
  codeStretchChars: 1800,
} as const;
