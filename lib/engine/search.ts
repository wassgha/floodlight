import type { FileKind, Modality } from "../index/types";
import { formatTime } from "../search/format";
import { rankMatches } from "../search/match";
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

function zscores(values: number[]): number[] {
  if (values.length === 0) return [];
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  let varSum = 0;
  for (const v of values) varSum += (v - mean) ** 2;
  const std = Math.sqrt(varSum / values.length) || 1;
  return values.map((v) => (v - mean) / std);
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

  let queryVec: Float32Array | null = null;
  try {
    if (embedder.ready) queryVec = await embedder.embedQuery(query);
  } catch {
    queryVec = null;
  }

  const pathPrefix = options.pathPrefix ?? null;
  const rows = queryVec
    ? await vectorSearch(db, query, vecLiteral(queryVec), options.driveId ?? null, pathPrefix)
    : await keywordSearch(db, query, options.driveId ?? null, pathPrefix);

  if (rows.length === 0) {
    return nameFallback(db, query, limit, hinted, pathPrefix);
  }

  const byMod = new Map<Modality, RawRow[]>();
  for (const row of rows) {
    const list = byMod.get(row.modality) ?? [];
    list.push(row);
    byMod.set(row.modality, list);
  }
  const zById = new Map<string, number>();
  for (const [, list] of byMod) {
    const sims = list.map((r) => (r.dist == null ? 0 : 1 - r.dist));
    const zs = zscores(sims);
    list.forEach((r, i) => {
      zById.set(`${r.file_id}:${r.loc}:${r.segment_kind}`, zs[i]);
    });
  }

  const best = new Map<string, SearchHit & { raw: number }>();
  for (const row of rows) {
    const z = zById.get(`${row.file_id}:${row.loc}:${row.segment_kind}`) ?? 0;
    const kw = row.kw ?? 0;
    let score = z + kw * (invoice ? 1.4 : 0.35);
    if (hinted && row.file_kind === hinted) score += 0.35;
    const name = row.path.replace(/\\/g, "/").split("/").pop() ?? row.path;
    const hay = `${name} ${row.path}`.replace(/[-_./\\]+/g, " ").toLowerCase();
    const needle = query.toLowerCase();
    if (name.toLowerCase().includes(needle) || hay.includes(needle)) score += 2.5;
    const hit: SearchHit & { raw: number } = {
      fileId: Number(row.file_id),
      path: row.path,
      name,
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
      raw: score,
    };
    const prev = best.get(row.path);
    if (!prev || hit.score > prev.score) best.set(row.path, hit);
  }

  const hits: SearchHit[] = [...best.values()].sort((a, b) => b.score - a.score);
  if (hits.length < 3) {
    const extra = await nameFallback(db, query, limit, hinted, pathPrefix);
    for (const h of extra) {
      if (!best.has(h.path)) hits.push(h);
    }
    hits.sort((a, b) => b.score - a.score);
  }
  return hits.slice(0, limit);
}

async function vectorSearch(
  db: EngineDb,
  query: string,
  vec: string,
  driveId: number | null,
  pathPrefix: string | null
): Promise<RawRow[]> {
  const params: unknown[] = [vec, query];
  let driveClause = "";
  if (driveId != null) {
    params.push(driveId);
    driveClause = `AND f.drive_id = $${params.length}`;
  }
  const pathClause = appendPathPrefix(params, pathPrefix);
  const res = await db.query<RawRow>(
    `SELECT f.id AS file_id, f.path, f.kind AS file_kind, f.size, f.mtime,
            s.loc, s.loc_end, s.excerpt, s.kind AS segment_kind, s.modality,
            (s.embedding <=> $1::${VECTOR_SQL_TYPE}) AS dist,
            ts_rank_cd(s.tsv, plainto_tsquery('simple', $2)) AS kw
     FROM segments s
     JOIN files f ON f.id = s.file_id
     JOIN drives d ON d.id = f.drive_id
     WHERE d.enabled ${driveClause} ${pathClause}
       AND (s.embedding IS NOT NULL OR s.tsv @@ plainto_tsquery('simple', $2))
     ORDER BY dist NULLS LAST
     LIMIT 250`,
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
  const res = await db.query<{
    id: string;
    path: string;
    kind: FileKind;
    size: string | null;
    mtime: number | null;
  }>(
    `SELECT f.id, f.path, f.kind, f.size, f.mtime
     FROM files f JOIN drives d ON d.id = f.drive_id
     WHERE d.enabled ${pathClause}
     LIMIT 2000`,
    params
  );
  const items = res.rows.map((r) => ({
    name: r.path.replace(/\\/g, "/").split("/").pop() ?? r.path,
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
    score: h.score + (hinted && h.item.kind === hinted ? 0.3 : 0),
    loc: null,
    locEnd: null,
    excerpt: h.item.name,
    segmentKind: "name",
    modality: "none",
    matchLabel: null,
  }));
}
