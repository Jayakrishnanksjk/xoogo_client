import express from 'express'
import { Op } from 'sequelize'
import { User } from '../models/index.js'
import { authenticate, requireRole } from '../middleware/auth.js'
import { ADMIN_ROLES, AREA_LABEL, permissionsOf } from '../lib/adminRoles.js'

/**
 * Superadmin's team (website sub-users). Superadmin only — team members can never reach this.
 *   GET   /api/team            list + the ready-made roles
 *   POST  /api/team            { fullName, email, phone?, password, adminRole, confirmDeletions, mergeStops }
 *   PATCH /api/team/:id        same fields (all optional) + status 'active'|'inactive'
 * Accounts are never deleted; switch them off with status 'inactive'.
 */
const router = express.Router()
router.use(authenticate, requireRole('superadmin'))

const ATTRS = ['id', 'full_name', 'email', 'phone', 'role', 'status', 'admin_role', 'admin_perms', 'created_by', 'last_login_at', 'createdAt']
const show = (u) => ({
  id: u.id,
  fullName: u.full_name,
  email: u.email,
  phone: u.phone,
  status: u.status,
  lastLoginAt: u.last_login_at,
  createdAt: u.createdAt,
  permissions: permissionsOf(u),
})
const roleList = () =>
  Object.entries(ADMIN_ROLES).map(([key, r]) => ({
    key,
    label: r.label,
    description: r.description,
    areas: Object.entries(r.areas).map(([area, level]) => ({ area, label: AREA_LABEL[area] || area, level })),
  }))

router.get('/', async (req, res) => {
  try {
    const users = await User.findAll({ where: { role: 'admin' }, attributes: ATTRS, order: [['full_name', 'ASC']] })
    res.json({ team: users.map(show), roles: roleList() })
  } catch (err) {
    console.error('Team list error:', err)
    res.status(500).json({ message: 'Could not load the team.' })
  }
})

const cleanEmail = (v) => String(v || '').trim().toLowerCase()
const cleanPhone = (v) => String(v || '').replace(/\D/g, '').slice(-10) || null

router.post('/', async (req, res) => {
  try {
    const b = req.body || {}
    const fullName = String(b.fullName || '').trim()
    const email = cleanEmail(b.email)
    const password = String(b.password || '')
    if (fullName.length < 2) return res.status(400).json({ message: 'Enter their name.' })
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'Enter a valid email address.' })
    if (email.endsWith('@mobile.noolweb.app')) return res.status(400).json({ message: 'Use a real email address.' })
    if (password.length < 8) return res.status(400).json({ message: 'Use a password of at least 8 characters.' })
    if (!ADMIN_ROLES[b.adminRole]) return res.status(400).json({ message: 'Choose a role.' })
    if (await User.count({ where: { email } })) return res.status(409).json({ message: 'An account with this email already exists.' })

    const user = await User.create({
      full_name: fullName,
      email,
      phone: cleanPhone(b.phone),
      password,
      role: 'admin',
      status: 'active',
      group_id: null,
      app_only: false,
      admin_role: b.adminRole,
      admin_perms: { confirmDeletions: Boolean(b.confirmDeletions), mergeStops: Boolean(b.mergeStops) },
      created_by: req.user.id,
    })
    res.status(201).json({ member: show(user) })
  } catch (err) {
    console.error('Team create error:', err)
    res.status(500).json({ message: 'Could not add this person.' })
  }
})

router.patch('/:id', async (req, res) => {
  try {
    const user = await User.findOne({ where: { id: req.params.id, role: 'admin' } })
    if (!user) return res.status(404).json({ message: 'Team member not found.' })
    const b = req.body || {}
    if (b.fullName !== undefined) {
      const n = String(b.fullName || '').trim()
      if (n.length < 2) return res.status(400).json({ message: 'Enter their name.' })
      user.full_name = n
    }
    if (b.email !== undefined) {
      const email = cleanEmail(b.email)
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'Enter a valid email address.' })
      if (email !== user.email && (await User.count({ where: { email, id: { [Op.ne]: user.id } } }))) {
        return res.status(409).json({ message: 'An account with this email already exists.' })
      }
      user.email = email
    }
    if (b.phone !== undefined) user.phone = cleanPhone(b.phone)
    if (b.adminRole !== undefined) {
      if (!ADMIN_ROLES[b.adminRole]) return res.status(400).json({ message: 'Choose a role.' })
      user.admin_role = b.adminRole
    }
    if (b.confirmDeletions !== undefined || b.mergeStops !== undefined) {
      const cur = user.admin_perms || {}
      user.admin_perms = {
        confirmDeletions: b.confirmDeletions !== undefined ? Boolean(b.confirmDeletions) : Boolean(cur.confirmDeletions),
        mergeStops: b.mergeStops !== undefined ? Boolean(b.mergeStops) : Boolean(cur.mergeStops),
      }
    }
    if (b.status !== undefined) {
      if (!['active', 'inactive'].includes(b.status)) return res.status(400).json({ message: 'Unknown status.' })
      user.status = b.status
    }
    if (b.password) {
      if (String(b.password).length < 8) return res.status(400).json({ message: 'Use a password of at least 8 characters.' })
      user.password = String(b.password)
    }
    await user.save()
    res.json({ member: show(user) })
  } catch (err) {
    console.error('Team update error:', err)
    res.status(500).json({ message: 'Could not save the changes.' })
  }
})

export default router
