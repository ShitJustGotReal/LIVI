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
let backgroundPlayEnabled = false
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

  v.webContents.on('did-finish-load', injectBackButton)
  v.webContents.on('did-navigate-in-page', injectBackButton)

  // Intercept back-navigation from the injected button
  v.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith('livi://')) {
      event.preventDefault()
      handleBackAction()
    }
  })

  console.log('[YouTube] createView: loading', YOUTUBE_TV_URL)
  v.webContents.loadURL(YOUTUBE_TV_URL).catch((err) => {
    console.error('[YouTube] Failed to load URL:', err)
  })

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

export function initYouTubeViewManager(win: BrowserWindow): void {
  parentWindow = win
  win.on('resize', updateBounds)
  win.on('resized', updateBounds)
}

export function setYouTubeBackgroundPlay(enabled: boolean): void {
  backgroundPlayEnabled = enabled
}

/** Consumes the flag set by the back button; returns true if deactivate should be skipped. */
export function takeBackActionPending(): boolean {
  const pending = backActionPending
  backActionPending = false
  return pending
}

export function showYouTubeView(): void {
  if (!parentWindow || parentWindow.isDestroyed()) return

  console.log(`[YouTube] showYouTubeView: isInContentView=${isInContentView} isHiddenOffScreen=${isHiddenOffScreen} sessionActive=${sessionActive}`)

  if (!view) {
    view = createView()
  }

  if (!isInContentView) {
    parentWindow.contentView.addChildView(view)
    isInContentView = true
  }

  isHiddenOffScreen = false
  updateBounds()
  sessionActive = true

  view.webContents
    .executeJavaScript(`try { const v = document.querySelector('video'); if (v) v.play().catch(()=>{}); } catch {}`)
    .catch(() => {})
}

export function hideYouTubeView(backgroundPlay: boolean): void {
  if (!parentWindow || parentWindow.isDestroyed() || !view) return

  console.log(`[YouTube] hideYouTubeView: backgroundPlay=${backgroundPlay} isInContentView=${isInContentView} isHiddenOffScreen=${isHiddenOffScreen}`)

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
      .executeJavaScript(`try { const v = document.querySelector('video'); if (v) v.pause(); } catch {}`)
      .catch(() => {})
  }
  // sessionActive stays true as long as the view exists
}

export function destroyYouTubeView(): void {
  console.log('[YouTube] destroyYouTubeView')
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
