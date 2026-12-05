const STORAGE_KEY = "floodlight.recent-folders";
const MAX_RECENTS = 12;

export interface RecentFolder {
  id: string;
  name: string;
  openedAt: number;
}

function read(): RecentFolder[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const recents: RecentFolder[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const { id, name, openedAt } = entry as Partial<RecentFolder>;
      if (typeof id !== "string" || typeof name !== "string") continue;
      recents.push({
        id,
        name,
        openedAt: typeof openedAt === "number" ? openedAt : 0,
      });
    }
    return recents;
  } catch {
    return [];
  }
}

function write(recents: RecentFolder[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(recents));
  } catch {
    // Ignore quota / private mode.
  }
  window.floodlightDesktop?.setRecentFolders?.(
    recents.map(({ id, name }) => ({ id, name }))
  );
}

export function loadRecentFolders(): RecentFolder[] {
  return read();
}

export function rememberFolder(id: string, name: string): RecentFolder[] {
  const next = [
    { id, name, openedAt: Date.now() },
    ...read().filter((entry) => entry.id !== id),
  ].slice(0, MAX_RECENTS);
  write(next);
  return next;
}

export function clearRecentFolders(): RecentFolder[] {
  write([]);
  return [];
}
