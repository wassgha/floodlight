/**
 * On-disk index contract for the visual search engine.
 *
 * Vectors live as halfvec(768) (EmbeddingGemma 2, L2-normalized) next to
 * file metadata and a generated tsvector so a crash cannot desync them.
 * PGlite + pgvector + ltree persist this under the app data directory:
 *
 *   index/   — photos, documents, audio, video (this release)
 *   Models/  — EmbeddingGemma 2 ONNX weights (Hub fetch, once)
 *
 * Source search is reserved (`code` kind) and is not crawled in this release.
 * A `tags` table is reserved for a later on-device tagger.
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
  | "clip"
  | "lines"
  | "cells";

export type Modality = "none" | "text" | "image" | "audio" | "video";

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
  /** 768-d L2-normalized vector. Null for keyword-only rows. */
  vec: Float32Array | null;
}

export const VECTOR_DIMS = 768;
export const SCHEMA_VERSION = 2;

export const DEFAULT_INDEX_OPTIONS = {
  photoTokens: 140,
  screenshotTokens: 280,
  frameTokens: 70,
  clipFrames: 16,
  clipFps: 1,
  audioWindowSec: 30,
  audioHopSec: 25,
  docChunkChars: 1800,
} as const;
