/** ltree labels: letters, digits, underscore; must start with a letter or underscore. */

export function ltreeLabel(raw: string): string {
  let s = raw.normalize("NFKD").replace(/[^\w]+/g, "_");
  s = s.replace(/^_+|_+$/g, "");
  if (!s) s = "x";
  if (!/^[A-Za-z_]/.test(s)) s = `n_${s}`;
  return s.slice(0, 240);
}

export function pathToLtree(relative: string): string {
  const parts = relative
    .replace(/\\/g, "/")
    .split("/")
    .filter((p) => p.length > 0 && p !== ".");
  if (parts.length === 0) return "root";
  return parts.map(ltreeLabel).join(".");
}

export function driveTree(special: string | null, id: number): string {
  if (special) return `d.${ltreeLabel(special)}`;
  return `d.custom_${id}`;
}
