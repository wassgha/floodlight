import { readFileSync } from "node:fs";
import type { NextConfig } from "next";

const { version } = JSON.parse(
  readFileSync(new URL("./package.json", import.meta.url), "utf8")
) as { version: string };

// STATIC_EXPORT=1 emits the static bundle shipped to both targets: the web app
// and the Electron shell (which sets isolation headers itself in electron/main.ts).
const isExport = process.env.STATIC_EXPORT === "1";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  productionBrowserSourceMaps: true,
  env: { NEXT_PUBLIC_APP_VERSION: version },
  ...(isExport
    ? {
        output: "export" as const,
        images: { unoptimized: true },
      }
    : {
        // SharedArrayBuffer will be required once on-device embedding models
        // run in the renderer. Keep isolation headers in `next dev` so that
        // work can land without a later header rewrite.
        async headers() {
          return [
            {
              source: "/(.*)",
              headers: [
                { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
                { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
              ],
            },
          ];
        },
      }),
};

export default nextConfig;
