import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  screen,
  shell,
  net,
  session,
  Tray,
  type WebContents,
} from "electron";
import { join, normalize, extname } from "node:path";
import { pathToFileURL } from "node:url";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { initMainSentry, setMainTelemetryEnabled } from "./sentry";
import { initAutoUpdater } from "./updater";
import {
  buildAppMenu,
  type MenuCommand,
} from "./menu";
import {
  isDesktopLocale,
  resolveDesktopLocale,
  setDesktopLocale,
  desktopText as t,
} from "./locale";
type WindowMode = "search" | "workspace";

const isDev = !app.isPackaged;
const DEV_SERVER_URL = process.env.ELECTRON_START_URL ?? "http://localhost:3000";
const isMac = process.platform === "darwin";

const WINDOW_SIZES: Record<WindowMode, { width: number; height: number }> = {
  search: { width: 720, height: 520 },
  workspace: { width: 1180, height: 760 },
};
const MIN_SIZE = { width: 560, height: 400 };

const TITLE_BAR_HEIGHT = 48;
const TRAFFIC_LIGHT_HEIGHT = 12;

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".map": "application/json",
  ".txt": "text/plain; charset=utf-8",
};

initMainSentry();

protocol.registerSchemesAsPrivileged([
  {
    scheme: "app",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function staticRoot(): string {
  return join(__dirname, "..", "out");
}

function resolveStaticPath(urlPath: string): string | null {
  const root = staticRoot();
  let pathname = decodeURIComponent(urlPath);
  if (pathname === "/" || pathname === "") pathname = "/index.html";
  const rel = normalize(pathname.replace(/^\/+/, ""));
  if (rel.startsWith("..")) return null;
  let filePath = join(root, rel);
  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    filePath = join(filePath, "index.html");
  }
  if (!existsSync(filePath) || !statSync(filePath).isFile()) return null;
  return filePath;
}

function registerAppProtocol(): void {
  protocol.handle("app", async (request) => {
    const { pathname } = new URL(request.url);
    const filePath = resolveStaticPath(pathname);
    if (!filePath) {
      return new Response("Not found", { status: 404, statusText: "Not Found" });
    }
    const fileUrl = pathToFileURL(filePath).toString();
    const response = await net.fetch(fileUrl);
    const headers = new Headers(response.headers);
    headers.set("Cross-Origin-Opener-Policy", "same-origin");
    headers.set("Cross-Origin-Embedder-Policy", "require-corp");
    headers.set("Cache-Control", "no-store");
    const type = MIME[extname(filePath).toLowerCase()];
    if (type) headers.set("Content-Type", type);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  });
}

async function clearCachesIfUpdated(): Promise<void> {
  const markerPath = join(app.getPath("userData"), "cache-version");
  const version = app.getVersion();
  let previous = "";
  try {
    previous = readFileSync(markerPath, "utf8").trim();
  } catch {
    // First launch.
  }
  if (previous === version) return;
  try {
    await session.defaultSession.clearCache();
    const ses = session.defaultSession as Electron.Session & {
      clearCodeCaches?: (options: Record<string, never>) => Promise<void>;
    };
    if (typeof ses.clearCodeCaches === "function") {
      await ses.clearCodeCaches({});
    }
  } catch (err) {
    console.warn("Failed to clear session caches after update.", err);
  }
  try {
    writeFileSync(markerPath, version, "utf8");
  } catch (err) {
    console.warn("Failed to write cache-version marker.", err);
  }
}

const windowModes = new WeakMap<BrowserWindow, WindowMode>();
const readyRenderers = new WeakSet<WebContents>();
const pendingCommands = new WeakMap<WebContents, MenuCommand[]>();

let tray: Tray | null = null;
let quitting = false;

function deliverMenuCommand(contents: WebContents, command: MenuCommand): void {
  contents.send("menu:command", command);
}

function flushPendingCommands(contents: WebContents): void {
  const queued = pendingCommands.get(contents);
  pendingCommands.delete(contents);
  for (const command of queued ?? []) deliverMenuCommand(contents, command);
}

function dispatchMenuCommand(command: MenuCommand): void {
  const win =
    BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0] ?? createWindow();
  const contents = win.webContents;
  if (command.type === "hide-window") {
    win.hide();
    return;
  }
  if (command.type === "show-search") {
    applyWindowMode(win, "search");
    showSearchWindow(win);
  }
  if (command.type === "show-workspace") {
    applyWindowMode(win, "workspace");
    win.show();
    win.focus();
  }
  if (readyRenderers.has(contents)) {
    deliverMenuCommand(contents, command);
    return;
  }
  const queued = pendingCommands.get(contents) ?? [];
  queued.push(command);
  pendingCommands.set(contents, queued);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function applyWindowMode(win: BrowserWindow, mode: WindowMode): void {
  if (windowModes.get(win) === mode) return;
  windowModes.set(win, mode);
  if (win.isFullScreen() || win.isMaximized()) return;

  const current = win.getBounds();
  const { workArea } = screen.getDisplayMatching(current);
  const width = Math.min(WINDOW_SIZES[mode].width, workArea.width);
  const height = Math.min(WINDOW_SIZES[mode].height, workArea.height);
  win.setAlwaysOnTop(mode === "search");
  win.setSkipTaskbar(mode === "search" && !isMac);
  win.setBounds(
    {
      width,
      height,
      x: Math.round(
        clamp(
          current.x + (current.width - width) / 2,
          workArea.x,
          workArea.x + workArea.width - width
        )
      ),
      y: Math.round(
        clamp(
          current.y + (current.height - height) / 2,
          workArea.y,
          workArea.y + workArea.height - height
        )
      ),
    },
    true
  );
}

function centerOnCursorDisplay(win: BrowserWindow): void {
  const point = screen.getCursorScreenPoint();
  const { workArea } = screen.getDisplayNearestPoint(point);
  const bounds = win.getBounds();
  win.setPosition(
    Math.round(workArea.x + (workArea.width - bounds.width) / 2),
    Math.round(workArea.y + workArea.height * 0.18)
  );
}

function showSearchWindow(win: BrowserWindow): void {
  applyWindowMode(win, "search");
  centerOnCursorDisplay(win);
  win.show();
  win.focus();
}

function toggleSearchWindow(): void {
  const win = BrowserWindow.getAllWindows()[0] ?? createWindow();
  if (win.isVisible() && windowModes.get(win) === "search" && win.isFocused()) {
    win.hide();
    return;
  }
  showSearchWindow(win);
  if (readyRenderers.has(win.webContents)) {
    win.webContents.send("menu:command", { type: "show-search" } satisfies MenuCommand);
  }
}

function trayIcon(): Electron.NativeImage {
  const candidates = [
    join(__dirname, "..", "build", "tray.png"),
    join(__dirname, "..", "build", "icon.png"),
    join(process.resourcesPath, "icon.png"),
  ];
  for (const path of candidates) {
    if (existsSync(path)) {
      const image = nativeImage.createFromPath(path);
      if (!image.isEmpty()) return image.resize({ width: 18, height: 18 });
    }
  }
  return nativeImage.createEmpty();
}

function createTray(): void {
  tray?.destroy();
  tray = new Tray(trayIcon());
  tray.setToolTip("Floodlight");
  const template: Electron.MenuItemConstructorOptions[] = [
    { label: t("showSearch"), click: () => dispatchMenuCommand({ type: "show-search" }) },
    { label: t("openWorkspace"), click: () => dispatchMenuCommand({ type: "show-workspace" }) },
    { type: "separator" },
    { label: t("quit"), role: "quit" },
  ];
  tray.setContextMenu(Menu.buildFromTemplate(template));
  tray.on("click", () => toggleSearchWindow());
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    ...WINDOW_SIZES.search,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    backgroundColor: "#fafafa",
    title: "Floodlight",
    show: false,
    alwaysOnTop: true,
    ...(isMac
      ? {
          titleBarStyle: "hidden" as const,
          trafficLightPosition: {
            x: 16,
            y: Math.round((TITLE_BAR_HEIGHT - TRAFFIC_LIGHT_HEIGHT) / 2),
          },
        }
      : {}),
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  windowModes.set(win, "search");

  win.once("ready-to-show", () => {
    centerOnCursorDisplay(win);
    win.show();
  });

  win.webContents.on("did-start-navigation", (event) => {
    if (event.isSameDocument) return;
    readyRenderers.delete(win.webContents);
    pendingCommands.delete(win.webContents);
  });

  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });

  win.on("blur", () => {
    if (isDev || quitting || win.isDestroyed()) return;
    if (windowModes.get(win) === "search" && !win.isFullScreen()) {
      win.hide();
    }
  });

  const emitFullScreen = () => {
    if (!win.isDestroyed()) {
      win.webContents.send("window:full-screen-changed", win.isFullScreen());
    }
  };
  win.on("enter-full-screen", emitFullScreen);
  win.on("leave-full-screen", emitFullScreen);

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http:") || url.startsWith("https:")) {
      void shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    const isApp = url.startsWith("app://");
    const isDevServer = isDev && url.startsWith(DEV_SERVER_URL);
    if (!isApp && !isDevServer) {
      event.preventDefault();
      if (url.startsWith("http:") || url.startsWith("https:")) {
        void shell.openExternal(url);
      }
    }
  });

  if (isDev) {
    void win.loadURL(DEV_SERVER_URL);
  } else {
    void win.loadURL("app://localhost/");
  }

  return win;
}

const SEARCH_SHORTCUT = "CommandOrControl+Shift+Space";

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    toggleSearchWindow();
  });

  ipcMain.on("window:set-mode", (event, mode: unknown) => {
    if (mode !== "search" && mode !== "workspace") return;
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) applyWindowMode(win, mode);
  });
  ipcMain.on("window:hide", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.hide();
  });
  ipcMain.handle(
    "window:is-full-screen",
    (event) => BrowserWindow.fromWebContents(event.sender)?.isFullScreen() ?? false
  );
  ipcMain.on("telemetry:set-enabled", (_event, value: unknown) => {
    setMainTelemetryEnabled(value === true);
  });
  ipcMain.on("ui:set-locale", (_event, value: unknown) => {
    if (!isDesktopLocale(value)) return;
    setDesktopLocale(value);
    buildAppMenu();
    if (tray) createTray();
  });
  ipcMain.on("menu:renderer-ready", (event) => {
    readyRenderers.add(event.sender);
    flushPendingCommands(event.sender);
  });

  app.on("before-quit", () => {
    quitting = true;
    globalShortcut.unregisterAll();
  });

  app.whenReady().then(async () => {
    setDesktopLocale(resolveDesktopLocale(app.getLocale()));
    if (!isDev) {
      await clearCachesIfUpdated();
      registerAppProtocol();
    }
    buildAppMenu(dispatchMenuCommand);
    createWindow();
    createTray();
    initAutoUpdater();

    const registered = globalShortcut.register(SEARCH_SHORTCUT, () => {
      toggleSearchWindow();
    });
    if (!registered) {
      console.warn(`Failed to register ${SEARCH_SHORTCUT}`);
    }

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
      else toggleSearchWindow();
    });
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") {
      // Stay alive in the tray so the global shortcut still works.
    }
  });
}
