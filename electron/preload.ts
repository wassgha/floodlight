import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

import type { SearchContext, SearchFolder } from "../types/floodlight-desktop";

type FsResult = { ok: boolean; code?: string; detail?: string; [key: string]: unknown };

const fs = {
  special: (name: string): Promise<FsResult> => ipcRenderer.invoke("fs:special", name),
  list: (dirPath: string): Promise<FsResult> => ipcRenderer.invoke("fs:list", dirPath),
  parent: (filePath: string): Promise<FsResult> => ipcRenderer.invoke("fs:parent", filePath),
  open: (filePath: string): Promise<FsResult> => ipcRenderer.invoke("fs:open", filePath),
  reveal: (filePath: string): Promise<FsResult> => ipcRenderer.invoke("fs:reveal", filePath),
  pickFolder: (defaultPath?: string): Promise<FsResult> => ipcRenderer.invoke("fs:pick-folder", defaultPath),
  volumeName: (): Promise<string | null> => ipcRenderer.invoke("fs:volume-name"),
};

contextBridge.exposeInMainWorld("floodlightDesktop", {
  platform: process.platform as NodeJS.Platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  isSearchOverlay: false,
  setTelemetryEnabled: (enabled: boolean) => {
    ipcRenderer.send("telemetry:set-enabled", enabled);
  },
  setUiLocale: (locale: string) => {
    ipcRenderer.send("ui:set-locale", locale);
  },
  setRecentFolders: (folders: Array<{ id: string; name: string }>) => {
    ipcRenderer.send(
      "menu:set-recents",
      folders.map(({ id, name }) => ({ id, name }))
    );
  },
  onMenuCommand: (callback: (command: unknown) => void) => {
    const listener = (_event: IpcRendererEvent, command: unknown) => callback(command);
    ipcRenderer.on("menu:command", listener);
    ipcRenderer.send("menu:renderer-ready");
    return () => {
      ipcRenderer.off("menu:command", listener);
    };
  },
  isFullScreen: (): Promise<boolean> => ipcRenderer.invoke("window:is-full-screen"),
  onFullScreenChange: (callback: (value: boolean) => void) => {
    const listener = (_event: IpcRendererEvent, value: boolean) => callback(value);
    ipcRenderer.on("window:full-screen-changed", listener);
    return () => {
      ipcRenderer.off("window:full-screen-changed", listener);
    };
  },
  hideSearch: () => {
    ipcRenderer.send("search:hide");
  },
  showSearch: (startInFolder = false) => {
    ipcRenderer.send("search:show", startInFolder);
  },
  resizeOnboarding: (height: number) => ipcRenderer.send("onboard:resize", height),
  resizeSearch: (height: number) => ipcRenderer.send("search:resize", height),
  setSearchFolder: (folder: SearchFolder | null) => ipcRenderer.send("search:set-folder", folder),
  getSearchContext: (): Promise<SearchContext> => ipcRenderer.invoke("search:get-context"),
  openSettings: () => {
    ipcRenderer.send("window:settings");
  },
  openOnboard: () => {
    ipcRenderer.send("window:onboard");
  },
  openMcpAgent: (client: "claude" | "codex") => ipcRenderer.invoke("onboard:open-mcp-agent", client),
  getMcpConfig: () => ipcRenderer.invoke("onboard:mcp-config"),
  finishOnboard: () => {
    ipcRenderer.send("window:onboard-done");
  },
  showMain: () => {
    ipcRenderer.send("window:show-main");
  },
  closeWindow: () => {
    ipcRenderer.send("window:close-self");
  },
  revealInMain: (path: string) => {
    ipcRenderer.send("search:reveal-main", path);
  },
  onSearchVisibility: (callback: (visible: boolean) => void) => {
    const listener = (_event: IpcRendererEvent, value: boolean) => callback(value);
    ipcRenderer.on("search:visibility", listener);
    return () => {
      ipcRenderer.off("search:visibility", listener);
    };
  },
  fs,
  index: {
    invoke: (type: string, payload?: unknown) =>
      ipcRenderer.invoke("index:invoke", type, payload),
    onEvent: (callback: (event: unknown) => void) => {
      ipcRenderer.send("index:subscribe");
      const listener = (_event: IpcRendererEvent, value: unknown) => callback(value);
      ipcRenderer.on("index:event", listener);
      return () => {
        ipcRenderer.off("index:event", listener);
      };
    },
  },
  openAt: (filePath: string, location: number): Promise<FsResult> =>
    ipcRenderer.invoke("fs:open-at", filePath, location),
});
