#!/usr/bin/env node
/**
 * Bundle Electron main + preload into electron-dist/ so the packaged app
 * does not need to ship the whole Next.js node_modules tree (the renderer
 * already lives inside the static `out/` export).
 */
import { build } from "esbuild";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";

rmSync("electron-dist", { recursive: true, force: true });
mkdirSync("electron-dist", { recursive: true });

copyFileSync("mcp/desktop-relay.mjs", "electron-dist/desktop-relay.mjs");

const shared = {
  bundle: true,
  platform: "node",
  target: "node20",
  sourcemap: true,
  external: ["electron"],
  logLevel: "info",
  // The main bundle is parsed synchronously on every launch, before any window
  // exists, and the Sentry SDK drags in ~400kb of OpenTelemetry it can't
  // tree-shake. Minifying roughly halves the parse: 1832kb -> 803kb.
  minify: true,
  // Sentry groups issues partly by error class name, and both electron-updater
  // and the Sentry integration filter in electron/sentry.ts match on names.
  // Worth 57kb to keep `.name` intact rather than debug mangled identifiers.
  keepNames: true,
  define: {
    // The packaged app has no build-time env, so the DSN has to be baked in.
    // Same variable as the renderer, so there is only one thing to configure.
    "process.env.NEXT_PUBLIC_SENTRY_DSN": JSON.stringify(
      process.env.NEXT_PUBLIC_SENTRY_DSN ?? ""
    ),
  },
};

await build({
  ...shared,
  entryPoints: ["electron/main.ts"],
  outfile: "electron-dist/main.js",
  format: "cjs",
});

await build({
  ...shared,
  entryPoints: ["electron/preload.ts"],
  outfile: "electron-dist/preload.js",
  format: "cjs",
});

await build({
  ...shared,
  entryPoints: ["electron/index-host.ts"],
  outfile: "electron-dist/index-host.js",
  format: "cjs",
  // PGlite, transformers, and pdfjs load wasm/native assets from their
  // own packages; keep them external so those paths still resolve.
  external: [
    "electron",
    "@electric-sql/pglite",
    "@electric-sql/pglite-pgvector",
    "@huggingface/transformers",
    "pdfjs-dist",
    "pdfjs-dist/legacy/build/pdf.mjs",
    "mammoth",
    "weightlift",
    "weightlift/transformers",
    "@modelcontextprotocol/sdk",
  ],
});

await build({
  entryPoints: ["lib/files/video-decoder.ts"],
  outfile: "electron-dist/video-decoder.js",
  bundle: true,
  platform: "browser",
  format: "iife",
  globalName: "FloodlightVideo",
  minify: true,
});

console.log("[build-electron] wrote electron-dist/main.js + preload.js + index-host.js");
