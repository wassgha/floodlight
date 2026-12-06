import {
  Menu,
  Tray,
  app,
  nativeImage,
  type MenuItemConstructorOptions,
  type NativeImage,
} from "electron";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { invokeIndex, onIndexHostEvent } from "./index-ipc";
import { desktopText as t } from "./locale";
import { checkForUpdatesNow } from "./updater";

export interface TrayActions {
  showSearch: () => void;
  showMain: () => void;
  showSettings: () => void;
}

interface TrayStatus {
  filesIndexed: number;
  paused: boolean;
  drives: Array<{ label: string; path: string; state: string }>;
}

let tray: Tray | null = null;
let actions: TrayActions | null = null;
let lastStatus: TrayStatus = { filesIndexed: 0, paused: false, drives: [] };
let pollTimer: ReturnType<typeof setInterval> | null = null;

function trayIcon(): NativeImage {
  const candidates = [
    join(process.resourcesPath, "icon.png"),
    join(app.getAppPath(), "out", "icon.png"),
    join(app.getAppPath(), "public", "icon.png"),
    join(app.getAppPath(), "build", "icon.png"),
  ];
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    const img = nativeImage.createFromPath(path);
    if (img.isEmpty()) continue;
    return img.resize({ width: 18, height: 18 });
  }
  return nativeImage.createEmpty();
}

function folderLabel(): string | null {
  const indexing = lastStatus.drives.find(
    (d) => d.state === "indexing" || d.state === "crawling" || d.state === "waiting"
  );
  const drive = indexing ?? lastStatus.drives[0];
  return drive?.label || null;
}

function template(): MenuItemConstructorOptions[] {
  const count = lastStatus.filesIndexed;
  const indexed =
    count === 1 ? t("filesIndexedOne") : t("filesIndexed", { count });
  const folder = folderLabel();
  return [
    { label: indexed, enabled: false },
    { label: folder ? t("inFolder", { folder }) : t("ready"), enabled: false },
    { type: "separator" },
    {
      label: t("search"),
      accelerator: "Shift+CmdOrCtrl+Space",
      click: () => actions?.showSearch(),
    },
    {
      label: t("openApp"),
      click: () => actions?.showMain(),
    },
    { type: "separator" },
    {
      label: lastStatus.paused ? t("resumeIndexing") : t("pauseIndexing"),
      click: () => {
        void invokeIndex(lastStatus.paused ? "resume" : "pause").then(() => {
          lastStatus.paused = !lastStatus.paused;
          refreshStatusTray();
        });
      },
    },
    { type: "separator" },
    {
      label: t("settings"),
      click: () => actions?.showSettings(),
    },
    {
      label: t("checkUpdates"),
      click: () => checkForUpdatesNow(),
    },
    {
      label: t("quit"),
      accelerator: "CmdOrCtrl+Q",
      click: () => app.quit(),
    },
  ];
}

export function refreshStatusTray(): void {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate(template()));
  tray.setToolTip("Floodlight");
}

async function pullStatus(): Promise<void> {
  try {
    const raw = (await invokeIndex("status")) as {
      filesIndexed?: number;
      paused?: boolean;
      drives?: Array<{ label?: string; path?: string; state?: string }>;
    };
    lastStatus = {
      filesIndexed: Number(raw.filesIndexed ?? 0),
      paused: raw.paused === true,
      drives: (raw.drives ?? []).map((d) => ({
        label: String(d.label ?? ""),
        path: String(d.path ?? ""),
        state: String(d.state ?? ""),
      })),
    };
    refreshStatusTray();
  } catch {
    // Index host may still be starting.
  }
}

export function createStatusTray(next: TrayActions): void {
  actions = next;
  if (tray) {
    refreshStatusTray();
    return;
  }
  const icon = trayIcon();
  try {
    tray = new Tray(icon);
  } catch (err) {
    console.warn("[floodlight] menu bar extra unavailable", err);
    return;
  }
  tray.setToolTip("Floodlight");
  tray.setContextMenu(Menu.buildFromTemplate(template()));
  tray.on("click", () => {
    tray?.popUpContextMenu();
  });
  onIndexHostEvent(() => {
    void pullStatus();
  });
  void pullStatus();
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    void pullStatus();
  }, 4000);
}
