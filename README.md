<p align="center">
  <img src="./assets/logo.png" alt="Floodlight logo" width="96" /><br/>
  Search your files by what’s in them — fully offline, on your device.
</p>

# floodlight.

[![Follow @wassgha on X](https://img.shields.io/badge/Follow%20@wassgha-000000?logo=x&logoColor=white)](https://x.com/wassgha)

**A local-first visual workspace.** Search, organize, and tag photos, PDFs,
documents, recordings, videos, and code by what they show, say, or contain —
not just by filename and metadata.

The first release is a floating search palette on the desktop (the same role
as the system-wide search overlay) and an integrated search bar on the web.
A full file-manager workspace comes later. Both the web app and the Electron
desktop app share this codebase.

## Why

System search is good at names, dates, and text it already extracted. Floodlight
is for the other half: *the photo of a dog on the beach*, *the lease clause
about pets*, *the minute of a recording where they talk about sleep*, *the
function that retries a failed call*. Queries run against on-device embeddings
(EmbeddingGemma 2 and other local models). Nothing you index leaves your
computer.

## Status

This repository is the **app skeleton**: dual web + desktop builds, window
chrome, tray and global shortcut on desktop (`⇧⌘Space` / `Ctrl+Shift+Space`),
i18n, settings, and a preview of the search / workspace UI. Indexing, models,
and real results are not wired yet.

## Stack

| Piece | Tech |
| --- | --- |
| App | [Next.js](https://nextjs.org) + React + TypeScript + Tailwind |
| Desktop | [Electron](https://www.electronjs.org/) + [electron-builder](https://www.electron.build/) (auto-update from GitHub Releases) |
| State | zustand |
| Search (upcoming) | On-device multimodal embeddings (EmbeddingGemma 2 and other local models) |

## Development

```bash
npm install
npm run dev            # Next.js web app (http://localhost:3000)
npm run electron:dev   # Electron shell + Next.js dev server
npm run build          # production web build
npm run dist           # unsigned desktop installers into dist/
npm run lint           # eslint
```

For desktop packaging, signing, and cutting releases, see
[RELEASING.md](./RELEASING.md).

## Surfaces

- **Desktop** — floating search palette from a global shortcut; tray icon;
  later, a workspace window that replaces the system file manager.
- **Web** — the workspace with search built in (no global shortcut, no tray).

Chromium is recommended for the web app. The desktop app bundles Chromium via
Electron. Cross-origin isolation headers (`COOP`/`COEP`) are already set so
on-device models can use `SharedArrayBuffer` when they land.

## Telemetry

By default, Floodlight can report anonymous usage stats and crash reports so we
can tell how many people actually use it and what’s breaking. You can turn both
off in **Settings → Privacy → Help improve the app**. Crash reports go to
Sentry and carry a stack trace, the app version, and the platform — never file
contents or paths.

## License

Copyright (c) 2026 Wassim Gharbi and Floodlight contributors.

Licensed under the [PolyForm Noncommercial License 1.0.0](LICENSE).
You may use, modify, and share Floodlight for noncommercial purposes only, and
you must retain the required copyright notice. Commercial use (including
reselling or redistributing the software for a fee) is not permitted under
this license. Contact the author for commercial licensing.

---

[![License: PolyForm Noncommercial](https://img.shields.io/badge/license-PolyForm%20Noncommercial-111?style=flat-square)](LICENSE)
[![Platforms](https://img.shields.io/badge/platforms-Web%20·%20macOS%20·%20Windows%20·%20Linux-111?style=flat-square)](#development)
[![Electron](https://img.shields.io/badge/Electron-42-111?style=flat-square&logo=electron&logoColor=9FEAF9)](https://www.electronjs.org/)

Built by [@wassgha](https://x.com/wassgha).
