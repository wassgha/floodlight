/** Inlined from schema.sql so the engine bundles without a file read. */

export const SCHEMA_VERSION = "2";

export const MODEL_ID = "onnx-community/embeddinggemma-2-ONNX";
export const MODEL_DTYPE = "q4";
export const EXTRACTOR_REV = "2";

export function fingerprint(dtype = MODEL_DTYPE): string {
  return `${MODEL_ID}|${dtype}|extract-${EXTRACTOR_REV}`;
}

export const SCHEMA_SQL = `
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS ltree;

CREATE TABLE IF NOT EXISTS meta (
  key text PRIMARY KEY,
  value text NOT NULL
);

CREATE TABLE IF NOT EXISTS drives (
  id bigserial PRIMARY KEY,
  path text NOT NULL UNIQUE,
  label text NOT NULL,
  special text,
  enabled boolean NOT NULL DEFAULT true,
  tree ltree NOT NULL UNIQUE,
  added_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS files (
  id bigserial PRIMARY KEY,
  drive_id bigint NOT NULL REFERENCES drives(id) ON DELETE CASCADE,
  path text NOT NULL,
  relpath ltree,
  kind text NOT NULL,
  size bigint,
  mtime double precision,
  inode bigint,
  device bigint,
  state text NOT NULL,
  detail text,
  info jsonb,
  indexed_at timestamptz,
  UNIQUE (drive_id, path)
);

CREATE TABLE IF NOT EXISTS segments (
  id bigserial PRIMARY KEY,
  file_id bigint NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  kind text NOT NULL,
  modality text NOT NULL,
  loc double precision,
  loc_end double precision,
  excerpt text,
  body text,
  embedding halfvec(768),
  tsv tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('simple', coalesce(excerpt, '')), 'A') ||
    setweight(to_tsvector('simple', coalesce(body, '')), 'B')
  ) STORED
);

CREATE TABLE IF NOT EXISTS tags (
  id bigserial PRIMARY KEY,
  file_id bigint NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  tag text NOT NULL,
  source text NOT NULL DEFAULT 'user',
  score real,
  UNIQUE (file_id, tag, source)
);

CREATE INDEX IF NOT EXISTS files_relpath ON files USING gist (relpath);
CREATE INDEX IF NOT EXISTS files_state ON files (state, kind);
CREATE INDEX IF NOT EXISTS files_drive ON files (drive_id);
CREATE INDEX IF NOT EXISTS segments_file ON segments (file_id);
CREATE INDEX IF NOT EXISTS segments_tsv ON segments USING gin (tsv);
CREATE INDEX IF NOT EXISTS tags_file ON tags (file_id);
`;

/** Fallback if this PGlite build has vector but not halfvec. */
export const SCHEMA_SQL_VECTOR = SCHEMA_SQL.replaceAll(
  "embedding halfvec(768)",
  "embedding vector(768)"
);
