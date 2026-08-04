import { broadcastToRenderers } from '@main/window/broadcast'
import { BrowserWindow, WebContentsView } from 'electron'

const YOUTUBE_TV_URL = 'https://www.youtube.com/tv'

// Overlay buttons injected into the YouTube page — positioned to match AA right-side taskbar.
// Uses createElementNS (no innerHTML) to avoid YouTube TV's Trusted Types CSP enforcement.
const OVERLAY_BUTTONS_JS = `
(function() {
  function makeSvgIcon(pathD) {
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '30');
    svg.setAttribute('height', '30');
    var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', pathD);
    path.setAttribute('fill', 'white');
    svg.appendChild(path);
    return svg;
  }

  function makeBtn(id, pathD, top, onClick) {
    if (document.getElementById(id)) return;
    var btn = document.createElement('button');
    btn.id = id;
    btn.appendChild(makeSvgIcon(pathD));
    Object.assign(btn.style, {
      position: 'fixed',
      left: '1204px',
      top: top + 'px',
      width: '62px',
      height: '62px',
      borderRadius: '50%',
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
    });
    btn.addEventListener('click', onClick);
    document.body.appendChild(btn);
  }

  // Back to LIVI — home icon (center at 1235,283)
  makeBtn('__livi-back-livi__', 'M10 20v-6h4v6h5v-8h3L12 3 2 12h3v8z', 252,
    function() { location.href = 'livi://back'; }
  );

  // YouTube back — left-arrow icon (center at 1235,437)
  makeBtn('__livi-back-yt__', 'M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20v-2z', 406,
    function() { history.back(); }
  );
})();
`

let view: WebContentsView | null = null
let isInContentView = false
let isHiddenOffScreen = false
let sessionActive = false
let parentWindow: BrowserWindow | null = null
let needsReload = false
let currentLoadFailed = false
let reloadTimer: ReturnType<typeof setTimeout> | null = null
// Set when back button fires; lets the subsequent deactivate IPC skip its hide
let backActionPending = false

function createView(): WebContentsView {
  const v = new WebContentsView({
    webPreferences: {
      partition: 'persist:youtube',
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })

  v.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))

  const injectBackButton = () => {
    if (v.webContents.isDestroyed()) return
    v.webContents.executeJavaScript(OVERLAY_BUTTONS_JS).catch(() => {})
  }

  v.webContents.on('did-finish-load', () => {
    const url = v.webContents.getURL()
    if (currentLoadFailed) {
      // Service worker served cached content after a network failure — keep retrying
      console.log(`[YouTube] did-finish-load after failure (url="${url}"), retry continues`)
      currentLoadFailed = false
    } else if (url.startsWith('https://www.youtube.com')) {
      console.log('[YouTube] did-finish-load: YouTube loaded successfully')
      needsReload = false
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
  // Off-screen: keep full viewport size so IntersectionObserver/ResizeObserver see no change
  const bounds = isHiddenOffScreen
    ? { x: -w, y: 0, width: w, height: h }
    : { x: 0, y: 0, width: w, height: h }
  view.setBounds(bounds)
}

function scheduleReload(delayMs = 3000): void {
  if (reloadTimer) clearTimeout(reloadTimer)
  reloadTimer = setTimeout(() => {
    reloadTimer = null
    if (!view || view.webContents.isDestroyed()) return
    if (!isInContentView || isHiddenOffScreen) return
    console.log('[YouTube] auto-retry loadURL after network failure')
    currentLoadFailed = false
    view.webContents
      .loadURL(YOUTUBE_TV_URL)
      .catch((err) => console.error('[YouTube] auto-retry failed:', err))
  }, delayMs)
}

export function initYouTubeViewManager(win: BrowserWindow): void {
  parentWindow = win
  win.on('resize', updateBounds)
  win.on('resized', updateBounds)
}

/** Consumes the flag set by the back button; returns true if deactivate should be skipped. */
export function takeBackActionPending(): boolean {
  const pending = backActionPending
  backActionPending = false
  return pending
}

export function showYouTubeView(): void {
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

  isHiddenOffScreen = false
  updateBounds()
  sessionActive = true

  if (needsReload || !view.webContents.getURL().startsWith('https://www.youtube.com')) {
    const currentUrl = view.webContents.getURL()
    console.log(`[YouTube] loading YouTube TV (needsReload=${needsReload}, url="${currentUrl}")`)
    currentLoadFailed = false
    needsReload = false
    view.webContents
      .loadURL(YOUTUBE_TV_URL)
      .catch((err) => console.error('[YouTube] loadURL failed:', err))
    return
  }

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
