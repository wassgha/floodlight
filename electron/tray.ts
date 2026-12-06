import {
  Menu,
  Tray,
  app,
  nativeImage,
  type MenuItem,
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

interface TrayDrive {
  label: string;
  path: string;
  state: string;
  done: number;
  total: number;
}

interface TrayStatus {
  filesIndexed: number;
  filesPending: number;
  paused: boolean;
  drives: TrayDrive[];
}

let tray: Tray | null = null;
let menu: Menu | null = null;
let actions: TrayActions | null = null;
let lastStatus: TrayStatus = {
  filesIndexed: 0,
  filesPending: 0,
  paused: false,
  drives: [],
};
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

function indexingDrive(): TrayDrive | null {
  return (
    lastStatus.drives.find(
      (d) => d.state === "indexing" || d.state === "crawling" || d.state === "waiting"
    ) ?? null
  );
}

function folderLabel(): string | null {
  const drive = indexingDrive() ?? lastStatus.drives[0];
  return drive?.label || null;
}

function progressLabel(): string {
  const indexed = lastStatus.filesIndexed;
  const drive = indexingDrive();
  const totalFromDrive = drive && drive.total > 0 ? drive.total : 0;
  const total = Math.max(totalFromDrive, indexed + lastStatus.filesPending);
  if (total > indexed) return t("filesIndexedProgress", { done: indexed, total });
  return indexed === 1 ? t("filesIndexedOne") : t("filesIndexed", { count: indexed });
}

function template(): MenuItemConstructorOptions[] {
  const folder = folderLabel();
  return [
    { id: "indexed", label: progressLabel(), enabled: false },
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
      id: "pause",
      label: lastStatus.paused ? t("resumeIndexing") : t("pauseIndexing"),
      click: () => {
        void invokeIndex(lastStatus.paused ? "resume" : "pause").then(() => {
          lastStatus.paused = !lastStatus.paused;
          applyLiveLabels();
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

function applyLiveLabels(): void {
  if (!tray) return;
  const indexed = menu?.getMenuItemById("indexed");
  if (indexed) indexed.label = progressLabel();
  const pause = menu?.getMenuItemById("pause") as MenuItem | null;
  if (pause) pause.label = lastStatus.paused ? t("resumeIndexing") : t("pauseIndexing");
  const tooltip = progressLabel();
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
  try {
    const raw = (await invokeIndex("status")) as {
      filesIndexed?: number;
      filesPending?: number;
      paused?: boolean;
      drives?: Array<{
        label?: string;
        path?: string;
        state?: string;
        done?: number;
        total?: number;
      }>;
    };
    lastStatus = {
      filesIndexed: Number(raw.filesIndexed ?? 0),
      filesPending: Number(raw.filesPending ?? 0),
      paused: raw.paused === true,
      drives: (raw.drives ?? []).map((d) => ({
        label: String(d.label ?? ""),
        path: String(d.path ?? ""),
        state: String(d.state ?? ""),
        done: Number(d.done ?? 0),
        total: Number(d.total ?? 0),
      })),
    };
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
  onIndexHostEvent((event) => {
    const rec = event as {
      phase?: string;
      mountId?: number;
      label?: string;
      path?: string;
      done?: number;
      total?: number;
      state?: string;
      paused?: boolean;
    };
    if (rec.phase === "index" && typeof rec.mountId === "number") {
      const prev =
        lastStatus.drives.find((d) => d.path === rec.path) ?? lastStatus.drives[0];
      const nextDrive: TrayDrive = {
        label: rec.label ?? prev?.label ?? "",
        path: rec.path ?? prev?.path ?? "",
        state: rec.state ?? "indexing",
        done: Number(rec.done ?? 0),
        total: Number(rec.total ?? 0),
      };
      const rest = lastStatus.drives.filter(
        (d) => d.path !== nextDrive.path && d.label !== nextDrive.label
      );
      lastStatus = {
        ...lastStatus,
        filesIndexed: nextDrive.done,
        filesPending: Math.max(0, nextDrive.total - nextDrive.done),
        drives: [nextDrive, ...rest],
      };
      applyLiveLabels();
      schedulePull();
      return;
    }
    if (rec.phase === "status" && typeof rec.paused === "boolean") {
      lastStatus.paused = rec.paused;
      applyLiveLabels();
    }
    schedulePull();
  });
  void pullStatus(true);
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    void pullStatus(false);
  }, 2000);
}
