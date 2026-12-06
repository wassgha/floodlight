#!/usr/bin/env node
/**
 * Wait until the Next.js dev server responds, then launch Electron.
 * Used by `npm run electron:dev` so the window doesn't race the server.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const electronPkg = dirname(require.resolve("electron/package.json"));

const staticRenderer = process.argv.includes("--static");
const url = process.env.ELECTRON_START_URL ?? "http://localhost:3000";
const timeoutMs = 60_000;
const start = Date.now();

function resolveElectronBinary() {
  const readPath = () => {
    try {
      const resolved = require("electron");
      return typeof resolved === "string" ? resolved : null;
    } catch {
      return null;
    }
  };
  const existing = readPath();
  if (existing && existsSync(existing)) return existing;

  const install = join(electronPkg, "install.js");
  console.log("[electron-dev] Electron binary missing; downloading…");
  const result = spawnSync(process.execPath, [install], {
    stdio: "inherit",
    cwd: process.cwd(),
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error("Failed to download the Electron binary");
  }
  const installed = readPath();
  if (!installed || !existsSync(installed)) {
    throw new Error("Electron installed but the binary path is missing");
  }
  return installed;
}

async function waitForServer() {
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url, { redirect: "manual" });
      // Any HTTP response means the server is up (even 404 / 500).
      if (res.status > 0) return;
    } catch {
      // not ready
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

const electronPath = resolveElectronBinary();
if (!staticRenderer) await waitForServer();
console.log(`[electron-dev] launching ${electronPath} → ${staticRenderer ? "local static export" : url}`);
const child = spawn(String(electronPath), ["."], {
  stdio: "inherit",
  cwd: process.cwd(),
  env: {
    ...process.env,
    ELECTRON_START_URL: url,
    ...(staticRenderer ? { FLOODLIGHT_DESKTOP_STATIC: "1" } : {}),
    ELECTRON_ENABLE_LOGGING: process.env.ELECTRON_ENABLE_LOGGING ?? "1",
  },
});
child.on("error", (err) => {
  console.error("[electron-dev] failed to spawn Electron", err);
  process.exit(1);
});
child.on("exit", (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  process.exit(code ?? 0);
});
