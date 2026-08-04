import { broadcastToRenderers } from '@main/window/broadcast'
import { BrowserWindow, WebContentsView } from 'electron'

const YOUTUBE_TV_URL = 'https://www.youtube.com/tv'

// Floating "back to LIVI" button injected into the YouTube page
const BACK_BUTTON_JS = `
(function() {
  if (document.getElementById('__livi-back-btn__')) return;
  const btn = document.createElement('button');
  btn.id = '__livi-back-btn__';
  btn.textContent = '\u2190 Back to LIVI';
  Object.assign(btn.style, {
    position: 'fixed',
    top: '12px',
    left: '12px',
    zIndex: '999999',
    padding: '8px 18px',
    background: 'rgba(0,0,0,0.78)',
    color: '#fff',
    border: '1.5px solid rgba(255,255,255,0.35)',
    borderRadius: '8px',
    fontSize: '15px',
    fontWeight: '600',
    cursor: 'pointer',
    fontFamily: 'sans-serif',
    userSelect: 'none',
    boxShadow: '0 2px 8px rgba(0,0,0,0.4)',
  });
  btn.addEventListener('click', () => {
    location.href = 'livi://back';
  });
  document.body.appendChild(btn);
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
    v.webContents.executeJavaScript(BACK_BUTTON_JS).catch(() => {})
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
