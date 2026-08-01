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
let isViewShown = false
let sessionActive = false
let parentWindow: BrowserWindow | null = null
let backgroundPlayEnabled = false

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

  v.webContents.loadURL(YOUTUBE_TV_URL).catch((err) => {
    console.error('[YouTube] Failed to load URL:', err)
  })

  return v
}

function handleBackAction(): void {
  if (!parentWindow || parentWindow.isDestroyed()) return
  hideYouTubeView(backgroundPlayEnabled)
  broadcastToRenderers('youtube:navigated-back')
}

function updateBounds(): void {
  if (!view || !parentWindow || parentWindow.isDestroyed()) return
  const [w, h] = parentWindow.getContentSize()
  view.setBounds({ x: 0, y: 0, width: w, height: h })
}

export function initYouTubeViewManager(win: BrowserWindow): void {
  parentWindow = win
  win.on('resize', updateBounds)
  win.on('resized', updateBounds)
}

export function setYouTubeBackgroundPlay(enabled: boolean): void {
  backgroundPlayEnabled = enabled
}

export function showYouTubeView(): void {
  if (!parentWindow || parentWindow.isDestroyed()) return

  if (!view) {
    view = createView()
  }

  updateBounds()

  if (!isViewShown) {
    parentWindow.contentView.addChildView(view)
    isViewShown = true
  }

  sessionActive = true
}

export function hideYouTubeView(backgroundPlay: boolean): void {
  if (!parentWindow || parentWindow.isDestroyed() || !view) return

  if (isViewShown) {
    try {
      parentWindow.contentView.removeChildView(view)
    } catch {}
    isViewShown = false
  }

  if (!backgroundPlay) {
    view.webContents
      .executeJavaScript(`
      try { const v = document.querySelector('video'); if (v) v.pause(); } catch {}
    `)
      .catch(() => {})
    sessionActive = false
  }
  // If backgroundPlay=true, sessionActive remains true and audio continues
}

export function destroyYouTubeView(): void {
  if (!view) return
  if (parentWindow && !parentWindow.isDestroyed() && isViewShown) {
    try {
      parentWindow.contentView.removeChildView(view)
    } catch {}
  }
  isViewShown = false
  sessionActive = false
  view = null
}

export function getYouTubeViewState(): { sessionActive: boolean } {
  return { sessionActive }
}
