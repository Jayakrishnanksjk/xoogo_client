import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import api from '@/api/client'

const AuthContext = createContext(null)

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)

  // On mount, try to restore session from token
  useEffect(() => {
    const token = localStorage.getItem('xoogo_token')
    if (!token) {
      setLoading(false)
      return
    }
    api.defaults.headers.common['Authorization'] = `Bearer ${token}`
    api.get('/auth/me')
      .then(res => setUser(res.data.user))
      .catch(() => {
        localStorage.removeItem('xoogo_token')
        delete api.defaults.headers.common['Authorization']
      })
      .finally(() => setLoading(false))
  }, [])

  const login = useCallback(async (email, password) => {
    const res = await api.post('/auth/login', { email, password })
    const { token, user } = res.data
    localStorage.setItem('xoogo_token', token)
    api.defaults.headers.common['Authorization'] = `Bearer ${token}`
    setUser(user)
    return user
  }, [])

  const logout = useCallback(() => {
    localStorage.removeItem('xoogo_token')
    delete api.defaults.headers.common['Authorization']
    setUser(null)
  }, [])

  // The main superadmin, and superadmin's team (role 'admin', limited by a ready-made role).
  const isMainSuperadmin = user?.role === 'superadmin'
  const isTeam = user?.role === 'admin'
  const isSuperadmin = isMainSuperadmin || isTeam // shows the admin website; the server enforces the role
  const isPartner = user?.role === 'partner'
  // can('routes') / can('routes', 'edit') — the main superadmin can do everything
  const can = useCallback(
    (area, level = 'view') => {
      if (isMainSuperadmin) return true
      if (!isTeam) return false
      const p = user?.permissions || {}
      if (area === 'confirmDeletions') return Boolean(p.confirmDeletions)
      if (area === 'mergeStops') return Boolean(p.mergeStops)
      const have = p.areas?.[area]
      return level === 'edit' ? have === 'edit' : Boolean(have)
    },
    [isMainSuperadmin, isTeam, user]
  )

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, isSuperadmin, isMainSuperadmin, isTeam, can, isPartner }}>
      {children}
    </AuthContext.Provider>
  )
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used within AuthProvider')
  return ctx
}
