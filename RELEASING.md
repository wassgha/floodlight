# Releasing Floodlight

Releases are built and published automatically by GitHub Actions
(`.github/workflows/release.yml`) whenever you push a `v*.*.*` tag. Each platform
runs on its own runner (macOS / Ubuntu / Windows), and electron-builder uploads
the installers **and** the `latest-*.yml` update manifests to a GitHub Release.
The app's auto-updater (`electron/updater.ts`) reads those manifests straight
from the release — there is no separate update server to maintain.

The desktop build packages the Next.js **static export** (`out/`) inside Electron.
Before packaging each architecture, `scripts/package-node.mjs` downloads and
verifies the pinned Node runtime for the index worker. The runtime and its license
are included in the app resources.

## Cutting a release

From a clean working tree, run one of the cut scripts. Each bumps the version
in `package.json`, makes a `Release vX.Y.Z` commit, creates a matching `vX.Y.Z`
tag, and pushes both — which triggers the release workflow:

```bash
npm run cut:patch   # 0.1.0 -> 0.1.1
npm run cut:minor   # 0.1.0 -> 0.2.0
npm run cut:major   # 0.1.0 -> 1.0.0
```

> These wrap `npm version <type> && git push --follow-tags`. `npm version`
> refuses to run with uncommitted changes, so commit your work first.

Then watch the build at <https://github.com/wassgha/floodlight/actions>.
electron-builder uploads installers to a **draft** GitHub Release while the
three platform jobs run. Once they all succeed, the `publish` job writes
AI-generated release notes (from the diff since the previous tag) and flips
the release to **published**. Auto-update only picks up published releases.

To preview notes for unreleased commits on your machine:

```bash
npm run notes:preview   # needs AI_GATEWAY_API_KEY in .env
```

## Required GitHub secrets

The macOS bundle identifier is `pro.floodlight.app`.

Signing is optional. If `CSC_LINK` is unset, the Mac job publishes an **unsigned**
`.dmg` with `identity: null` so electron-builder does **not** ad-hoc re-sign
Electron Framework (that combination plus quarantine is what Gatekeeper reports
as “Floodlight is damaged and can’t be opened”). After a browser download:

```bash
xattr -cr ~/Downloads/Floodlight-mac-arm64.dmg
# then copy Floodlight.app to /Applications and:
xattr -cr /Applications/Floodlight.app
```

Right-click the app → **Open** the first time. Set the Apple secrets below to
sign and notarize instead — the Mac job then drops `identity: null` and uses
the Developer ID cert.

Set these under **Settings → Secrets and variables → Actions**.
A single Developer ID cert + App Store Connect API key works across app IDs.

| Secret | What it is |
| --- | --- |
| `CSC_LINK` | base64-encoded Developer ID Application `.p12` certificate |
| `CSC_KEY_PASSWORD` | password for that `.p12` |
| `APPLE_API_KEY` | base64-encoded App Store Connect API key (`.p8`) — used for notarization |
| `APPLE_API_KEY_ID` | the API key's 10-character Key ID |
| `APPLE_API_ISSUER` | the API key's Issuer ID (UUID) |
| `AI_GATEWAY_API_KEY` | Vercel AI Gateway key — generates release notes in the publish job (optional; skipped if unset) |
| `SENTRY_DSN` | Floodlight project DSN (`floodlight-00` / `floodlight`) |
| `SENTRY_ORG` | `floodlight-00` |
| `SENTRY_PROJECT` | `floodlight` |
| `SENTRY_AUTH_TOKEN` | org token with `project:releases` — uploads desktop source maps |

`GITHUB_TOKEN` is provided automatically by Actions — no setup needed.

> Windows and Linux builds are currently **unsigned**. To sign Windows later,
> add a code-signing cert and pass `CSC_LINK`/`CSC_KEY_PASSWORD` to the
> Windows job (electron-builder picks them up the same way).

## Windows arm64

`build.win` targets both `x64` and `arm64`, cross-built from the same x64
runner — the app has no native modules (`--config.npmRebuild=false`), so
electron-builder just fetches the arm64 Electron and packs it.
