import { readFileSync } from "node:fs";
import type { NextConfig } from "next";

// Telemetry reports which version is in use, so the client needs the version at
// build time. Read from package.json rather than duplicated in a constant that
// `npm version` would silently leave stale.
const { version } = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8")
) as { version: string };

// STATIC_EXPORT=1 emits the static bundle shipped to both targets: the web app
// and the Electron shell (which sets isolation headers itself in electron/main.ts).
// Both serve from the root, so there is no basePath. The headers() below only
// covers `next dev`, where neither applies.
const isExport = process.env.STATIC_EXPORT === "1";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  serverExternalPackages: [
    "@electric-sql/pglite",
    "@electric-sql/pglite-pgvector",
    "@huggingface/transformers",
    "pdfjs-dist",
  ],
  turbopack: {},
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  webpack: (config) => {
    config.resolve = config.resolve ?? {};
    config.resolve.alias = {
      ...(config.resolve.alias ?? {}),
      "onnxruntime-node": false,
      sharp: false,
    };
    config.resolve.fallback = {
      ...(config.resolve.fallback ?? {}),
      fs: false,
      path: false,
      crypto: false,
      os: false,
      child_process: false,
    };
    config.experiments = { ...config.experiments, asyncWebAssembly: true };
    return config;
  },
  // Sentry stack traces are unreadable against a minified bundle. The source is
  // public anyway, so serving maps costs no secrecy.
  productionBrowserSourceMaps: true,
  // Inlined into the client bundle at build time (both targets are static, so
  // there is no runtime env to read this from).
  env: { NEXT_PUBLIC_APP_VERSION: version },
  ...(isExport
    ? {
        output: "export" as const,
        trailingSlash: true,
        images: { unoptimized: true },
      }
    : {
        // SharedArrayBuffer needs a cross-origin-isolated context. credentialless
        // still isolates the page while letting Hugging Face ONNX weights load
        // (they are not served with Cross-Origin-Resource-Policy: require-corp).
        async headers() {
          return [
            {
              source: "/(.*)",
              headers: [
                { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
                { key: "Cross-Origin-Embedder-Policy", value: "credentialless" },
              ],
            },
          ];
        },
      }),
};

export default nextConfig;
