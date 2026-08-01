import {
  destroyYouTubeView,
  getYouTubeViewState,
  hideYouTubeView,
  setYouTubeBackgroundPlay,
  showYouTubeView
} from '@main/features/youtube/YouTubeViewManager'
import { configEvents } from '@main/ipc/utils'
import type { runtimeStateProps } from '@main/types'
import { registerIpcHandle } from './register'

export function registerYoutubeIpc(runtimeState: runtimeStateProps): void {
  // Keep the manager's backgroundPlay flag in sync with config changes
  setYouTubeBackgroundPlay(runtimeState.config.youtubeBackgroundPlay ?? false)
  configEvents.on('changed', (cfg) => setYouTubeBackgroundPlay(cfg.youtubeBackgroundPlay ?? false))

  registerIpcHandle('youtube:activate', () => {
    showYouTubeView()
    return getYouTubeViewState()
  })

  registerIpcHandle('youtube:deactivate', () => {
    const backgroundPlay = runtimeState.config.youtubeBackgroundPlay ?? false
    hideYouTubeView(backgroundPlay)
    return getYouTubeViewState()
  })

  registerIpcHandle('youtube:destroy', () => {
    destroyYouTubeView()
    return getYouTubeViewState()
  })

  registerIpcHandle('youtube:get-state', () => getYouTubeViewState())
}
