import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  protocol,
  screen,
  shell,
  net,
  session,
  type WebContents,
} from "electron";
import { join, normalize, extname } from "node:path";
import { pathToFileURL } from "node:url";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { initMainSentry, setMainTelemetryEnabled } from "./sentry";
import { initAutoUpdater } from "./updater";
import { allowedUserPath, registerFsIpc } from "./fs";
import { desktopMcpConfig, invokeIndex, registerIndexIpc, startIndexHost, stopIndexHost } from "./index-ipc";
import {
  buildAppMenu,
  setRecentFolders,
  type MenuCommand,
  type RecentFolder,
} from "./menu";
import {
  desktopText as t,
  isDesktopLocale,
  resolveDesktopLocale,
  setDesktopLocale,
} from "./locale";
import { isVideoDecoderWindow } from "./video-decoder";
import { createStatusTray, refreshStatusTray } from "./tray";
import type { SearchFolder } from "../types/floodlight-desktop";

const isDev = !app.isPackaged;
const usesDevServer = isDev && process.env.FLOODLIGHT_DESKTOP_STATIC !== "1";
const DEV_SERVER_URL = process.env.ELECTRON_START_URL ?? "http://localhost:3000";
const isMac = process.platform === "darwin";

/** Resting size of the file-manager window. */
const MAIN_SIZE = { width: 1180, height: 760 };
const MIN_SIZE = { width: 720, height: 480 };

/** Spotlight-style overlay. Frameless; the page draws the panel. */
const SEARCH_SIZE = { width: 720, height: 144 };
const SEARCH_MAX_HEIGHT = 416;

/** Height of the in-page drag strip (`h-12`), used to centre the traffic lights. */
const TITLE_BAR_HEIGHT = 48;
const TRAFFIC_LIGHT_HEIGHT = 12;
const macTitleBar = isMac ? {
  titleBarStyle: "hidden" as const,
  trafficLightPosition: {
    x: 16,
    y: Math.round((TITLE_BAR_HEIGHT - TRAFFIC_LIGHT_HEIGHT) / 2),
  },
} : {};

const SEARCH_SHORTCUT = "CommandOrControl+Shift+Space";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".wasm": "application/wasm",
  ".png": "image/png",
  ".pdf": "application/pdf",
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
  ".webp": "image/webp",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".m4v": "video/x-m4v",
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
  {
    scheme: "media",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
      bypassCSP: true,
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

function registerMediaProtocol(): void {
  protocol.handle("media", async (request) => {
    const url = new URL(request.url);
    const filePath = url.searchParams.get("p") ?? decodeURIComponent(url.pathname);
    const resolved = allowedUserPath(filePath);
    if (!resolved) {
      return new Response("Denied", { status: 403, statusText: "Forbidden" });
    }
    const fileUrl = pathToFileURL(resolved).toString();
    const response = await net.fetch(fileUrl, {
      method: request.method,
      headers: request.headers,
    });
    const headers = new Headers(response.headers);
    headers.set("Access-Control-Allow-Origin", "*");
    headers.set("Cross-Origin-Resource-Policy", "cross-origin");
    headers.set("Cache-Control", "no-store");
    const type = MIME[extname(resolved).toLowerCase()];
    if (type) headers.set("Content-Type", type);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  });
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

const readyRenderers = new WeakSet<WebContents>();
const pendingCommands = new WeakMap<WebContents, MenuCommand[]>();

let mainWindow: BrowserWindow | null = null;
let searchWindow: BrowserWindow | null = null;
let settingsWindow: BrowserWindow | null = null;
let settingsPainted = false;
let searchFolder: SearchFolder | null = null;
let searchStartsInFolder = false;
let onboardWindow: BrowserWindow | null = null;
let onboardingComplete = false;

function loadRenderer(win: BrowserWindow, path: string): void {
  if (usesDevServer) {
    const url = new URL(path, DEV_SERVER_URL).toString();
    console.log("[floodlight] loading", url);
    void win.loadURL(url);
    return;
  }
  const appPath = path === "/" ? "/" : path.endsWith("/") ? path : `${path}/`;
  const url = `app://localhost${appPath}`;
  console.log("[floodlight] loading", url);
  void win.loadURL(url);
}

/** next dev sets COOP/COEP for the web app; those headers stall Electron's window. */
function stripDevIsolationHeaders(): void {
  if (!usesDevServer) return;
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const headers = { ...(details.responseHeaders ?? {}) };
    for (const key of Object.keys(headers)) {
      const lower = key.toLowerCase();
      if (
        lower === "cross-origin-opener-policy" ||
        lower === "cross-origin-embedder-policy"
      ) {
        delete headers[key];
      }
    }
    callback({ responseHeaders: headers });
  });
}

function attachNavigationGuards(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("http:") || url.startsWith("https:")) {
      void shell.openExternal(url);
      return { action: "deny" };
    }
    return { action: "allow" };
  });
  win.webContents.on("will-navigate", (event, url) => {
    const isApp = url.startsWith("app://");
    const isDevServer = usesDevServer && url.startsWith(DEV_SERVER_URL);
    if (!isApp && !isDevServer) {
      event.preventDefault();
      if (url.startsWith("http:") || url.startsWith("https:")) {
        void shell.openExternal(url);
      }
    }
  });
}

function deliverMenuCommand(contents: WebContents, command: MenuCommand): void {
  if (command.type === "open-folder") {
    void contents
      .executeJavaScript("window.floodlightOpenFolderPicker?.()", true)
      .catch((err: unknown) => console.error("Failed to open the folder picker.", err));
    return;
  }
  contents.send("menu:command", command);
}

function flushPendingCommands(contents: WebContents): void {
  const queued = pendingCommands.get(contents);
  pendingCommands.delete(contents);
  for (const command of queued ?? []) deliverMenuCommand(contents, command);
}

function dispatchMenuCommand(command: MenuCommand): void {
  if (!onboardingComplete) {
    showOnboardWindow();
    return;
  }
  if (command.type === "toggle-search") {
    toggleSearchWindow();
    return;
  }
  if (command.type === "open-settings") {
    showSettingsWindow();
    return;
  }
  const win = mainWindow ?? createMainWindow();
  win.show();
  win.focus();
  const contents = win.webContents;
  if (readyRenderers.has(contents)) {
    deliverMenuCommand(contents, command);
    return;
  }
  const queued = pendingCommands.get(contents) ?? [];
  queued.push(command);
  pendingCommands.set(contents, queued);
}

function createMainWindow(): BrowserWindow {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;

  const win = new BrowserWindow({
    ...MAIN_SIZE,
    minWidth: MIN_SIZE.width,
    minHeight: MIN_SIZE.height,
    backgroundColor: "#fafafa",
    title: "Floodlight",
    // Show immediately. Waiting on ready-to-show hid the window entirely when
    // the first paint never came (COOP/COEP on next dev, slow index host).
    show: true,
    ...macTitleBar,
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  mainWindow = win;

  win.webContents.once("did-fail-load", (_event, code, desc, url) => {
    console.error("[floodlight] renderer failed to load", { code, desc, url });
  });
  win.webContents.on("did-start-navigation", (event) => {
    if (event.isSameDocument) return;
    readyRenderers.delete(win.webContents);
    pendingCommands.delete(win.webContents);
  });
  win.on("closed", () => {
    if (mainWindow === win) {
      mainWindow = null;
      searchFolder = null;
    }
    if (process.platform !== "darwin" && !quitting) {
      app.quit();
    }
  });

  const emitFullScreen = () => {
    if (!win.isDestroyed()) {
      win.webContents.send("window:full-screen-changed", win.isFullScreen());
    }
  };
  win.on("enter-full-screen", emitFullScreen);
  win.on("leave-full-screen", emitFullScreen);

  attachNavigationGuards(win);
  loadRenderer(win, "/");
  return win;
}

function positionSearchWindow(win: BrowserWindow): void {
  const cursor = screen.getCursorScreenPoint();
  const { workArea } = screen.getDisplayNearestPoint(cursor);
  const width = Math.min(SEARCH_SIZE.width, workArea.width - 48);
  const height = Math.min(process.platform === "darwin" ? SEARCH_SIZE.height : SEARCH_MAX_HEIGHT, workArea.height - 48);
  const top = Math.min(workArea.height * 0.18, Math.max(8, workArea.height - SEARCH_MAX_HEIGHT - 16));
  win.setBounds({
    width,
    height,
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + top),
  });
}

function createSearchWindow(): BrowserWindow {
  if (searchWindow && !searchWindow.isDestroyed()) return searchWindow;

  const win = new BrowserWindow({
    ...SEARCH_SIZE,
    height: process.platform === "darwin" ? SEARCH_SIZE.height : SEARCH_MAX_HEIGHT,
    frame: false,
    transparent: true,
    backgroundColor: "#00000000",
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    show: false,
    title: "Floodlight Search",
    ...(process.platform === "darwin" ? { vibrancy: "popover", hasShadow: true } : {}),
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  searchWindow = win;
  positionSearchWindow(win);

  win.on("blur", () => {
    if (!win.isDestroyed() && win.isVisible()) hideSearchWindow();
  });
  win.on("closed", () => {
    if (searchWindow === win) searchWindow = null;
  });

  attachNavigationGuards(win);
  loadRenderer(win, "/search");
  return win;
}

function hideSearchWindow(): void {
  if (!searchWindow || searchWindow.isDestroyed()) return;
  searchWindow.hide();
  searchWindow.webContents.send("search:visibility", false);
}

function showSearchWindow(startInFolder = false): void {
  if (!onboardingComplete) {
    showOnboardWindow();
    return;
  }
  searchStartsInFolder = startInFolder;
  const win = createSearchWindow();
  positionSearchWindow(win);
  win.show();
  win.focus();
  win.webContents.send("search:visibility", true);
}

function toggleSearchWindow(): void {
  const win = searchWindow;
  if (win && !win.isDestroyed() && win.isVisible()) {
    hideSearchWindow();
    return;
  }
  showSearchWindow();
}

function isAuxWindow(win: BrowserWindow | null): boolean {
  return (
    win === searchWindow || win === settingsWindow || win === onboardWindow ||
    (win !== null && isVideoDecoderWindow(win))
  );
}

function showMainWindow(): BrowserWindow | null {
  if (!onboardingComplete) {
    showOnboardWindow();
    return null;
  }
  const win = createMainWindow();
  win.show();
  win.focus();
  return win;
}

function createAuxWindow(opts: {
  width: number;
  height: number;
  title: string;
  path: string;
  show?: boolean;
  minHeight?: number;
}): BrowserWindow {
  const win = new BrowserWindow({
    width: opts.width,
    height: opts.height,
    minWidth: 360,
    minHeight: opts.minHeight ?? 420,
    show: opts.show ?? true,
    title: opts.title,
    ...macTitleBar,
    fullscreenable: false,
    maximizable: false,
    webPreferences: {
      preload: join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  attachNavigationGuards(win);
  loadRenderer(win, opts.path);
  return win;
}

function showSettingsWindow(): void {
  if (!onboardingComplete) {
    showOnboardWindow();
    return;
  }
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    if (settingsPainted) {
      settingsWindow.show();
      settingsWindow.focus();
    }
    return;
  }
  const win = createAuxWindow({
    width: 500,
    height: 640,
    title: t("settingsTitle"),
    path: "/settings",
    show: false,
  });
  settingsWindow = win;
  win.once("ready-to-show", () => {
    settingsPainted = true;
    win.show();
  });
  win.webContents.on("did-fail-load", (_event, code, description, _url, isMainFrame) => {
    if (!isMainFrame || settingsPainted || code === -3) return;
    console.error("[floodlight] Settings failed to load", code, description);
    win.destroy();
  });
  win.on("close", (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });
  win.on("closed", () => {
    if (settingsWindow !== win) return;
    settingsWindow = null;
    settingsPainted = false;
  });
}

function showOnboardWindow(): void {
  if (onboardWindow && !onboardWindow.isDestroyed()) {
    onboardWindow.show();
    onboardWindow.focus();
    return;
  }
  const win = createAuxWindow({
    width: 580,
    height: 320,
    minHeight: 200,
    title: t("onboardTitle"),
    path: "/onboard",
  });
  onboardWindow = win;
  win.on("closed", () => {
    if (onboardWindow === win) onboardWindow = null;
  });
}

function finishOnboarding(): void {
  onboardingComplete = true;
  showMainWindow();
  if (onboardWindow && !onboardWindow.isDestroyed()) {
    onboardWindow.close();
  }
  dispatchMenuCommand({ type: "onboard-done" });
}

let quitting = false;

// Dev must not share the packaged app's lock — a Gatekeeper-blocked launch or
// a previous electron:dev can hold it and this process would exit with no window.
const gotLock = isDev || app.requestSingleInstanceLock();
if (!gotLock) {
  console.error("[floodlight] another instance is already running; exiting.");
  app.exit(0);
} else {
  app.on("second-instance", () => {
    showSearchWindow();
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
    refreshStatusTray();
  });
  ipcMain.on("menu:set-recents", (_event, value: unknown) => {
    if (!Array.isArray(value)) return;
    const recents: RecentFolder[] = [];
    for (const entry of value) {
      if (!entry || typeof entry !== "object") continue;
      const { id, name } = entry as { id?: unknown; name?: unknown };
      if (typeof id !== "string" || typeof name !== "string") continue;
      recents.push({ id, name });
    }
    setRecentFolders(recents);
  });
  ipcMain.on("menu:renderer-ready", (event) => {
    readyRenderers.add(event.sender);
    flushPendingCommands(event.sender);
  });
  ipcMain.on("search:hide", () => hideSearchWindow());
  ipcMain.on("search:show", (event, startInFolder: unknown) => {
    showSearchWindow(event.sender === mainWindow?.webContents && startInFolder === true);
  });
  ipcMain.on("onboard:resize", (event, height: unknown) => {
    const win = onboardWindow;
    if (!win || event.sender !== win.webContents || typeof height !== "number" || !Number.isFinite(height)) return;
    const bounds = win.getBounds();
    const work = screen.getDisplayMatching(bounds).workArea;
    const frame = bounds.height - win.getContentBounds().height;
    const nextHeight = Math.min(work.height, Math.max(200, Math.ceil(height) + frame));
    const centeredY = Math.round(bounds.y + bounds.height / 2) - Math.round(nextHeight / 2);
    const y = Math.max(work.y, Math.min(centeredY, work.y + work.height - nextHeight));
    if (nextHeight !== bounds.height || y !== bounds.y) win.setBounds({ ...bounds, y, height: nextHeight });
  });
  ipcMain.on("search:resize", (event, height: unknown) => {
    const win = searchWindow;
    if (process.platform !== "darwin" || !win || win.isDestroyed() || event.sender !== win.webContents) return;
    if (typeof height !== "number" || !Number.isFinite(height)) return;
    const bounds = win.getBounds();
    const { workArea } = screen.getDisplayMatching(bounds);
    const availableHeight = workArea.y + workArea.height - bounds.y - 16;
    const nextHeight = Math.min(Math.max(1, Math.ceil(height)), SEARCH_MAX_HEIGHT, Math.max(1, availableHeight));
    if (bounds.height !== nextHeight) win.setContentSize(bounds.width, nextHeight);
  });
  ipcMain.on("search:set-folder", (event, folder: SearchFolder | null) => {
    if (event.sender !== mainWindow?.webContents) return;
    searchFolder = typeof folder?.path === "string" && typeof folder.label === "string"
      ? { path: folder.path, label: folder.label }
      : null;
  });
  ipcMain.handle("search:get-context", (event) => {
    const isSearch = event.sender === searchWindow?.webContents;
    return { folder: isSearch ? searchFolder : null, startInFolder: isSearch && searchStartsInFolder };
  });
  ipcMain.on("window:settings", () => showSettingsWindow());
  ipcMain.on("window:onboard", () => showOnboardWindow());
  ipcMain.handle("onboard:open-mcp-agent", async (event, client: unknown) => {
    if (event.sender !== onboardWindow?.webContents || (client !== "codex" && client !== "claude")) {
      throw new Error("Invalid MCP setup request");
    }
    const launch = await desktopMcpConfig();
    const target = client === "codex" ? "Codex's user MCP configuration" : "the local Claude Desktop MCP configuration (claude_desktop_config.json)";
    const prompt = [
      `Please configure Floodlight as a local stdio MCP server in ${target}.`,
      "Add or update only the server named floodlight, preserving other settings. Use this exact launch configuration:",
      JSON.stringify(launch),
      "Verify the configuration and, if available, call Floodlight's status tool. Tell me if a client restart is needed.",
    ].join("\n");
    const base = client === "codex" ? "codex://new?prompt=" : "claude://code/new?q=";
    await shell.openExternal(base + encodeURIComponent(prompt));
  });
  ipcMain.handle("onboard:mcp-config", (event) => {
    if (event.sender !== onboardWindow?.webContents) throw new Error("Expected onboarding window");
    return desktopMcpConfig();
  });
  ipcMain.on("window:onboard-done", (event) => {
    if (event.sender === onboardWindow?.webContents) finishOnboarding();
  });
  ipcMain.on("window:show-main", () => showMainWindow());
  ipcMain.on("window:close-self", (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close();
  });
  ipcMain.on("search:reveal-main", (_event, path: unknown) => {
    hideSearchWindow();
    const win = showMainWindow();
    if (win && typeof path === "string" && path.length > 0) {
      win.webContents.send("menu:command", {
        type: "open-path",
        path,
      } satisfies MenuCommand);
    }
  });

  registerFsIpc();
  registerIndexIpc();

  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    quitting = true;
    globalShortcut.unregisterAll();
    void Promise.race([
      stopIndexHost(),
      new Promise<void>((resolve) => setTimeout(resolve, 3000)),
    ]).finally(() => {
      app.quit();
    });
  });

  app.whenReady().then(async () => {
    console.log(
      `[floodlight] ${isDev ? "dev" : "packaged"} v${app.getVersion()} electron ${process.versions.electron}`
    );
    setDesktopLocale(resolveDesktopLocale(app.getLocale()));
    registerMediaProtocol();
    if (!isDev) await clearCachesIfUpdated();
    if (usesDevServer) stripDevIsolationHeaders();
    else registerAppProtocol();
    buildAppMenu(dispatchMenuCommand);
    try {
      startIndexHost();
      onboardingComplete = (await invokeIndex("needsOnboarding")) === false;
    } catch (err) {
      console.error("[floodlight] index host failed to start", err);
    }
    showMainWindow();
    createStatusTray({
      showSearch: () => showSearchWindow(),
      showMain: () => showMainWindow(),
      showSettings: () => showSettingsWindow(),
    });
    const registered = globalShortcut.register(SEARCH_SHORTCUT, () => {
      toggleSearchWindow();
    });
    if (!registered) {
      console.warn(`Failed to register global shortcut ${SEARCH_SHORTCUT}`);
    }
    initAutoUpdater();

    app.on("activate", () => {
      const others = BrowserWindow.getAllWindows().filter(
        (w) => !w.isDestroyed() && !isAuxWindow(w)
      );
      if (others.length === 0) showMainWindow();
    });
  });

  app.on("will-quit", () => {
    globalShortcut.unregisterAll();
  });

  app.on("window-all-closed", () => {
    if (quitting) return;
    // The hidden search overlay counts as a window. Quit when the file manager
    // is gone on Windows/Linux; keep the search shortcut alive on macOS.
    const visible = BrowserWindow.getAllWindows().filter(
      (w) => !w.isDestroyed() && w.isVisible() && w !== searchWindow
    );
    if (visible.length === 0 && process.platform !== "darwin") {
      app.quit();
    }
  });
}
