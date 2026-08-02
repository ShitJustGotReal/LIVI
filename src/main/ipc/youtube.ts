import {
  destroyYouTubeView,
  getYouTubeViewState,
  hideYouTubeView,
  setYouTubeBackgroundPlay,
  showYouTubeView,
  takeBackActionPending
} from '@main/features/youtube/YouTubeViewManager'
import { configEvents } from '@main/ipc/utils'
import type { runtimeStateProps } from '@main/types'
import { registerIpcHandle } from './register'

export function registerYoutubeIpc(runtimeState: runtimeStateProps): void {
  // Keep the manager's backgroundPlay flag in sync with config changes
  setYouTubeBackgroundPlay(runtimeState.config.youtubeBackgroundPlay ?? true)
  configEvents.on('changed', (cfg) => setYouTubeBackgroundPlay(cfg.youtubeBackgroundPlay ?? true))

  registerIpcHandle('youtube:activate', () => {
    showYouTubeView()
    return getYouTubeViewState()
  })

  registerIpcHandle('youtube:deactivate', () => {
    if (takeBackActionPending()) {
      // back button already hid the view with backgroundPlay=true; skip redundant hide
      console.log('[YouTube] deactivate IPC: skipped (back button already handled)')
      return getYouTubeViewState()
    }
    const backgroundPlay = runtimeState.config.youtubeBackgroundPlay ?? true
    console.log(`[YouTube] deactivate IPC: config.youtubeBackgroundPlay=${runtimeState.config.youtubeBackgroundPlay} → backgroundPlay=${backgroundPlay}`)
    hideYouTubeView(backgroundPlay)
    return getYouTubeViewState()
  })

  registerIpcHandle('youtube:destroy', () => {
    destroyYouTubeView()
    return getYouTubeViewState()
  })

  registerIpcHandle('youtube:get-state', () => getYouTubeViewState())
}
