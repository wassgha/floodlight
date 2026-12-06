interface FolderCrumb {
  label: string;
  path: string;
}

/** Preserve filesystem roots, including Windows drives and UNC shares. */
export function folderBreadcrumbs(path: string, systemVolumeName?: string | null): FolderCrumb[] {
  const windows = /^[A-Za-z]:[/\\]|^\\\\/.test(path);
  const normalized = windows ? path.replace(/\\/g, "/") : path;
  const root =
    (windows && normalized.match(/^(?:[A-Za-z]:\/|\/\/[^/]+\/[^/]+\/?)/)?.[0]) ||
    (normalized.startsWith("/") ? "/" : "");
  const separator = windows && path.includes("\\") ? "\\" : "/";
  const nativePath = (value: string) => value.replace(/\//g, separator);
  const crumbs: FolderCrumb[] = [];
  if (root) {
    crumbs.push({ label: root === "/" && systemVolumeName ? systemVolumeName : nativePath(root.replace(/\/$/, "") || root), path: nativePath(root) });
  }
  let current = root;
  for (const part of normalized.slice(root.length).split("/").filter(Boolean)) {
    current += current && !current.endsWith("/") ? "/" + part : part;
    crumbs.push({ label: part, path: nativePath(current) });
  }
  return crumbs;
}

/** True for the folder itself or a descendant, with native Windows separators. */
export function folderContains(root: string, path: string): boolean {
  const windows = /^[A-Za-z]:[/\\]|^\\\\/.test(root);
  const normalize = (value: string) => (windows ? value.replace(/\\/g, "/").toLowerCase() : value).replace(/\/$/, "");
  const base = normalize(root);
  const target = normalize(path);
  return target === base || target.startsWith(`${base}/`);
}
