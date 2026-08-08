import WifiIcon from '@mui/icons-material/Wifi'
import WifiOffIcon from '@mui/icons-material/WifiOff'
import Box from '@mui/material/Box'
import { useTheme } from '@mui/material/styles'
import Typography from '@mui/material/Typography'
import { useLiviStore, useStatusStore } from '@store/store'
import { FC, PropsWithChildren, useCallback } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { ROUTES, UI } from '../../constants'
import { useAutoHideNav } from '../../hooks/useAutoHideNav'
import { useBlinkingTime } from '../../hooks/useBlinkingTime'
import { useNetworkStatus } from '../../hooks/useNetworkStatus'
import { getWindowRole } from '../../utils/windowRole'
import { Nav } from '../navigation'
import { useTabsConfig } from '../navigation/useTabsConfig'
import { AppLayoutProps } from './types'

export const AppLayout: FC<PropsWithChildren<AppLayoutProps>> = ({
  children,
  navRef,
  mainRef,
  receivingVideo
}) => {
  const { pathname } = useLocation()
  const navigate = useNavigate()
  const settings = useLiviStore((s) => s.settings)
  const isStreaming = useStatusStore((s) => s.isStreaming)
  const time = useBlinkingTime()
  const network = useNetworkStatus()
  const theme = useTheme()

  // Time + Wi-Fi widget only on the Main window
  const isVisibleTimeAndWifi =
    getWindowRole() === 'main' && window.innerHeight > UI.MIN_HEIGHT_SHOW_TIME_WIFI
  const isXSIcons = typeof window !== 'undefined' && window.innerHeight <= UI.XS_ICON_MAX_HEIGHT
  const clockFontSize = isXSIcons ? '1rem' : '1.5rem'

  const inAutoHideNavPage = pathname === ROUTES.CLUSTER || pathname === ROUTES.TELEMETRY

  const { hidden: clusterNavHidden } = useAutoHideNav(inAutoHideNavPage, navRef.current)

  const tabs = useTabsConfig(receivingVideo)
  const singleTab = tabs.length <= 1

  const hideNavHome = isStreaming && pathname === ROUTES.HOME
  const hideNav = hideNavHome || (inAutoHideNavPage && clusterNavHidden)

  // Steering wheel position
  const isRhd = Number(settings?.hand ?? 0) === 1
  const layoutDirection: 'row' | 'row-reverse' = isRhd ? 'row-reverse' : 'row'

  const onUserActivity = useCallback(() => {
    window.app?.notifyUserActivity?.()
  }, [])

  // CSS px needed to render 63 physical px at the current zoom/DPR (devicePixelRatio = display DPR × zoom)
  const ytBtnSize = Math.round(63 / window.devicePixelRatio)
  const ytIconW = Math.round((ytBtnSize * 36) / 63)
  const ytIconH = Math.round((ytBtnSize * 26) / 63)

  return (
    <div
      id="main"
      className="App"
      onPointerDownCapture={onUserActivity}
      style={{
        height: '100dvh',
        touchAction: 'none',
        display: 'flex',
        flexDirection: layoutDirection
      }}
    >
      {/* NAV COLUMN */}
      {!singleTab && (
        <div
          ref={navRef}
          id="nav-root"
          style={{
            height: '100%',
            width: isXSIcons ? 56 : undefined,
            display: 'flex',
            flexDirection: 'column',
            borderRight: isRhd ? undefined : '1px solid #444',
            borderLeft: isRhd ? '1px solid #444' : undefined,
            flex: '0 0 auto',
            position: 'relative',
            zIndex: 10,
            opacity: hideNav ? 0 : 1,
            transform: hideNav
              ? isRhd
                ? 'translateX(10px)'
                : 'translateX(-10px)'
              : 'translateX(0)',
            transition: 'opacity 220ms ease, transform 220ms ease',
            pointerEvents: hideNav ? 'none' : 'auto'
          }}
        >
          {isVisibleTimeAndWifi && (
            <div
              style={{
                paddingTop: '1rem',
                background: theme.palette.background.paper
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', flexDirection: 'column' }}>
                <Typography style={{ fontSize: clockFontSize }}>{time}</Typography>

                <div>
                  {network.type === 'wifi' ? (
                    <WifiIcon fontSize="small" style={{ fontSize: '1rem' }} />
                  ) : !network.online ? (
                    <WifiOffIcon fontSize="small" style={{ fontSize: '1rem', opacity: 0.7 }} />
                  ) : null}
                </div>
              </Box>
            </div>
          )}

          {/* Nav should fill remaining height */}
          <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
            <Nav receivingVideo={receivingVideo} settings={settings} />
          </div>
        </div>
      )}

      {/* CONTENT COLUMN */}
      <div
        ref={mainRef}
        id="content-root"
        data-nav-hidden={hideNav || singleTab ? '1' : '0'}
        data-nav-present={singleTab ? '0' : '1'}
        style={{
          flex: 1,
          minWidth: 0,
          height: '100%',
          position: 'relative',
          overflow: 'hidden'
        }}
      >
        {children}
      </div>

      {/* YouTube button — only shown when AA/CarPlay is streaming; vw/vh so zoom-factor-independent */}
      {pathname === ROUTES.HOME && isStreaming && (
        <button
          onClick={() => navigate(ROUTES.YOUTUBE)}
          style={{
            position: 'fixed',
            right: '1.016vw',
            top: '24.3vh',
            width: ytBtnSize,
            height: ytBtnSize,
            borderRadius: '50%',
            background: 'rgba(28,28,28,0.85)',
            border: '1.5px solid rgba(255,255,255,0.2)',
            boxShadow: '0 2px 10px rgba(0,0,0,0.5)',
            cursor: 'pointer',
            zIndex: 1200,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 0
          }}
        >
          <svg viewBox="0 0 28 20" width={ytIconW} height={ytIconH} aria-hidden="true">
            <rect x="0" y="0" width="28" height="20" rx="5" fill="#FF0000" />
            <polygon points="11,5 11,15 20,10" fill="white" />
          </svg>
        </button>
      )}
    </div>
  )
}
