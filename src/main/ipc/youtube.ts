import {
  destroyYouTubeView,
  getYouTubeViewState,
  hideYouTubeView,
  showYouTubeView,
  takeBackActionPending
} from '@main/features/youtube/YouTubeViewManager'
import type { runtimeStateProps } from '@main/types'
import { registerIpcHandle } from './register'

export function registerYoutubeIpc(runtimeState: runtimeStateProps): void {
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
