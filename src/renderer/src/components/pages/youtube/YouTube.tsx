import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router'
import { ROUTES } from '../../../constants'
import { useStatusStore } from '../../../store/store'

export const YouTube = () => {
  const navigate = useNavigate()
  const hasActivated = useRef(false)
  const setYoutubeSessionActive = useStatusStore((s) => s.setYoutubeSessionActive)

  useEffect(() => {
    if (hasActivated.current) return
    hasActivated.current = true

    window.projection.youtube
      .activate()
      .then(({ sessionActive }) => setYoutubeSessionActive(sessionActive))
      .catch(console.error)

    const unsubscribeBack = window.projection.youtube.onNavigatedBack(() => {
      navigate(ROUTES.HOME, { replace: true })
    })

    return () => {
      hasActivated.current = false
      unsubscribeBack()
      window.projection.youtube
        .deactivate()
        .then(({ sessionActive }) => setYoutubeSessionActive(sessionActive))
        .catch(console.error)
    }
  }, [navigate, setYoutubeSessionActive])

  // The YouTube content is rendered in a WebContentsView overlaid by the main process.
  return null
}
