import { homedir } from "node:os";
import { join } from "node:path";

/**
 * App-data root shared by the desktop app, CLI, and MCP.
 *
 *   macOS   ~/Library/Application Support/Floodlight
 *   Windows %LOCALAPPDATA%\Floodlight
 *   Linux   $XDG_DATA_HOME/floodlight or ~/.local/share/floodlight
 */
export function appDataRoot(override?: string | null): string {
  if (override && override.length > 0) return override;
  const env = process.env.FLOODLIGHT_DATA_DIR;
  if (env && env.length > 0) return env;
  const home = homedir();
  if (process.platform === "darwin") {
    return join(home, "Library", "Application Support", "Floodlight");
  }
  if (process.platform === "win32") {
    const local = process.env.LOCALAPPDATA || join(home, "AppData", "Local");
    return join(local, "Floodlight");
  }
  const xdg = process.env.XDG_DATA_HOME || join(home, ".local", "share");
  return join(xdg, "floodlight");
}

export function indexDir(root?: string | null): string {
  return join(appDataRoot(root), "index");
}

export function modelsDir(root?: string | null): string {
  return join(appDataRoot(root), "Models");
}
