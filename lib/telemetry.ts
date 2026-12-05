"use client";

import { isElectron } from "./platform";

/**
 * Anonymous usage telemetry — how many installs are active. Deliberately not
 * an analytics SDK and deliberately not an account:
 *
 * - The only identifier is a random UUID this module generates for itself.
 * - Nothing about the user's files is ever sent — no paths, no names, no
 *   embeddings. The `props` below are fixed vocabulary.
 * - Fire-and-forget. Offline is a silent no-op.
 *
 * Opt-out lives in Settings and is honoured before any of this runs.
 */

const ENDPOINT =
  process.env.NEXT_PUBLIC_TELEMETRY_ENDPOINT ??
  "https://floodlight.pro/api/telemetry";

const INSTALL_ID_KEY = "floodlight.installId";
const ENABLED_KEY = "floodlight.telemetry";

export type TelemetryEvent = "app_opened" | "folder_opened" | "search_performed";

type Props = Record<string, string | number | boolean>;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Preference just won't persist; not worth surfacing.
  }
}

/** Opt-out, so an unset value means enabled. */
export function isTelemetryEnabled(): boolean {
  if (typeof window === "undefined") return false;
  return read(ENABLED_KEY) !== "off";
}

function mirrorToDesktop(enabled: boolean) {
  try {
    window.floodlightDesktop?.setTelemetryEnabled(enabled);
  } catch {
    // Older shell without the bridge method; the web build has no bridge at all.
  }
}

export function setTelemetryEnabled(enabled: boolean) {
  write(ENABLED_KEY, enabled ? "on" : "off");
  mirrorToDesktop(enabled);
}

function installId(): string | null {
  const existing = read(INSTALL_ID_KEY);
  if (existing) return existing;
  if (typeof crypto?.randomUUID !== "function") return null;
  const id = crypto.randomUUID();
  write(INSTALL_ID_KEY, id);
  return id;
}

function platform(): "macos" | "windows" | "linux" | "unknown" {
  const ua = navigator.userAgent;
  if (/mac os x|macintosh/i.test(ua)) return "macos";
  if (/windows/i.test(ua)) return "windows";
  if (/linux|x11|cros/i.test(ua)) return "linux";
  return "unknown";
}

export function trackEvent(event: TelemetryEvent, props?: Props) {
  if (typeof window === "undefined") return;
  if (!isTelemetryEnabled()) return;
  if (!ENDPOINT) return;

  const id = installId();
  if (!id) return;

  const body = JSON.stringify({
    installId: id,
    event,
    version: process.env.NEXT_PUBLIC_APP_VERSION,
    platform: platform(),
    surface: isElectron ? "desktop" : "web",
    props: props ?? null,
  });

  if (process.env.NODE_ENV !== "production") {
    console.debug("[telemetry]", event, props ?? {});
    return;
  }

  try {
    void fetch(ENDPOINT, {
      method: "POST",
      keepalive: true,
      mode: "cors",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body,
    }).catch(() => {});
  } catch {
    // Offline, blocked by an extension, or CSP — all fine, all ignored.
  }
}

function currentDay(): string {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

let reportedDay: string | null = null;

function reportOpenedOncePerDay() {
  const day = currentDay();
  if (reportedDay === day) return;
  reportedDay = day;
  trackEvent("app_opened");
}

const DAY_ROLLOVER_CHECK_MS = 15 * 60 * 1000;

export function startSessionReporting(): () => void {
  mirrorToDesktop(isTelemetryEnabled());
  reportOpenedOncePerDay();

  const onVisibility = () => {
    if (document.visibilityState === "visible") reportOpenedOncePerDay();
  };
  document.addEventListener("visibilitychange", onVisibility);
  const timer = window.setInterval(reportOpenedOncePerDay, DAY_ROLLOVER_CHECK_MS);

  return () => {
    document.removeEventListener("visibilitychange", onVisibility);
    window.clearInterval(timer);
  };
}
