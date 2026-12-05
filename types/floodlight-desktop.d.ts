import type { UiLocale } from "@/lib/i18n/locales";

/** Resting sizes the Electron shell switches between. */
export type WindowMode = "search" | "workspace";

/** Actions the native menu delegates to the renderer over IPC. */
export type MenuCommand =
  | { type: "show-search" }
  | { type: "show-workspace" }
  | { type: "open-folder" }
  | { type: "hide-window" };

/** Desktop bridge exposed by electron/preload.ts when running inside Electron. */
export interface FloodlightDesktop {
  platform: NodeJS.Platform;
  versions: {
    electron: string;
    chrome: string;
    node: string;
  };
  /** Resize the shell: "search" for the floating palette, "workspace" for the library. */
  setWindowMode: (mode: WindowMode) => void;
  /** Hide the palette without quitting (tray / global shortcut still work). */
  hideWindow: () => void;
  /** Mirror the telemetry opt-out to the main process, which gates its own reporting. */
  setTelemetryEnabled: (enabled: boolean) => void;
  /** Keep native menus and dialogs aligned with the resolved UI locale. */
  setUiLocale: (locale: UiLocale) => void;
  /** Subscribe to menu actions; returns an unsubscribe function. */
  onMenuCommand: (callback: (command: MenuCommand) => void) => () => void;
  isFullScreen: () => Promise<boolean>;
  /** Subscribe to full-screen changes; returns an unsubscribe function. */
  onFullScreenChange: (callback: (value: boolean) => void) => () => void;
}

declare global {
  interface Window {
    floodlightDesktop?: FloodlightDesktop;
  }
}

export {};
