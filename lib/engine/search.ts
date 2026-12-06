import type { FileKind, Modality } from "../index/types";
import { formatTime } from "../search/format";
import { queryTokens, rankMatches, scoreMatch } from "../search/match";
import type { EngineDb } from "./db";
import { vecLiteral, VECTOR_SQL_TYPE } from "./db";
import type { Embedder } from "./embedder";
import type { SearchHit, SearchOptions } from "./types";

const KIND_HINTS: Array<{ re: RegExp; kind: FileKind }> = [
  { re: /\b(screenshot|screen shot|screengrab)\b/i, kind: "screenshot" },
  { re: /\b(photo|picture|image|pic)\b/i, kind: "image" },
  { re: /\b(video|clip|movie|recording)\b/i, kind: "video" },
  { re: /\b(audio|podcast|song|sound|voice)\b/i, kind: "audio" },
  { re: /\b(pdf)\b/i, kind: "pdf" },
  { re: /\b(doc|document|invoice|receipt|contract)\b/i, kind: "doc" },
];

/**
 * Cosine distance above this is treated as unrelated. Dummy / mixed-space
 * embeddings cluster around ~1.0 and used to drown out filename matches.
 */
const VEC_DIST_MAX = 0.82;
const VEC_WEIGHT = 2.2;
const KW_WEIGHT = 1.8;
const KW_INVOICE_WEIGHT = 2.6;
const NAME_WEIGHT = 1.15;
const NAME_SUBSTRING = 3.2;
const KIND_HINT_BONUS = 0.35;

export function hintKind(query: string): FileKind | null {
  for (const { re, kind } of KIND_HINTS) {
    if (re.test(query)) return kind;
  }
  return null;
}

export function isInvoiceLike(query: string): boolean {
  const tokens = query.trim().split(/\s+/);
  const hasDigit = /\d/.test(query);
  const short = tokens.filter((t) => t.length <= 12).length >= tokens.length - 1;
  return hasDigit && short && tokens.length <= 6;
}

export function pathMatchesPrefix(
  path: string,
  prefix: string | null | undefined
): boolean {
  if (!prefix) return true;
  const p = prefix.replace(/\\/g, "/").replace(/\/+$/, "");
  const n = path.replace(/\\/g, "/");
  return n === p || n.startsWith(`${p}/`);
}

function appendPathPrefix(
  params: unknown[],
  pathPrefix: string | null | undefined
): string {
  if (!pathPrefix) return "";
  const p = pathPrefix.replace(/\\/g, "/").replace(/\/+$/, "");
  params.push(p);
  const i = params.length;
  return `AND (f.path = $${i} OR starts_with(f.path, $${i} || '/'))`;
}

function formatMatchLabel(
  kind: string,
  loc: number | null,
  locEnd: number | null
): string | null {
  if (loc == null) return null;
  if (kind === "clip" || kind === "frame" || kind === "audio") {
    return `Matches the ${kind === "audio" ? "audio" : "frame"} at ${formatTime(loc)}`;
  }
  if (kind === "page" || kind === "page_image") {
    return `Matches page ${Math.round(loc)}`;
  }
  if (kind === "chunk") {
    return locEnd != null && locEnd !== loc
      ? `Matches passage ${Math.round(loc) + 1}–${Math.round(locEnd) + 1}`
      : `Matches passage ${Math.round(loc) + 1}`;
  }
  return null;
}

interface RawRow {
  file_id: string;
  path: string;
  file_kind: FileKind;
  size: string | null;
  mtime: number | null;
  loc: number | null;
  loc_end: number | null;
  excerpt: string | null;
  segment_kind: SearchHit["segmentKind"];
  modality: Modality;
  dist: number | null;
  kw: number | null;
}

function fileName(path: string): string {
  return path.replace(/\\/g, "/").split("/").pop() ?? path;
}

function nameBonus(path: string, query: string): number {
  const name = fileName(path);
  const item = { name, path };
  let score = scoreMatch(item, query) * NAME_WEIGHT;
  const hay = `${name} ${path}`.replace(/[-_./\\]+/g, " ").toLowerCase();
  const needle = query.toLowerCase().trim();
  if (needle && (name.toLowerCase().includes(needle) || hay.includes(needle))) {
    score += NAME_SUBSTRING;
  }
  return score;
}

function toHit(
  row: Pick<
    RawRow,
    | "file_id"
    | "path"
    | "file_kind"
    | "size"
    | "mtime"
    | "loc"
    | "loc_end"
    | "excerpt"
    | "segment_kind"
    | "modality"
  >,
  score: number
): SearchHit {
  return {
    fileId: Number(row.file_id),
    path: row.path,
    name: fileName(row.path),
    kind: row.file_kind,
    size: row.size == null ? null : Number(row.size),
    mtime: row.mtime,
    score,
    loc: row.loc,
    locEnd: row.loc_end,
    excerpt: row.excerpt,
    segmentKind: row.segment_kind,
    modality: row.modality,
    matchLabel: formatMatchLabel(row.segment_kind, row.loc, row.loc_end),
  };
}

export async function hybridSearch(
  db: EngineDb,
  embedder: Embedder,
  options: SearchOptions
): Promise<SearchHit[]> {
  const query = options.query.trim();
  if (!query) return [];
  const limit = options.limit ?? 40;
  const hinted = options.kind ?? hintKind(query);
  const invoice = isInvoiceLike(query);
  const pathPrefix = options.pathPrefix ?? null;
  const driveId = options.driveId ?? null;
  const kwWeight = invoice ? KW_INVOICE_WEIGHT : KW_WEIGHT;

  let queryVec: Float32Array | null = null;
  try {
    if (embedder.ready) queryVec = await embedder.embedQuery(query);
  } catch {
    queryVec = null;
  }

  const [vecRows, kwRows, nameHits] = await Promise.all([
    queryVec
      ? vectorSearch(db, vecLiteral(queryVec), driveId, pathPrefix, embedder.visual)
      : Promise.resolve([] as RawRow[]),
    keywordSearch(db, query, driveId, pathPrefix),
    nameFallback(db, query, limit, hinted, pathPrefix),
  ]);

  const merged = new Map<string, RawRow>();
  for (const row of vecRows) {
    merged.set(`${row.file_id}:${row.loc}:${row.segment_kind}`, { ...row });
  }
  for (const row of kwRows) {
    const key = `${row.file_id}:${row.loc}:${row.segment_kind}`;
    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, { ...row });
      continue;
    }
    prev.kw = row.kw;
    if (prev.dist == null) prev.dist = row.dist;
  }

  const best = new Map<string, SearchHit>();

  function consider(hit: SearchHit): void {
    const prev = best.get(hit.path);
    if (!prev || hit.score > prev.score) best.set(hit.path, hit);
  }

  for (const row of merged.values()) {
    const dist = row.dist;
    const vecScore =
      dist != null && Number.isFinite(dist) && dist < VEC_DIST_MAX
        ? (1 - dist) * VEC_WEIGHT
        : 0;
    const kwScore = (row.kw ?? 0) * kwWeight;
    let score = vecScore + kwScore;
    if (hinted && row.file_kind === hinted) score += KIND_HINT_BONUS;
    if (score <= 0) continue;
    consider(toHit(row, score));
  }

  for (const hit of best.values()) {
    hit.score += nameBonus(hit.path, query);
  }

  for (const hit of nameHits) {
    if (!best.has(hit.path)) best.set(hit.path, hit);
  }

  return [...best.values()].sort((a, b) => b.score - a.score).slice(0, limit);
}

async function vectorSearch(
  db: EngineDb,
  vec: string,
  driveId: number | null,
  pathPrefix: string | null,
  visual: boolean
): Promise<RawRow[]> {
  const params: unknown[] = [vec, VEC_DIST_MAX];
  let driveClause = "";
  if (driveId != null) {
    params.push(driveId);
    driveClause = `AND f.drive_id = $${params.length}`;
  }
  const pathClause = appendPathPrefix(params, pathPrefix);
  // Name embeddings of shared folder paths cluster together and drown out
  // real matches. Until a vision encoder is loaded, only search text segments.
  const modalityClause = visual
    ? `AND s.modality IN ('text', 'image', 'audio', 'video')`
    : `AND s.modality = 'text'`;
  const res = await db.query<RawRow>(
    `SELECT f.id AS file_id, f.path, f.kind AS file_kind, f.size, f.mtime,
            s.loc, s.loc_end, s.excerpt, s.kind AS segment_kind, s.modality,
            (s.embedding <=> $1::${VECTOR_SQL_TYPE}) AS dist,
            NULL::float8 AS kw
     FROM segments s
     JOIN files f ON f.id = s.file_id
     JOIN drives d ON d.id = f.drive_id
     WHERE d.enabled ${driveClause} ${pathClause}
       AND s.embedding IS NOT NULL
       ${modalityClause}
       AND (s.embedding <=> $1::${VECTOR_SQL_TYPE}) < $2
     ORDER BY dist
     LIMIT 80`,
    params
  );
  return res.rows;
}

async function keywordSearch(
  db: EngineDb,
  query: string,
  driveId: number | null,
  pathPrefix: string | null
): Promise<RawRow[]> {
  const params: unknown[] = [query];
  let driveClause = "";
  if (driveId != null) {
    params.push(driveId);
    driveClause = `AND f.drive_id = $${params.length}`;
  }
  const pathClause = appendPathPrefix(params, pathPrefix);
  const res = await db.query<RawRow>(
    `SELECT f.id AS file_id, f.path, f.kind AS file_kind, f.size, f.mtime,
            s.loc, s.loc_end, s.excerpt, s.kind AS segment_kind, s.modality,
            NULL::float8 AS dist,
            ts_rank_cd(s.tsv, plainto_tsquery('simple', $1)) AS kw
     FROM segments s
     JOIN files f ON f.id = s.file_id
     JOIN drives d ON d.id = f.drive_id
     WHERE d.enabled ${driveClause} ${pathClause}
       AND s.tsv @@ plainto_tsquery('simple', $1)
     ORDER BY kw DESC
     LIMIT 250`,
    params
  );
  return res.rows;
}

async function nameFallback(
  db: EngineDb,
  query: string,
  limit: number,
  hinted: FileKind | null,
  pathPrefix: string | null
): Promise<SearchHit[]> {
  const params: unknown[] = [];
  const pathClause = appendPathPrefix(params, pathPrefix);
  const tokens = queryTokens(query);
  let nameClause = "";
  if (tokens.length > 0) {
    const parts = tokens.map((tok) => {
      params.push(tok.toLowerCase());
      return `position($${params.length} in lower(f.path)) > 0`;
    });
    nameClause = `AND (${parts.join(" OR ")})`;
  }
  const res = await db.query<{
    id: string;
    path: string;
    kind: FileKind;
    size: string | null;
    mtime: number | null;
  }>(
    `SELECT f.id, f.path, f.kind, f.size, f.mtime
     FROM files f JOIN drives d ON d.id = f.drive_id
     WHERE d.enabled ${pathClause} ${nameClause}
     LIMIT 800`,
    params
  );
  const items = res.rows.map((r) => ({
    name: fileName(r.path),
    path: r.path,
    id: Number(r.id),
    kind: r.kind,
    size: r.size == null ? null : Number(r.size),
    mtime: r.mtime,
  }));
  const ranked = rankMatches(items, query, limit * 2);
  return ranked.slice(0, limit).map((h) => ({
    fileId: h.item.id,
    path: h.item.path,
    name: h.item.name,
    kind: h.item.kind,
    size: h.item.size,
    mtime: h.item.mtime,
    score: h.score + (hinted && h.item.kind === hinted ? KIND_HINT_BONUS : 0),
    loc: null,
    locEnd: null,
    excerpt: h.item.name,
    segmentKind: "name",
    modality: "none",
    matchLabel: null,
  }));
}
