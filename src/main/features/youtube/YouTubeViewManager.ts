import { join } from 'node:path'
import { broadcastToRenderers } from '@main/window/broadcast'
import { BrowserWindow, ipcMain, WebContentsView } from 'electron'

const YOUTUBE_TV_URL = 'https://www.youtube.com/tv'
const FALLBACK_URL = `file://${join(__dirname, '../renderer/youtube-fallback.html')}`

let touchStepPx = 60

export function setYouTubeTouchStepPx(px: number): void {
  touchStepPx = Math.max(10, Math.round(px))
}

// Overlay buttons injected into the YouTube page — positioned to match AA right-side taskbar.
// Uses createElementNS (no innerHTML) to avoid YouTube TV's Trusted Types CSP enforcement.
// Positions are computed from window.innerWidth/Height so they scale across display resolutions.
function buildOverlayButtonsJs(stepThresh: number): string {
  return `
(function() {
  var sw = window.innerWidth;
  var sh = window.innerHeight;
  // Reference: 1280×720. Two rectangular buttons side by side centred at (830,68).
  var btnW     = Math.round(sw * 125 / 1280);
  var btnH     = Math.round(sh *  80 / 720);
  var btnTop   = Math.round(sh *  28 / 720);
  var backLeft = Math.round(sw * 946 / 1280);
  var homeLeft = Math.round(sw * 1113 / 1280);

  function makeSvgIcon(pathD, size) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathD);
    path.setAttribute('fill', 'white');
    svg.appendChild(path);
    return svg;
  }

  function makeBtn(id, pathD, left, top, width, height, onClick) {
    if (document.getElementById(id)) return;
    var btn = document.createElement('button');
    btn.id = id;
    btn.appendChild(makeSvgIcon(pathD, Math.round(height * 0.5)));
    Object.assign(btn.style, {
      position: 'fixed',
      left: left + 'px',
      top: top + 'px',
      width: width + 'px',
      height: height + 'px',
      borderRadius: '8px',
      background: 'rgba(28,28,28,0.82)',
      border: '1.5px solid rgba(255,255,255,0.2)',
      boxShadow: '0 2px 10px rgba(0,0,0,0.55)',
      cursor: 'pointer',
      zIndex: '999999',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '0',
      outline: 'none',
      transition: 'opacity 300ms ease',
    });
    btn._liviOnClick = onClick;
    btn.addEventListener('click', onClick);
    document.body.appendChild(btn);
  }

  // Back button — left-arrow icon (left of centre, x=684–809 at 1280px)
  makeBtn('__livi-back-yt__', 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z',
    backLeft, btnTop, btnW, btnH,
    function() {
      var target = document.activeElement || document.body;
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }));
    }
  );

  // Home button — house icon, back to LIVI (right of centre, x=851–976 at 1280px)
  makeBtn('__livi-back-livi__', 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z',
    homeLeft, btnTop, btnW, btnH,
    function() { location.href = 'livi://back'; }
  );

  // Auto-hide: fade out after 5 s of inactivity, reappear on any touch or click.
  // Guard prevents duplicate listeners when re-injected on SPA navigation.
  if (!window.__liviOverlayActive) {
    window.__liviOverlayActive = true;
    var HIDE_IDS = ['__livi-back-livi__', '__livi-back-yt__'];
    var hideTimer = null;

    function setVisible(visible) {
      HIDE_IDS.forEach(function(id) {
        var b = document.getElementById(id);
        if (!b) return;
        b.style.opacity = visible ? '1' : '0';
        b.style.pointerEvents = visible ? 'auto' : 'none';
      });
    }

    function onActivity() {
      setVisible(true);
      clearTimeout(hideTimer);
      hideTimer = setTimeout(function() { setVisible(false); }, 5000);
    }

    // Window capture fires before YouTube TV's document capture handlers — intercept button touches
    // here so the controls overlay never appears, leaving Escape free to navigate back.
    window.addEventListener('touchstart', function(e) {
      var id = e.target && e.target.id;
      if (id === '__livi-back-livi__' || id === '__livi-back-yt__') {
        e.stopImmediatePropagation();
      }
      onActivity();
    }, { capture: true, passive: true });

    window.addEventListener('touchend', function(e) {
      var id = e.target && e.target.id;
      if (id === '__livi-back-livi__' || id === '__livi-back-yt__') {
        e.stopImmediatePropagation();
        e.preventDefault();
        var btn = document.getElementById(id);
        if (btn && btn._liviOnClick) btn._liviOnClick();
      }
    }, { capture: true, passive: false });

    document.addEventListener('mousedown', onActivity, { capture: true });
    onActivity();
  }

  // Touch-to-scroll: swipe steps are forwarded to the main process which injects them as
  // trusted OS-level key events via sendInputEvent. Synthetic dispatchEvent() produces
  // isTrusted=false events that Leanback rejects in boundary states (panel, row-end, search).
  if (!window.__liviScrollActive) {
    window.__liviScrollActive = true;
    var touchLastX = 0, touchLastY = 0, touchSwiping = false, swipeDir = null, hAccum = 0, vAccum = 0;
    var STEP_THRESH = ${stepThresh};

    document.addEventListener('touchstart', function(e) {
      touchLastX = e.touches[0].clientX;
      touchLastY = e.touches[0].clientY;
      touchSwiping = false;
      swipeDir = null;
      hAccum = 0;
      vAccum = 0;
    }, { passive: true });

    document.addEventListener('touchmove', function(e) {
      if (e.touches.length !== 1) return;
      var x = e.touches[0].clientX;
      var y = e.touches[0].clientY;
      var dx = touchLastX - x;
      var dy = touchLastY - y;
      if (!touchSwiping && Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
      touchSwiping = true;
      if (!swipeDir) swipeDir = Math.abs(dx) > Math.abs(dy) ? 'h' : 'v';
      if (swipeDir === 'v') {
        vAccum += dy;
        if (Math.abs(vAccum) >= STEP_THRESH) {
          window.__liviKey.send(vAccum > 0 ? 'ArrowDown' : 'ArrowUp');
          vAccum = 0;
        }
      } else {
        hAccum += dx;
        if (Math.abs(hAccum) >= STEP_THRESH) {
          window.__liviKey.send(hAccum > 0 ? 'ArrowRight' : 'ArrowLeft');
          hAccum = 0;
        }
      }
      touchLastX = x;
      touchLastY = y;
    }, { passive: true });

    document.addEventListener('touchend', function() {
      touchSwiping = false;
      swipeDir = null;
      hAccum = 0;
      vAccum = 0;
    }, { passive: true });
  }
})();
`
}

let view: WebContentsView | null = null
let isInContentView = false
let isHiddenOffScreen = false
let sessionActive = false
let parentWindow: BrowserWindow | null = null
let needsReload = false
let currentLoadFailed = false
let isShowingFallback = false
// When true, the next did-finish-load for FALLBACK_URL will immediately chain into loadURL(YOUTUBE_TV_URL)
let pendingYouTubeLoad = false
let reloadTimer: ReturnType<typeof setTimeout> | null = null
// Set when back button fires; lets the subsequent deactivate IPC skip its hide
let backActionPending = false
// Cached nav geometry for partial bounds during fallback
let cachedNavW = 0
let cachedNavOnRight = false

function createView(): WebContentsView {
  const v = new WebContentsView({
    webPreferences: {
      partition: 'persist:youtube',
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: join(__dirname, '../preload/youtube.js')
    }
  })

  v.setBackgroundColor('#121212')
  v.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const injectBackButton = () => {
    if (v.webContents.isDestroyed()) return
    v.webContents.executeJavaScript(buildOverlayButtonsJs(touchStepPx)).catch(() => {})
  }

  v.webContents.on('did-finish-load', () => {
    const url = v.webContents.getURL()
    if (url === FALLBACK_URL) {
      if (pendingYouTubeLoad && isInContentView) {
        pendingYouTubeLoad = false
        isShowingFallback = false
        v.webContents.loadURL(YOUTUBE_TV_URL).catch(() => {})
      }
      return
    }
    if (currentLoadFailed) {
      // Service worker served cached content after a network failure — keep retrying
      console.log(`[YouTube] did-finish-load after failure (url="${url}"), retry continues`)
      currentLoadFailed = false
    } else if (url.startsWith('https://www.youtube.com')) {
      console.log('[YouTube] did-finish-load: YouTube loaded successfully')
      needsReload = false
      isShowingFallback = false
      updateBounds()
      if (reloadTimer) {
        clearTimeout(reloadTimer)
        reloadTimer = null
      }
    }
    injectBackButton()
  })
  v.webContents.on('did-navigate-in-page', () => {
    injectBackButton()
  })
  v.webContents.on('did-navigate', (_e, url) => {
    if (url === FALLBACK_URL) return // Displaying the fallback html page until network comes up
    if (url && !url.startsWith('https://www.youtube.com')) {
      console.log(`[YouTube] YouTube TV navigated away: ${url}`)
      needsReload = true
      broadcastToRenderers('youtube:exited')
    }
  })
  v.webContents.on('render-process-gone', (_e, details) => {
    console.log(`[YouTube] renderer process gone: ${details.reason}`)
    needsReload = true
    broadcastToRenderers('youtube:exited')
  })
  v.webContents.on('did-fail-load', (_e, errorCode, _desc, validatedURL) => {
    if (errorCode === -3) return // ERR_ABORTED — normal cancel
    if (validatedURL === YOUTUBE_TV_URL) {
      console.log(`[YouTube] did-fail-load: errorCode=${errorCode}`)
      currentLoadFailed = true
      needsReload = true
      pendingYouTubeLoad = false
      if (!isShowingFallback) {
        isShowingFallback = true
        v.webContents.loadURL(FALLBACK_URL).catch(() => {})
      }
      // If the view is on-screen, retry automatically rather than waiting for user interaction
      if (isInContentView && !isHiddenOffScreen) scheduleReload()
    }
  })

  // Intercept back-navigation from the injected button
  v.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('livi://')) {
      event.preventDefault()
      handleBackAction()
    }
  })

  // loadURL is deliberately not called here — showYouTubeView owns all load decisions
  console.log('[YouTube] createView: view ready')
  return v
}

function handleBackAction(): void {
  if (!parentWindow || parentWindow.isDestroyed()) return
  backActionPending = true
  hideYouTubeView(true)
  broadcastToRenderers('youtube:navigated-back')
}

function updateBounds(): void {
  if (!view || !parentWindow || parentWindow.isDestroyed()) return
  const [w, h] = parentWindow.getContentSize()
  let bounds: { x: number; y: number; width: number; height: number }
  if (isHiddenOffScreen) {
    bounds = { x: -w, y: 0, width: w, height: h }
  } else if (isShowingFallback && cachedNavW > 0) {
    const cw = Math.max(w - cachedNavW, 1)
    bounds = { x: cachedNavOnRight ? 0 : cachedNavW, y: 0, width: cw, height: h }
  } else {
    bounds = { x: 0, y: 0, width: w, height: h }
  }
  view.setBounds(bounds)
}

function scheduleReload(delayMs = 3000): void {
  if (reloadTimer) clearTimeout(reloadTimer)
  reloadTimer = setTimeout(() => {
    reloadTimer = null
    if (!view || view.webContents.isDestroyed()) return
    if (!isInContentView || isHiddenOffScreen) return
    console.log('[YouTube] auto-retry: loading fallback then YouTube')
    currentLoadFailed = false
    isShowingFallback = true
    pendingYouTubeLoad = true
    view.webContents
      .loadURL(FALLBACK_URL)
      .catch((err) => console.error('[YouTube] auto-retry failed:', err))
  }, delayMs)
}

export function initYouTubeViewManager(win: BrowserWindow): void {
  parentWindow = win
  win.on('resize', updateBounds)
  win.on('resized', updateBounds)

  const ALLOWED_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Escape'])
  // sendInputEvent uses Accelerator key names, not Web API names
  const ACCEL_KEY: Record<string, string> = {
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    Escape: 'Escape'
  }
  ipcMain.on('youtube:key', (event, key: string) => {
    if (!view || view.webContents.isDestroyed()) return
    if (event.sender.id !== view.webContents.id) return
    if (!ALLOWED_KEYS.has(key)) return
    const k = ACCEL_KEY[key]
    view.webContents.sendInputEvent({ type: 'keyDown', keyCode: k })
    view.webContents.sendInputEvent({ type: 'keyUp', keyCode: k })
  })
}

/** Consumes the flag set by the back button; returns true if deactivate should be skipped. */
export function takeBackActionPending(): boolean {
  const pending = backActionPending
  backActionPending = false
  return pending
}

export async function showYouTubeView(): Promise<void> {
  if (!parentWindow || parentWindow.isDestroyed()) return

  console.log(
    `[YouTube] showYouTubeView: isInContentView=${isInContentView} isHiddenOffScreen=${isHiddenOffScreen} sessionActive=${sessionActive}`
  )

  if (!view) {
    view = createView()
  } else if (!view.webContents || view.webContents.isDestroyed()) {
    console.log('[YouTube] webContents unavailable, recreating view')
    try {
      parentWindow.contentView.removeChildView(view)
    } catch {}
    isInContentView = false
    view = createView()
  }

  if (!isInContentView) {
    parentWindow.contentView.addChildView(view)
    isInContentView = true
  }

  sessionActive = true

  if (needsReload || !view.webContents.getURL().startsWith('https://www.youtube.com')) {
    const currentUrl = view.webContents.getURL()
    console.log(`[YouTube] loading YouTube TV (needsReload=${needsReload}, url="${currentUrl}")`)

    const [navW, rhd] = await Promise.all([
      parentWindow.webContents
        .executeJavaScript("document.getElementById('nav-root')?.offsetWidth ?? 0")
        .catch(() => 0),
      parentWindow.webContents
        .executeJavaScript("document.getElementById('main')?.style.flexDirection === 'row-reverse'")
        .catch(() => false)
    ])

    if (!view || view.webContents.isDestroyed() || !isInContentView) return

    const zoomFactor = parentWindow.webContents.getZoomFactor()
    cachedNavW = Math.ceil((navW as number) * zoomFactor)
    cachedNavOnRight = rhd as boolean

    currentLoadFailed = false
    needsReload = false
    isShowingFallback = true
    pendingYouTubeLoad = true
    isHiddenOffScreen = false
    updateBounds()
    view.webContents
      .loadURL(FALLBACK_URL)
      .catch((err) => console.error('[YouTube] loadURL failed:', err))
    return
  }

  isHiddenOffScreen = false
  updateBounds()
  view.webContents
    .executeJavaScript(
      `try { const v = document.querySelector('video'); if (v) v.play().catch(()=>{}); } catch {}`
    )
    .catch(() => {})
}

export function hideYouTubeView(backgroundPlay: boolean): void {
  if (!parentWindow || parentWindow.isDestroyed() || !view) return

  console.log(
    `[YouTube] hideYouTubeView: backgroundPlay=${backgroundPlay} isInContentView=${isInContentView} isHiddenOffScreen=${isHiddenOffScreen}`
  )

  if (backgroundPlay) {
    // Move off-screen (negative X) instead of removing or collapsing.
    // Full viewport dimensions are preserved, so IntersectionObserver/ResizeObserver
    // inside the page see no change — YouTube TV keeps playing audio.
    if (isInContentView) {
      isHiddenOffScreen = true
      updateBounds()
    }
  } else {
    isHiddenOffScreen = false
    if (isInContentView) {
      try {
        parentWindow.contentView.removeChildView(view)
      } catch {}
      isInContentView = false
    }
    view.webContents
      .executeJavaScript(
        `try { const v = document.querySelector('video'); if (v) v.pause(); } catch {}`
      )
      .catch(() => {})
  }
  // sessionActive stays true as long as the view exists
}

export function destroyYouTubeView(): void {
  console.log('[YouTube] destroyYouTubeView')
  if (reloadTimer) {
    clearTimeout(reloadTimer)
    reloadTimer = null
  }
  currentLoadFailed = false
  needsReload = false
  isShowingFallback = false
  pendingYouTubeLoad = false
  if (!view) return
  if (parentWindow && !parentWindow.isDestroyed() && isInContentView) {
    try {
      parentWindow.contentView.removeChildView(view)
    } catch {}
  }
  isInContentView = false
  isHiddenOffScreen = false
  sessionActive = false
  view = null
}

export function getYouTubeViewState(): { sessionActive: boolean } {
  return { sessionActive }
}
