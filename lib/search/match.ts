/**
 * Name/path matcher used until the embedding index ships.
 * Ranking is a simple coverage score: earlier + denser matches rank higher.
 */

export interface Matchable {
  name: string;
  path: string;
}

export interface RankedHit<T extends Matchable> {
  item: T;
  score: number;
}

function normalize(text: string): string {
  return text.normalize("NFKD").toLowerCase();
}

const STOP = new Set([
  "a",
  "an",
  "the",
  "of",
  "in",
  "on",
  "at",
  "for",
  "to",
  "and",
  "or",
  "is",
  "my",
  "me",
  "with",
]);

function tokens(query: string): string[] {
  return normalize(query)
    .split(/[\s/\\]+/)
    .map((t) => t.trim())
    .filter((t) => t.length > 0);
}

export function queryTokens(query: string): string[] {
  const all = tokens(query);
  const significant = all.filter((t) => t.length > 1 && !STOP.has(t));
  return significant.length > 0 ? significant : all;
}

export function scoreMatch(item: Matchable, query: string): number {
  const parts = queryTokens(query);
  if (parts.length === 0) return 0;
  const name = normalize(item.name);
  const path = normalize(item.path);
  let score = 0;
  let hits = 0;
  for (const token of parts) {
    const inName = name.indexOf(token);
    const inPath = path.indexOf(token);
    if (inName < 0 && inPath < 0) continue;
    hits += 1;
    if (inName >= 0) {
      score += 4;
      if (inName === 0) score += 2;
    }
    if (inPath >= 0) score += 1;
  }
  if (hits === 0) return 0;
  score *= hits / parts.length;
  // Prefer shorter names when coverage is equal.
  score += Math.max(0, 2 - name.length / 80);
  return score;
}

export function rankMatches<T extends Matchable>(
  items: readonly T[],
  query: string,
  limit = 50
): RankedHit<T>[] {
  const trimmed = query.trim();
  if (!trimmed) return [];
  const hits: RankedHit<T>[] = [];
  for (const item of items) {
    const score = scoreMatch(item, trimmed);
    if (score > 0) hits.push({ item, score });
  }
  hits.sort((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name));
  return hits.slice(0, limit);
}
