# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A personal Real-Debrid client (inspired by Debrid Media Manager) shipped as three independent pieces in one repo:

- `src/` — mobile-first PWA (React 19, Vite, TypeScript, TanStack Query v5, Zustand, React Router, Tailwind v4). Deployed to GitHub Pages.
- `worker/` — Cloudflare Worker (`rd-proxy`) that the published web needs as a CORS proxy.
- `ios/` — native SwiftUI app (`RDManager`, iOS 17+, VLCKit) distributed as an unsigned IPA through a SideStore source.

The web and iOS apps do not share code; they implement the same features in parallel (Biblioteca, Explorar, Fuentes, Descargas, Cuenta, DMM Cast, offline downloads). A feature change often has to be made in both.

## Conventions

- All UI text, code comments and commit messages are in Spanish. Commit subjects are prefixed by area: `Web: …`, `iOS: …` (older ones use the screen name, e.g. `Descargas: …`).
- There are no tests and no linter. `npm run typecheck` is the only check (strict, with `noUnusedLocals`/`noUnusedParameters`, so unused code fails the build).

## Commands

### Web

```bash
npm install          # also runs patch-package (see "libmedia" below)
npm run dev          # Vite on the LAN (--host), to test from a phone
npm run typecheck    # tsc, no emit
npm run build        # copies libmedia chunks → tsc → vite build (dist/)
npm run preview
```

Every push to `main` builds and deploys to GitHub Pages (`.github/workflows/deploy.yml`), with `VITE_RD_PROXY_URL` taken from the repo variable `RD_PROXY_URL`.

### Worker

```bash
cd worker && npx wrangler deploy
```

Allowed origins live in `worker/wrangler.toml` (`ALLOWED_ORIGINS`); localhost is always allowed.

### iOS

The Xcode project is generated and not committed:

```bash
cd ios && xcodegen generate      # creates RDManager.xcodeproj from project.yml
```

Release flow (as done in the git history):

1. Bump `MARKETING_VERSION` in `ios/project.yml` and commit the changes (`iOS: versión X (…)`).
2. `ios/scripts/build-ipa.sh "novedades de esta versión"` — builds the unsigned IPA to `ios/build/RDManager-X.ipa` and rewrites `ios/source.json`. The build number is the git commit count, so run it after committing.
3. Attach the IPA to GitHub release `vX` (the download URL in `source.json` points there).
4. Commit `ios/source.json` (`iOS: fuente de SideStore para la versión X`) and push; SideStore reads it from `main`.

## Web architecture

### Network and CORS (the main constraint)

Real-Debrid's API only sends CORS headers to `localhost`, and several other endpoints have their own restrictions. This shapes the whole API layer (`src/api/`):

- `realdebrid.ts` — `rdOrigin()` picks the base URL: the proxy from settings (`rdProxyUrl`), else the build-time `VITE_RD_PROXY_URL`, else Real-Debrid directly (only works on localhost). Errors are `RdError`; a 401 anywhere logs the user out (`main.tsx`).
- Real-Debrid file links have no CORS either, so in-browser playback and offline downloads go through the worker's `/stream?u=` route (`streamProxyUrl`), which also fixes RD answering 200 to Range requests.
- `dmmcast.ts` — DMM's API rejects CORS preflights, so the token is sent in a form-urlencoded body (a "simple" request), never as `Authorization` and never in the URL. Listing casts is the exception and always goes through the worker's `/dmm/api/stremio/links` route.
- `catalog.ts` (Cinemeta metadata, torrent name → title identification), `sources.ts` (Torrentio, Peerflix, MediaFusion, merged and deduplicated by hash) and `subtitles.ts` (OpenSubtitles addon, SRT → WebVTT) are public Stremio addons called directly.

The worker is deliberately not an open proxy: it only forwards `/rest/1.0/*` to Real-Debrid, that one DMM route, and `/stream` for `*.real-debrid.com` hosts. Keep new routes equally narrow.

### State

- `src/store/settings.ts` — one persisted Zustand store holding the token, preferences, and user data that has no server: `castHistory`, `libraryMap` (manual torrent → title associations), `offline` (downloaded files), `playProgress`. It is persisted to IndexedDB (`store/idb.ts`), with a migration from the older localStorage format. `main.tsx` waits for rehydration before rendering. (The README still says localStorage.)
- Server data goes through TanStack Query; all hooks and query keys (`qk`) are in `src/hooks/rd.ts`. The query cache is also persisted to IndexedDB, but only keys starting with `rd` or `catalog` (excluding searches) — pick query keys with that in mind.

### Routing and pages

`HashRouter` (so any static host works) with routes in `src/App.tsx`. The bottom tabs are Biblioteca (`/`, poster library), Explorar, Fuentes, Descargas and Cuenta. Naming is easy to mix up:

- `BibliotecaPage` is the poster library of identified titles; `LibraryPage` is the raw torrent list, shown inside `FuentesPage` together with `DownloadsPage` (RD's unrestricted-links history).
- `DescargasPage` is offline downloads stored on the device.
- `/play/:hash/:file` is the single playback URL for both local and remote copies; `PlayPage` decides which one to use.

How a torrent gets its title (used by Biblioteca, series episodes and offline downloads): manual association in `libraryMap` (per file or per torrent) → DMM Cast history → exact name match against Cinemeta (`identifyTorrentName`, which returns nothing rather than guess). See `hooks/libraryMeta.ts` and `hooks/seriesLibrary.ts`.

### Playback and libmedia

`components/LibmediaPlayer.tsx` wraps `@libmedia/avplayer` (WASM) and is lazy-loaded. libmedia loads its own chunks at runtime from the folder of its module, which needs three pieces to stay in sync:

- `vite.config.ts` excludes it from `optimizeDeps` (otherwise the chunks 404 in dev).
- `scripts/copy-libmedia-chunks.mjs` copies `*.avplayer.js` into `public/assets/` (gitignored) before each build.
- `patches/@libmedia+avplayer+1.4.0.patch` patches the minified chunks (AVI/xvid fix), applied by `patch-package` on install. The patch is tied to version 1.4.0; upgrading the package means redoing it.

`public/libmedia-test.html` is a standalone page for testing the player.

### Offline downloads

`src/offline/`: `download.worker.ts` downloads with a single open-ended Range request (`bytes=offset-`, so pause/resume continues from the size on disk) into OPFS (`createSyncAccessHandle` only works in a worker), `store.ts` tracks in-memory progress, `start.ts` resolves the title. Items are keyed `hash|fileId`. Requests are never retried on purpose: each attempt counts against the hoster's traffic limit.

## iOS architecture

`ios/RDManager/`: `Services/` holds singletons that mirror the web's API and stores (`RealDebridAPI` actor, `DMMCast`, `Cinemeta`, `Sources`, `LibraryIndex`, `OfflineStore`, `TorrentIdentifier`), and `Views/` holds the SwiftUI screens, one per tab in `ContentView`. The token is stored in the Keychain; everything else is in `UserDefaults`. Offline downloads use a background `URLSession` and files in Application Support. Playback uses VLCKit (`Views/PlayerController.swift`). The native app calls Real-Debrid directly and does not use the worker.
