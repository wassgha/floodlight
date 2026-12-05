import * as Sentry from "@sentry/react";
import { isElectron } from "./platform";
import { isTelemetryEnabled } from "./telemetry";

const USER_DIR_RE = new RegExp(
  String.raw`((?:\/Users|\/home|[A-Za-z]:\\Users)[\/\\])[^\/\\\s'"]+`,
  "g"
);

const URL_RE = /\b(?:blob|file):[^\s"')]+/gi;

export function scrubText(input: string): string {
  return input.replace(URL_RE, "<url>").replace(USER_DIR_RE, "$1<user>");
}

function scrubDeep(value: unknown, depth = 0): unknown {
  if (depth > 4) return value;
  if (typeof value === "string") return scrubText(value);
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, depth + 1));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [
        k,
        scrubDeep(v, depth + 1),
      ])
    );
  }
  return value;
}

const IGNORE_ERRORS = [
  "ResizeObserver loop completed with undelivered notifications",
  "ResizeObserver loop limit exceeded",
  /^Non-Error promise rejection captured/,
  /chrome-extension:\/\//,
  /moz-extension:\/\//,
];

export function initSentry() {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  if (!isTelemetryEnabled()) return;

  // 100% of traces locally so a verification error is easy to find; 10% in
  // production. Session Replay stays off: this UI is a file manager, and a
  // replay would be a recording of the user's files.
  const tracesSampleRate = process.env.NODE_ENV === "development" ? 1.0 : 0.1;

  Sentry.init({
    dsn,
    release: process.env.NEXT_PUBLIC_APP_VERSION,
    environment: process.env.NODE_ENV,
    sendDefaultPii: false,
    dataCollection: { userInfo: false },
    enableLogs: true,
    tracesSampleRate,
    integrations: [Sentry.browserTracingIntegration()],
    ignoreErrors: IGNORE_ERRORS,
    initialScope: {
      tags: { surface: isElectron ? "desktop" : "web" },
    },

    beforeBreadcrumb(breadcrumb) {
      if (breadcrumb.message) breadcrumb.message = scrubText(breadcrumb.message);
      if (breadcrumb.data) {
        breadcrumb.data = scrubDeep(breadcrumb.data) as Record<string, unknown>;
      }
      return breadcrumb;
    },

    beforeSend(event) {
      for (const value of event.exception?.values ?? []) {
        if (value.value) value.value = scrubText(value.value);
      }
      if (event.message) event.message = scrubText(event.message);
      if (event.request?.url) event.request.url = scrubText(event.request.url);
      if (event.extra) {
        event.extra = scrubDeep(event.extra) as Record<string, unknown>;
      }
      return event;
    },

    beforeSendLog(log) {
      if (log.message) log.message = scrubText(log.message);
      return log;
    },
  });
}

export function reportError(error: unknown, stage: string) {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  if (!isTelemetryEnabled()) return;
  const detail =
    error && typeof error === "object" && "detail" in error
      ? (error as { detail?: unknown }).detail
      : undefined;
  Sentry.captureException(error, {
    tags: { stage },
    ...(typeof detail === "string" ? { extra: { detail } } : {}),
  });
}
