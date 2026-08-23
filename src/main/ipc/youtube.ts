import {
  destroyYouTubeView,
  getYouTubeViewState,
  hideYouTubeView,
  setYouTubeTouchStepPx,
  showYouTubeView,
  takeBackActionPending
} from '@main/features/youtube/YouTubeViewManager'
import type { runtimeStateProps } from '@main/types'
import { registerIpcHandle } from './register'
import { configEvents } from './utils'

export function registerYoutubeIpc(runtimeState: runtimeStateProps): void {
  setYouTubeTouchStepPx(runtimeState.config.youtubeTouchStepPx ?? 60)
  configEvents.on('changed', (cfg) => setYouTubeTouchStepPx(cfg.youtubeTouchStepPx ?? 60))
  registerIpcHandle('youtube:activate', async () => {
    await showYouTubeView()
    return getYouTubeViewState()
  })

  registerIpcHandle('youtube:deactivate', () => {
    if (takeBackActionPending()) {
      // back button already hid the view with backgroundPlay=true; skip redundant hide
      console.log('[YouTube] deactivate IPC: skipped (back button already handled)')
      return getYouTubeViewState()
    }
    const backgroundPlay = runtimeState.config.youtubeBackgroundPlay ?? true
    console.log(
      `[YouTube] deactivate IPC: config.youtubeBackgroundPlay=${runtimeState.config.youtubeBackgroundPlay} → backgroundPlay=${backgroundPlay}`
    )
    hideYouTubeView(backgroundPlay)
    return getYouTubeViewState()
  })

  registerIpcHandle('youtube:destroy', () => {
    destroyYouTubeView()
    return getYouTubeViewState()
  })

  registerIpcHandle('youtube:get-state', () => getYouTubeViewState())
}
