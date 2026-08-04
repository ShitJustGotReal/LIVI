import CircularProgress from '@mui/material/CircularProgress'
import Typography from '@mui/material/Typography'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { ROUTES } from '../../../constants'
import { useStatusStore } from '../../../store/store'

export const YouTube = () => {
  const navigate = useNavigate()
  const hasActivated = useRef(false)
  const setYoutubeSessionActive = useStatusStore((s) => s.setYoutubeSessionActive)
  // Only ever goes false→true; we don't deactivate when network drops mid-session
  const [online, setOnline] = useState(() => navigator.onLine)

  useEffect(() => {
    if (online) return
    const handleOnline = () => setOnline(true)
    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [online])

  useEffect(() => {
    if (!online) return
    if (hasActivated.current) return
    hasActivated.current = true

    window.projection.youtube
      .activate()
      .then(({ sessionActive }) => setYoutubeSessionActive(sessionActive))
      .catch(console.error)

    const unsubscribeBack = window.projection.youtube.onNavigatedBack(() => {
      navigate(ROUTES.HOME, { replace: true })
    })

    const unsubscribeExited = window.projection.youtube.onExited(() => {
      navigate(ROUTES.HOME, { replace: true })
    })

    return () => {
      hasActivated.current = false
      unsubscribeBack()
      unsubscribeExited()
      window.projection.youtube
        .deactivate()
        .then(({ sessionActive }) => setYoutubeSessionActive(sessionActive))
        .catch(console.error)
    }
  }, [online, navigate, setYoutubeSessionActive])

  if (!online) {
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          gap: 16
        }}
      >
        <CircularProgress />
        <Typography variant="body2" color="text.secondary">
          Waiting for network…
        </Typography>
      </div>
    )
  }

  // The YouTube content is rendered in a WebContentsView overlaid by the main process.
  return null
}
