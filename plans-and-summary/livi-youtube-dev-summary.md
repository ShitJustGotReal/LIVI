# LIVI YouTube Integration — Development Summary

## Overview

A native YouTube TV tab (`https://www.youtube.com/tv`) was added to LIVI using an Electron `WebContentsView` overlaid on the main window. The implementation covers tab navigation, background audio, network resilience, and automatic exit handling.

---

## Architecture

- **Main process**: `YouTubeViewManager.ts` owns the `WebContentsView` lifecycle — creation, show/hide, bounds, load retry, exit detection.
- **IPC**: `src/main/ipc/youtube.ts` registers handlers: `youtube:activate`, `youtube:deactivate`, `youtube:destroy`, `youtube:get-state`.
- **Renderer**: `YouTube.tsx` is a React route component that calls activate/deactivate IPC and shows a network-wait screen. It renders `null` — the WebContentsView is overlaid by the main process.
- **Preload bridge**: `window.projection.youtube.*` exposes IPC to the renderer.

### Background Audio — Off-Screen Approach

When hiding YouTube (background play enabled), the view is **moved off-screen** (`x = -width`) rather than removed from `contentView`. This keeps the WebContents attached, so Chromium never fires `visibilitychange → hidden`, `IntersectionObserver`, or `ResizeObserver` events inside the YouTube TV page — audio continues uninterrupted.

---

## Files Changed

### New Files
| File | Purpose |
|---|---|
| `src/main/features/youtube/YouTubeViewManager.ts` | WebContentsView lifecycle manager |
| `src/main/ipc/youtube.ts` | IPC handler registration |
| `src/renderer/src/components/pages/youtube/YouTube.tsx` | React route component |
| `src/renderer/src/components/pages/youtube/index.ts` | Barrel export |

### Modified Files
| File | Change |
|---|---|
| `src/main/shared/types/Config.ts` | Added `youtube: WindowAssignment`, `youtubeBackgroundPlay: boolean`, added `'youtube'` to `startPage` union |
| `src/main/shared/types/DefaultConfig.ts` | Added defaults: `youtube: {main:true, dash:false, aux:false}`, `youtubeBackgroundPlay: true` |
| `src/main/index.ts` | Calls `initYouTubeViewManager(mainWin)` after window creation |
| `src/main/ipc/index.ts` | Calls `registerYoutubeIpc(runtimeState)` |
| `src/preload/index.ts` | Added `window.projection.youtube.*` bridge; IPC listeners for `youtube:navigated-back` and `youtube:exited` |
| `src/renderer/src/env.d.ts` | Added `youtube` type to `Window.projection` |
| `src/renderer/src/constants.ts` | Added `ROUTES.YOUTUBE = '/youtube'` |
| `src/renderer/src/routes/types.ts` | Added `RoutePath.YouTube = 'youtube'` |
| `src/renderer/src/routes/appRoutes.tsx` | Added `/youtube` route |
| `src/renderer/src/components/pages/index.ts` | Added `YouTube` export |
| `src/renderer/src/components/navigation/useTabsConfig.tsx` | Added YouTube tab for main role |
| `src/renderer/src/components/layouts/AppLayout.tsx` | Added "▶ YouTube" chip always visible on `ROUTES.HOME`; auto-hides during AA streaming |
| `src/renderer/src/store/store.ts` | Added `youtubeSessionActive` + `setYoutubeSessionActive` to `StatusStore` |
| `src/renderer/src/routes/schemas/generalSchema.ts` | Added YouTube section in Tab Settings; added YouTube to Start Page options |
| `src/renderer/src/routes/schemas/__tests__/generalSchema.test.ts` | Updated Start Page options test |
| `src/renderer/src/App.tsx` | Added `youtube: ROUTES.YOUTUBE` to `START_PAGE_ROUTE` |
| `src/renderer/src/locales/en.json` | Added `youtubeSettings`, `youtubeBackgroundPlay`, `startPageYoutube` |
| `src/renderer/src/locales/de.json` | Same |
| `src/renderer/src/locales/fr.json` | Same |
| `src/renderer/src/locales/ua.json` | Same |

---

## Key Implementation Details

### YouTubeViewManager.ts — State

```ts
let view: WebContentsView | null = null
let isInContentView = false       // true when view is in contentView
let isHiddenOffScreen = false     // true when hidden via negative-X bounds
let sessionActive = false         // true while view exists (drives chip visibility)
let backgroundPlayEnabled = false // synced from config
let needsReload = false           // true after load failure
let currentLoadFailed = false     // distinguishes service-worker-cached did-finish-load
let reloadTimer: ReturnType<typeof setTimeout> | null = null
let backActionPending = false     // skip redundant deactivate after injected back button
```

### Show/Hide Logic

- **`showYouTubeView()`**: Creates view if null or webContents is destroyed. Re-adds to contentView if not present. Sets `isHiddenOffScreen = false` and calls `updateBounds()` to restore full-screen bounds. If URL is not YouTube (blank, error page, or `needsReload`), calls `loadURL(YOUTUBE_TV_URL)` instead of `video.play()`.
- **`hideYouTubeView(backgroundPlay)`**: If `backgroundPlay=true`, sets `isHiddenOffScreen = true` and calls `updateBounds()` (moves to `x = -width`). If `false`, removes from contentView and pauses video. `sessionActive` stays `true` until `destroyYouTubeView`.

### Network Resilience

- `did-fail-load` sets `needsReload = true` and `currentLoadFailed = true`. If view is on-screen, calls `scheduleReload()` which retries every 3 seconds.
- `did-finish-load`: if `currentLoadFailed` is true (service worker served cached content after failure), keeps retrying — does NOT clear `needsReload`. Only clears on a genuine successful load (no prior failure flag).
- `showYouTubeView` always checks `view.webContents.getURL()` — if not a YouTube URL, triggers `loadURL` regardless of flags.

### Exit Detection

| Event | Action |
|---|---|
| Injected "← Back to LIVI" button click | `handleBackAction()` → `hideYouTubeView(true)` + broadcast `youtube:navigated-back` |
| `did-navigate` to non-YouTube URL | `needsReload = true` + broadcast `youtube:exited` |
| `render-process-gone` (renderer crash) | `needsReload = true` + broadcast `youtube:exited` |

Both `youtube:navigated-back` and `youtube:exited` cause `YouTube.tsx` to navigate to `ROUTES.HOME`.

### Race Condition Fix — Back Button + Deactivate

When the injected back button fires, `backActionPending = true` is set. The React cleanup's subsequent `youtube:deactivate` IPC call checks `takeBackActionPending()` — if `true`, the deactivate is skipped (view already correctly hidden with `backgroundPlay=true`).

### Renderer Crash Recovery

In `showYouTubeView`, before using `view.webContents`:
```ts
if (!view.webContents || view.webContents.isDestroyed()) {
  // Remove stale view, create fresh
  parentWindow.contentView.removeChildView(view)
  isInContentView = false
  view = createView()
}
```

---

## Settings

Under **General → Tab Settings → YouTube Settings**:
- Main / Dash / Aux screen assignment checkboxes
- "Background Play" toggle (persisted as `youtubeBackgroundPlay` in config)

Under **General → Start Page**: YouTube is listed as an option.

> **Important**: `youtubeBackgroundPlay` defaults to `true` in code, but if an older config.json on disk has it as `false`, the setting must be toggled ON in settings or set manually in `~/.config/LIVI/config.json`.

---

## "▶ YouTube" Chip

Always shown on `ROUTES.HOME` (the AA/projection screen), regardless of whether a YouTube session is active. Auto-hides when AA is streaming (same mechanism as the nav bar). Tapping it:
- If YouTube was playing in the background → `showYouTubeView()` restores full-screen bounds and resumes
- If YouTube was never started or was destroyed → `showYouTubeView()` creates a fresh view and loads YouTube TV

---

## Build & Deploy

```bash
# Build
cd ~/livi-source/LIVI
pnpm run build:app
./node_modules/.bin/electron-builder --linux AppImage --arm64 --publish never --config

# Deploy
pkill -f LIVI.AppImage
cp dist/*.AppImage ~/LIVI/LIVI.AppImage
chmod +x ~/LIVI/LIVI.AppImage
~/LIVI/LIVI.AppImage --no-sandbox > ~/LIVI/LIVI.log 2>&1 &
```

No compositor rebuild needed for any of the YouTube changes (all TypeScript/React).

---

## Pending / Not Done

| Item | Status |
|---|---|
| Physical back button mapping for exiting YouTube TV | Not finalized — controls TBD |
| Steering wheel integration (Phase 6) | Explicitly deferred |
| Driving speed lock (Phase 7.1) | Not started |
| Formal tests for YouTube feature | Not started |
| 0×0 bounds experiment (vs off-screen) | Deferred — try after config fix confirmed stable |
