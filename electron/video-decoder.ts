import { BrowserWindow } from "electron";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { VideoClip } from "../lib/engine/video";

const decoderWindows = new WeakSet<BrowserWindow>();

export function isVideoDecoderWindow(window: BrowserWindow): boolean {
  return decoderWindows.has(window);
}

export async function decodeDesktopVideo(path: string): Promise<VideoClip[]> {
  const window = new BrowserWindow({
    show: false,
    skipTaskbar: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  decoderWindows.add(window);
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  try {
    await window.loadURL("data:text/html;charset=utf-8,<!doctype html><title>Video decoder</title>");
    const decoder = readFileSync(join(__dirname, "video-decoder.js"), "utf8");
    await window.webContents.executeJavaScript(decoder);
    const url = `media://local/?p=${encodeURIComponent(path)}`;
    return await window.webContents.executeJavaScript(
      `FloodlightVideo.decodeVideo(${JSON.stringify(url)})`
    );
  } finally {
    if (!window.isDestroyed()) window.destroy();
  }
}
