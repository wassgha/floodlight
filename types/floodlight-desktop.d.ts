import type { UiLocale } from "@/lib/i18n/locales";
import type { FsResult, SpecialFolder } from "@/lib/files/types";

export type MenuCommand =
  | { type: "open-folder" }
  | { type: "open-path"; path: string }
  | { type: "clear-recents" }
  | { type: "toggle-search" }
  | { type: "open-settings" }
  | { type: "onboard-done" };

export interface FloodlightDesktopFs {
  special: (name: SpecialFolder) => Promise<FsResult<{ path: string }>>;
  list: (dirPath: string) => Promise<FsResult<{ entries: unknown[]; path: string }>>;
  parent: (filePath: string) => Promise<FsResult<{ path: string | null }>>;
  open: (filePath: string) => Promise<FsResult>;
  reveal: (filePath: string) => Promise<FsResult>;
  pickFolder: () => Promise<FsResult<{ path: string; name: string }>>;
}

export interface FloodlightDesktop {
  platform: NodeJS.Platform;
  versions: {
    electron: string;
    chrome: string;
    node: string;
  };
  setTelemetryEnabled: (enabled: boolean) => void;
  setUiLocale: (locale: UiLocale) => void;
  setRecentFolders: (folders: Array<{ id: string; name: string }>) => void;
  onMenuCommand: (callback: (command: MenuCommand) => void) => () => void;
  isFullScreen: () => Promise<boolean>;
  onFullScreenChange: (callback: (value: boolean) => void) => () => void;
  hideSearch: () => void;
  showSearch: () => void;
  openSettings: () => void;
  openOnboard: () => void;
  finishOnboard: () => void;
  showMain: () => void;
  closeWindow: () => void;
  revealInMain: (path: string) => void;
  onSearchVisibility: (callback: (visible: boolean) => void) => () => void;
  fs?: FloodlightDesktopFs;
  index?: {
    invoke: (type: string, payload?: unknown) => Promise<unknown>;
    onEvent: (callback: (event: unknown) => void) => () => void;
  };
  openAt?: (filePath: string, seconds: number) => Promise<FsResult>;
}

declare global {
  interface Window {
    floodlightDesktop?: FloodlightDesktop;
    floodlightOpenFolderPicker?: () => void;
  }
}

export {};
