export const isElectron =
  typeof navigator !== "undefined" && /electron/i.test(navigator.userAgent);

/**
 * Desktop platforms the app ships builds for. "mobile" is local to this app:
 * the in-app banner must not pitch a desktop build to a phone.
 */
export type Platform =
  | "mac-arm"
  | "mac-intel"
  | "windows"
  | "linux"
  | "mobile"
  | "unknown";

/** Phones and tablets, including iPadOS, which reports a desktop Mac UA. */
function isMobile(ua: string): boolean {
  if (/android|iphone|ipod|ipad|windows phone|mobile/.test(ua)) return true;
  // iPadOS 13+ masquerades as macOS; a touch-capable "Mac" is really an iPad.
  return (
    ua.includes("mac") &&
    typeof navigator !== "undefined" &&
    navigator.maxTouchPoints > 1
  );
}

export function detectPlatform(): Platform {
  if (typeof navigator === "undefined") return "unknown";
  const ua = navigator.userAgent.toLowerCase();
  const platform = (navigator.platform || "").toLowerCase();

  if (isMobile(ua)) return "mobile";
  if (ua.includes("win") || platform.includes("win")) return "windows";
  if (ua.includes("linux") || platform.includes("linux")) return "linux";
  if (ua.includes("mac") || platform.includes("mac")) {
    // Apple Silicon is the common default for recent Macs; the download page
    // offers Intel as the alternate.
    return "mac-arm";
  }
  return "unknown";
}

export const DOWNLOAD_PAGE_URL = "https://github.com/wassgha/floodlight/releases";

export function downloadUrlFor(platform: Platform): string {
  if (platform === "mobile" || platform === "unknown") return DOWNLOAD_PAGE_URL;
  return `${DOWNLOAD_PAGE_URL}/latest`;
}

export const PLATFORM_LABEL: Record<Platform, string> = {
  "mac-arm": "Mac",
  "mac-intel": "Mac",
  windows: "Windows",
  linux: "Linux",
  mobile: "",
  unknown: "",
};
