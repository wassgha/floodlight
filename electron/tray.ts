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
let actions: TrayActions | null = null;
let lastStatus: TrayStatus = {
  filesIndexed: 0,
  filesPending: 0,
  paused: false,
  drives: [],
};
let pollTimer: ReturnType<typeof setInterval> | null = null;
let pullTimer: ReturnType<typeof setTimeout> | null = null;
let lastTitle = "";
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

function indexedLabel(): string {
  const count = lastStatus.filesIndexed;
  return count === 1 ? t("filesIndexedOne") : t("filesIndexed", { count });
}

function liveTitle(): string {
  const drive = indexingDrive();
  if (drive && drive.total > 0) {
    const pct = Math.min(99, Math.round((drive.done / drive.total) * 100));
    return ` ${pct}%`;
  }
  if (lastStatus.filesIndexed > 0) return ` ${lastStatus.filesIndexed}`;
  return "";
}

function liveTooltip(): string {
  const folder = folderLabel();
  const drive = indexingDrive();
  if (drive && drive.total > 0) {
    const where = folder ? t("inFolder", { folder }) : t("ready");
    return `${drive.done}/${drive.total} · ${where}`;
  }
  const where = folder ? t("inFolder", { folder }) : t("ready");
  return `${indexedLabel()} · ${where}`;
}

function template(): MenuItemConstructorOptions[] {
  const folder = folderLabel();
  const drive = indexingDrive();
  const progress =
    drive && drive.total > 0 ? `${drive.done}/${drive.total}` : null;
  return [
    { label: indexedLabel(), enabled: false },
    { label: progress ?? (folder ? t("inFolder", { folder }) : t("ready")), enabled: false },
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
          paintTray(true);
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

function paintTray(rebuildMenu: boolean): void {
  if (!tray) return;
  const title = liveTitle();
  const tooltip = liveTooltip();
  if (title !== lastTitle) {
    lastTitle = title;
    tray.setTitle(title);
  }
  if (tooltip !== lastTooltip) {
    lastTooltip = tooltip;
    tray.setToolTip(tooltip);
  }
  if (rebuildMenu) tray.setContextMenu(Menu.buildFromTemplate(template()));
}

export function refreshStatusTray(): void {
  paintTray(true);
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
    paintTray(rebuildMenu);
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
    paintTray(true);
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
  }
  paintTray(true);
  tray.on("mouse-down", () => {
    paintTray(true);
  });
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
      const prev = lastStatus.drives.find((d) => d.path === rec.path) ??
        lastStatus.drives[0];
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
        drives: [nextDrive, ...rest],
      };
      paintTray(false);
      schedulePull();
      return;
    }
    if (rec.phase === "status" && typeof rec.paused === "boolean") {
      lastStatus.paused = rec.paused;
      paintTray(false);
    }
    schedulePull();
  });
  void pullStatus(true);
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    void pullStatus(false);
  }, 2000);
}
