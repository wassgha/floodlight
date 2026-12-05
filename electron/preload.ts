import { contextBridge, ipcRenderer, type IpcRendererEvent } from "electron";

/**
 * Minimal bridge for the renderer. The UI is a normal web surface; we only
 * expose host metadata so the page can adapt chrome, plus the window controls
 * the page drives (palette vs workspace, hide, title-bar state).
 */
contextBridge.exposeInMainWorld("floodlightDesktop", {
  platform: process.platform as NodeJS.Platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
  setWindowMode: (mode: "search" | "workspace") => {
    ipcRenderer.send("window:set-mode", mode);
  },
  hideWindow: () => {
    ipcRenderer.send("window:hide");
  },
  setTelemetryEnabled: (enabled: boolean) => {
    ipcRenderer.send("telemetry:set-enabled", enabled);
  },
  setUiLocale: (locale: string) => {
    ipcRenderer.send("ui:set-locale", locale);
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
});
