import { Navigate, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '@/context/AuthContext'

// Spinner shown while session is being validated
function LoadingScreen() {
  return (
    <div className="min-h-screen bg-sidebar-bg flex items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <div className="w-8 h-8 border-2 border-brand border-t-transparent rounded-full animate-spin" />
        <p className="text-slate-400 text-sm">Loading...</p>
      </div>
    </div>
  )
}

// Requires any authenticated user
export function RequireAuth() {
  const { user, loading } = useAuth()
  if (loading) return <LoadingScreen />
  if (!user) return <Navigate to="/login" replace />
  return <Outlet />
}

// Website page → area of a team member's role
export function areaForPath(path) {
  if (path.startsWith('/routes')) return 'routes'
  if (path.startsWith('/users')) return 'users'
  if (path.startsWith('/deletion-requests')) return 'deletions'
  if (path.startsWith('/approvals')) return 'settings' // main superadmin only
  if (path.startsWith('/settings/master-data')) return 'masterData'
  if (path.startsWith('/media') || path.startsWith('/playlists')) return 'media'
  if (path.startsWith('/settings')) return 'settings' // branding, integrations, team: main superadmin only
  return 'fleet' // dashboard, fleet, buses
}

// Superadmin pages. Team members get in only where their role allows.
export function RequireSuperadmin() {
  const { user, loading, isSuperadmin, isMainSuperadmin, can } = useAuth()
  const location = useLocation()
  if (loading) return <LoadingScreen />
  if (!user) return <Navigate to="/login" replace />
  if (!isSuperadmin) return <Navigate to="/dashboard" replace />
  if (!isMainSuperadmin) {
    const area = areaForPath(location.pathname)
    if (area === 'settings' || !can(area)) return <Navigate to="/dashboard" replace />
  }
  return <Outlet />
}

// Only the main superadmin (branding, integrations, team)
export function RequireMainSuperadmin() {
  const { user, loading, isMainSuperadmin } = useAuth()
  if (loading) return <LoadingScreen />
  if (!user) return <Navigate to="/login" replace />
  if (!isMainSuperadmin) return <Navigate to="/dashboard" replace />
  return <Outlet />
}

// Redirect to dashboard if already logged in
export function RedirectIfAuth() {
  const { user, loading } = useAuth()
  if (loading) return <LoadingScreen />
  if (user) return <Navigate to="/dashboard" replace />
  return <Outlet />
}
