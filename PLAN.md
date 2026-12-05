# Floodlight plan

Floodlight is a **local-first visual workspace**: a file manager plus search
that ranks files by what’s in them (pictures, pages, spoken moments, code),
not just names and metadata.

## Hosts

```
Web (Next static export)          Desktop (Electron)
  workspace + search bar            floating search palette
                                    tray + global shortcut
                                    workspace window (later)
                 \                  /
                  shared renderer
                  (Next.js + React)
```

Both targets are the same Next.js app. `npm run dev` is the web app.
`npm run electron:dev` wraps it in Electron. Production desktop is a static
export served over a privileged `app://` protocol with the same COOP/COEP
headers the web host sends, so on-device models can use SharedArrayBuffer.

## First release

A cross-platform floating search overlay:

- Global shortcut (`⇧⌘Space` / `Ctrl+Shift+Space`)
- Tray / menu-bar presence
- On-device multimodal embeddings (EmbeddingGemma 2 and other local models)
- Results that open the file, and later jump to a page, timestamp, or line

The workspace file manager is intentionally later.

## Data that must never leave the device

File bytes, paths, embeddings, and queries stay local. Telemetry (opt-out) is
anonymous install counts and crash stacks with paths scrubbed.

## Layout (this skeleton)

| Path | Role |
| --- | --- |
| `app/` | Next.js App Router |
| `components/` | Search palette, workspace shell, settings |
| `electron/` | Main process, preload, menus, tray, updater |
| `lib/` | i18n, theme, telemetry, preview results |
| `hooks/` | Appearance, window chrome, platform |
| `tests/` | i18n + shell unit tests |
