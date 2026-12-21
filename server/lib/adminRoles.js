/**
 * Superadmin's team ("sub-users"): website accounts with role 'admin' and a ready-made role.
 * Every website request from them passes canAccess() in the authenticate middleware.
 *
 * Levels: 'view' (GET) and 'edit' (anything that changes data).
 * Risky actions need their own tick-box: confirmDeletions, mergeStops.
 * Settings, API keys and the Team page itself stay superadmin-only.
 */
import { User } from '../models/index.js'

export const ADMIN_ROLES = {
  support: {
    label: 'Support',
    description: 'Can look at everything, change nothing',
    areas: { fleet: 'view', users: 'view', routes: 'view', masterData: 'view', deletions: 'view' },
  },
  data_entry: {
    label: 'Data entry',
    description: 'Adds and fixes routes, stops and master data',
    areas: { fleet: 'view', routes: 'edit', masterData: 'edit' },
  },
  manager: {
    label: 'Manager',
    description: 'Runs fleets, owners, routes and master data',
    areas: { fleet: 'edit', users: 'edit', routes: 'edit', masterData: 'edit', deletions: 'view', media: 'edit' },
  },
}

export const AREA_LABEL = {
  fleet: 'Dashboard & Fleet',
  users: 'Users & owners',
  routes: 'Routes & Stops',
  masterData: 'Master Data',
  deletions: 'Deletion requests',
  media: 'Media & Playlists',
}

// API address → website area (first match wins)
const RULES = [
  ['/api/auth', 'open'],
  ['/api/notifications', 'open'],
  ['/api/team', 'team'],
  ['/api/settings', 'settings'],
  ['/api/api-keys', 'settings'],
  ['/api/users', 'users'],
  ['/api/owners', 'users'],
  ['/api/routes', 'routes'],
  ['/api/stops', 'routes'],
  ['/api/master-data', 'masterData'],
  ['/api/stop-corrections', 'masterData'],
  ['/api/deletion-requests', 'deletions'],
  ['/api/fleet-approvals', 'approvals'],
  ['/api/groups', 'fleet'],
  ['/api/buses', 'fleet'],
  ['/api/schedules', 'fleet'],
  ['/api/trips', 'fleet'],
  ['/api/tickets', 'fleet'],
  ['/api/expenses', 'fleet'],
  ['/api/shifts', 'fleet'],
  ['/api/reports', 'fleet'],
]

export function permissionsOf(user) {
  const role = ADMIN_ROLES[user?.admin_role] || null
  const extra = user?.admin_perms || {}
  return {
    role: user?.admin_role || null,
    label: role?.label || 'No role',
    areas: role ? { ...role.areas } : {},
    confirmDeletions: Boolean(extra.confirmDeletions),
    mergeStops: Boolean(extra.mergeStops),
  }
}

const deny = (message) => ({ ok: false, message })

/** May this team member make this request? → { ok } or { ok: false, message } */
export async function canAccess(user, req) {
  const url = String(req.originalUrl || '').split('?')[0]
  const method = String(req.method || 'GET').toUpperCase()
  const write = !['GET', 'HEAD', 'OPTIONS'].includes(method)
  const rule = RULES.find(([prefix]) => url === prefix || url.startsWith(`${prefix}/`))
  if (!rule) return deny('Your role can’t use this part of Nool.')
  const area = rule[1]
  if (area === 'open') return { ok: true }
  if (area === 'team' || area === 'settings' || area === 'approvals') return deny('Only the superadmin can do this.')
  if (/^\/api\/owners\/[^/]+\/bank/.test(url)) return deny('Only the superadmin can see or change bank details.')

  const p = permissionsOf(user)
  const level = p.areas[area]
  const name = AREA_LABEL[area] || area
  if (!level) return deny(`Your role (${p.label}) has no access to ${name}.`)

  // confirming / restoring a deletion is its own tick-box (seeing the list is enough besides that)
  if (area === 'deletions' && write) {
    if (!p.confirmDeletions) return deny('You are not allowed to confirm or restore deletions.')
    return { ok: true }
  }
  if (write && level !== 'edit') return deny(`Your role (${p.label}) can only view ${name}.`)
  if (write && (/^\/api\/stop-corrections\/(merge|merges\/[^/]+\/undo)$/.test(url) || url === '/api/master-data/stops/combine')) {
    if (!p.mergeStops) return deny('You are not allowed to merge stops.')
  }

  // never let a team member create or change superadmin / team accounts
  if (area === 'users' && write && url.startsWith('/api/users')) {
    const wanted = String(req.body?.role || '')
    if (['superadmin', 'admin'].includes(wanted)) return deny('Only the superadmin can create superadmin or team accounts.')
    const id = url.match(/^\/api\/users\/([^/]+)/)?.[1]
    if (id) {
      const target = await User.findByPk(id, { attributes: ['id', 'role'] })
      if (target && ['superadmin', 'admin'].includes(target.role)) return deny('Only the superadmin can change this account.')
    }
  }
  return { ok: true }
}
