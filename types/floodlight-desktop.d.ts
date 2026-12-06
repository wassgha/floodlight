import type { UiLocale } from "@/lib/i18n/locales";
import type { FsResult, SpecialFolder } from "@/lib/files/types";

export type MenuCommand =
  | { type: "open-folder" }
  | { type: "open-path"; path: string }
  | { type: "clear-recents" }
  | { type: "toggle-search" }
  | { type: "open-settings" }
  | { type: "onboard-done" };

export interface SearchFolder {
  path: string;
  label: string;
}

export interface FloodlightDesktopFs {
  special: (name: SpecialFolder) => Promise<FsResult<{ path: string }>>;
  list: (dirPath: string) => Promise<FsResult<{ entries: unknown[]; path: string }>>;
  parent: (filePath: string) => Promise<FsResult<{ path: string | null }>>;
  open: (filePath: string) => Promise<FsResult>;
  reveal: (filePath: string) => Promise<FsResult>;
  volumeName?: () => Promise<string | null>;
  pickFolder: (defaultPath?: string) => Promise<FsResult<{ path: string; name: string }>>;
}

export interface SearchContext {
  folder: SearchFolder | null;
  startInFolder: boolean;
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
  showSearch: (startInFolder?: boolean) => void;
  resizeOnboarding: (height: number) => void;
  resizeSearch: (height: number) => void;
  setSearchFolder: (folder: SearchFolder | null) => void;
  getSearchContext: () => Promise<SearchContext>;
  openSettings: () => void;
  openOnboard: () => void;
  openMcpAgent: (client: "claude" | "codex") => Promise<void>;
  getMcpConfig: () => Promise<{ command: string; args: string[]; env?: Record<string, string> }>;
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
  openAt?: (filePath: string, location: number) => Promise<FsResult>;
}

declare global {
  interface Window {
    floodlightDesktop?: FloodlightDesktop;
    floodlightOpenFolderPicker?: () => void;
  }
}

export {};
