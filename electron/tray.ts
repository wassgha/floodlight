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
import type { EngineStatus } from "../lib/engine/types";
import { invokeIndex, onIndexHostEvent } from "./index-ipc";
import { desktopText as t } from "./locale";
import { checkForUpdatesNow } from "./updater";

export interface TrayActions {
  showSearch: () => void;
  showMain: () => void;
  showSettings: () => void;
}

let tray: Tray | null = null;
let menu: Menu | null = null;
let actions: TrayActions | null = null;
let lastStatus: EngineStatus | null = null;
let requestId = 0;
let pollTimer: ReturnType<typeof setInterval> | null = null;
let pullTimer: ReturnType<typeof setTimeout> | null = null;
let lastTooltip = "";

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

function indexedLabel(): string {
  if (!lastStatus) return t("preparingIndex");
  const indexed = lastStatus.filesIndexed;
  return indexed === 1 ? t("filesIndexedOne") : t("filesIndexed", { count: indexed });
}

function activityLabel(): string {
  if (!lastStatus) return "";
  const { drives, paused, filesFailed } = lastStatus;
  const active = drives.find((d) => d.state === "indexing" || d.state === "crawling" || d.state === "paused");
  if (paused || active?.state === "paused") return t("indexingPaused");
  if (active?.state === "crawling") return t("checkingFolder", { folder: active.label });
  if (active?.state === "indexing") {
    return t("processingFolder", { folder: active.label, done: active.done, total: active.total });
  }
  if (drives.some((d) => d.state === "waiting")) return t("preparingIndex");
  if (filesFailed > 0) return t("filesFailed", { count: filesFailed });
  return t("ready");
}

function template(): MenuItemConstructorOptions[] {
  return [
    { id: "indexed", label: indexedLabel(), enabled: false },
    { id: "activity", label: activityLabel(), enabled: false, visible: Boolean(lastStatus) },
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
      id: "pause",
      label: lastStatus?.paused ? t("resumeIndexing") : t("pauseIndexing"),
      click: () => {
        void invokeIndex(lastStatus?.paused ? "resume" : "pause").then(() => pullStatus(), schedulePull);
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

function applyLiveLabels(): void {
  if (!tray) return;
  const indexed = menu?.getMenuItemById("indexed");
  if (indexed) indexed.label = indexedLabel();
  const activity = menu?.getMenuItemById("activity");
  if (activity) {
    activity.label = activityLabel();
    activity.visible = Boolean(lastStatus);
  }
  const pause = menu?.getMenuItemById("pause");
  if (pause) pause.label = lastStatus?.paused ? t("resumeIndexing") : t("pauseIndexing");
  const tooltip = [indexedLabel(), activityLabel()].filter(Boolean).join(" · ");
  if (tooltip !== lastTooltip) {
    lastTooltip = tooltip;
    tray.setToolTip(tooltip);
  }
}

function buildMenu(): void {
  if (!tray) return;
  menu = Menu.buildFromTemplate(template());
  tray.setContextMenu(menu);
  applyLiveLabels();
}

export function refreshStatusTray(): void {
  buildMenu();
}

async function pullStatus(rebuildMenu = false): Promise<void> {
  const id = ++requestId;
  try {
    const status = (await invokeIndex("status")) as EngineStatus;
    if (id !== requestId && !rebuildMenu) return;
    if (id === requestId) lastStatus = status;
    if (rebuildMenu || !menu) buildMenu();
    else applyLiveLabels();
  } catch {
    // Index host may still be starting.
  }
}

function schedulePull(): void {
  if (pullTimer) return;
  pullTimer = setTimeout(() => {
    pullTimer = null;
    void pullStatus(false);
  }, 250);
}

export function createStatusTray(next: TrayActions): void {
  actions = next;
  if (tray) {
    buildMenu();
    return;
  }
  const icon = trayIcon();
  try {
    tray = new Tray(icon);
  } catch (err) {
    console.warn("[floodlight] menu bar extra unavailable", err);
    return;
  }
  if (process.platform === "darwin") {
    tray.setIgnoreDoubleClickEvents(true);
    tray.setTitle("");
  }
  buildMenu();
  if (process.platform !== "darwin") {
    tray.on("click", () => {
      void pullStatus(true).then(() => tray?.popUpContextMenu());
    });
    tray.on("right-click", () => {
      void pullStatus(true).then(() => tray?.popUpContextMenu());
    });
  }
  onIndexHostEvent(schedulePull);
  void pullStatus(true);
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    void pullStatus(false);
  }, 10_000);
}
