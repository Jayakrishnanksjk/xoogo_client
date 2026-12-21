import express from 'express'
import crypto from 'crypto'
import jwt from 'jsonwebtoken'
import { Op } from 'sequelize'
import { sequelize, User, Group, Bus, BusStaff } from '../models/index.js'
import { markPending } from '../lib/fleetApproval.js'
import { inPublic, inStaging, inSchema, isStaging, stagingReady } from '../lib/dbContext.js'
import { authenticate } from '../middleware/auth.js'

/**
 * Mobile app login — phone + OTP.
 *
 *   POST /api/mobile/auth/request-otp { phone }            → sends OTP (no-op until SMS is configured)
 *   POST /api/mobile/auth/verify      { phone, otp }        → one of:
 *        { status: 'ok',     token, user }                         single account
 *        { status: 'select', selectionToken, accounts: [...] }     phone has several accounts
 *        { status: 'new',    registrationToken }                   phone not registered → owner sign-up
 *   POST /api/mobile/auth/select      { selectionToken, userId }       → { token, user }
 *   POST /api/mobile/auth/register    { registrationToken, fullName, fleetName } → { token, user }
 *
 * Existing /api/auth/login (website) is untouched.
 */
const router = express.Router()

// ── OTP ─────────────────────────────────────────────────────
// TEMPORARY: until an SMS provider is configured every number uses a fixed code.
// To switch to real SMS later, implement sendOtp/checkOtp against the provider.
const DEV_OTP = process.env.MOBILE_DEV_OTP || '1234'

async function sendOtp(phone) { // eslint-disable-line no-unused-vars
  // TODO(SMS): generate a random code, store it with an expiry, send via provider.
  return true
}

async function checkOtp(phone, otp) { // eslint-disable-line no-unused-vars
  // TODO(SMS): compare with the stored code for this phone and expire it after use.
  return String(otp || '').trim() === DEV_OTP
}

// ── simple in-memory rate limit (per phone + IP) ────────────
const attempts = new Map()
const WINDOW_MS = 15 * 60 * 1000
const MAX_ATTEMPTS = 10
function rateLimited(key) {
  const now = Date.now()
  const rec = attempts.get(key)
  if (!rec || now - rec.start > WINDOW_MS) {
    attempts.set(key, { start: now, count: 1 })
    return false
  }
  rec.count += 1
  return rec.count > MAX_ATTEMPTS
}

// ── helpers ─────────────────────────────────────────────────
const normalizePhone = (p) => String(p || '').replace(/\D/g, '').slice(-10)

const phoneVariants = (p10) => [p10, `+91${p10}`, `91${p10}`, `0${p10}`, `+91 ${p10}`]

const ROLE_LABELS = {
  partner: 'Owner',
  manager: 'Manager',
  conductor: 'Conductor',
  driver: 'Driver',
  operator: 'Operator',
  admin: 'Admin',
  superadmin: 'Super Admin',
}

function secret() {
  if (!process.env.JWT_SECRET) throw new Error('JWT_SECRET missing')
  return process.env.JWT_SECRET
}

// App sessions last 90 days and are renewed every time the app opens (POST /refresh),
// so people stay logged in until they log out. Inactive accounts are refused on refresh.
// stg: this account is in the temporary tables (owner not approved yet) – see lib/dbContext.js
const signSession = (user) => {
  const stg = user._stg !== undefined ? user._stg : isStaging()
  return jwt.sign({ id: user.id, role: user.role, ...(stg ? { stg: 1 } : {}) }, secret(), {
    expiresIn: process.env.MOBILE_SESSION_EXPIRES_IN || '90d',
  })
}

const signStep = (phone, purpose) => jwt.sign({ phone, purpose }, secret(), { expiresIn: '15m' })

function readStep(token, purpose) {
  try {
    const d = jwt.verify(token, secret())
    return d.purpose === purpose ? d : null
  } catch {
    return null
  }
}

// Accounts in the main tables plus accounts of owners still waiting for approval (temporary tables)
async function accountsForPhone(p10) {
  const find = () =>
    User.findAll({
      where: { phone: { [Op.in]: phoneVariants(p10) }, status: 'active' },
      include: [{ model: Group, as: 'group', attributes: ['id', 'name', 'status'] }],
      order: [['created_at', 'ASC']],
    })
  const main = await inPublic(find)
  main.forEach((u) => {
    u._stg = false
  })
  if (!(await stagingReady(sequelize))) return main
  const temp = await inStaging(find)
  temp.forEach((u) => {
    u._stg = true
  })
  return [...main, ...temp]
}

// Is this number used by any account (any status), main or temporary?
async function phoneTaken(p10) {
  const count = () => User.count({ where: { phone: { [Op.in]: phoneVariants(p10) } } })
  if ((await inPublic(count)) > 0) return true
  return (await stagingReady(sequelize)) ? (await inStaging(count)) > 0 : false
}

const isPlaceholderEmail = (e) => !e || /@mobile\.noolweb\.app$/i.test(String(e))

function publicUser(user) {
  const u = user.toJSON()
  return {
    id: u.id,
    full_name: u.full_name,
    name: u.full_name,
    email: u.email,
    // Accounts made in the app get a placeholder login email; only a real one is shown
    contactEmail: isPlaceholderEmail(u.email) ? null : u.email,
    phone: u.phone,
    role: u.role,
    roleLabel: ROLE_LABELS[u.role] || u.role,
    status: u.status,
    group_id: u.group_id,
    group: u.group ? { id: u.group.id, name: u.group.name } : null,
  }
}

async function completeLogin(user, res) {
  user.last_login_at = new Date()
  await inSchema(user._stg !== undefined ? user._stg : isStaging(), () => user.save({ fields: ['last_login_at'] }))
  res.json({ status: 'ok', token: signSession(user), user: { ...publicUser(user), pendingApproval: Boolean(user._stg ?? isStaging()) } })
}

const fail = (res, code, message) => res.status(code).json({ message })

// ── routes ──────────────────────────────────────────────────
router.post('/request-otp', async (req, res) => {
  const p10 = normalizePhone(req.body?.phone)
  if (p10.length !== 10) return fail(res, 400, 'Enter a valid 10-digit mobile number.')
  if (rateLimited(`otp:${req.ip}:${p10}`)) return fail(res, 429, 'Too many attempts. Try again in a few minutes.')
  await sendOtp(p10)
  res.json({ sent: true })
})

router.post('/verify', async (req, res) => {
  try {
    const p10 = normalizePhone(req.body?.phone)
    if (p10.length !== 10) return fail(res, 400, 'Enter a valid 10-digit mobile number.')
    if (rateLimited(`verify:${req.ip}:${p10}`)) return fail(res, 429, 'Too many attempts. Try again in a few minutes.')
    if (!(await checkOtp(p10, req.body?.otp))) return fail(res, 401, 'Incorrect OTP.')

    const accounts = await accountsForPhone(p10)

    if (accounts.length === 0) {
      return res.json({ status: 'new', registrationToken: signStep(p10, 'register') })
    }
    if (accounts.length === 1) {
      return completeLogin(accounts[0], res)
    }
    return res.json({
      status: 'select',
      selectionToken: signStep(p10, 'select'),
      accounts: accounts.map((a) => ({
        id: a.id,
        fullName: a.full_name,
        role: a.role,
        roleLabel: ROLE_LABELS[a.role] || a.role,
        groupName: a.group?.name || null,
      })),
    })
  } catch (err) {
    console.error('Mobile verify error:', err)
    fail(res, 500, 'Could not verify. Please try again.')
  }
})

router.post('/select', async (req, res) => {
  try {
    const step = readStep(req.body?.selectionToken, 'select')
    if (!step) return fail(res, 401, 'Session expired. Please verify your number again.')
    const accounts = await accountsForPhone(step.phone)
    const user = accounts.find((a) => a.id === req.body?.userId)
    if (!user) return fail(res, 404, 'That account is not available for this number.')
    return completeLogin(user, res)
  } catch (err) {
    console.error('Mobile select error:', err)
    fail(res, 500, 'Could not sign in. Please try again.')
  }
})

router.post('/register', async (req, res) => {
  const step = readStep(req.body?.registrationToken, 'register')
  if (!step) return fail(res, 401, 'Session expired. Please verify your number again.')

  const fullName = String(req.body?.fullName || '').trim()
  const fleetName = String(req.body?.fleetName || '').trim() || `${fullName} Fleet`
  if (fullName.length < 2) return fail(res, 400, 'Please enter your name.')

  // Re-check: the number may have been registered meanwhile
  if (await phoneTaken(step.phone)) return fail(res, 409, 'This number is already registered. Please log in again.')

  // New owners are saved in the temporary tables until superadmin approves them (lib/dbContext.js)
  const temp = await stagingReady(sequelize)
  return inSchema(temp, async () => {
  const t = await sequelize.transaction()
  try {

    // The fleet keeps exactly the name the owner typed (fleet names don't have to be unique)
    const groupName = fleetName

    const group = await Group.create(
      { name: groupName, description: 'Created from the mobile app', status: 'active' },
      { transaction: t }
    )

    // Email is required & unique on users; mobile owners get an internal placeholder.
    let email = `${step.phone}@mobile.noolweb.app`
    if (await User.count({ where: { email }, transaction: t })) {
      email = `${step.phone}.${crypto.randomBytes(3).toString('hex')}@mobile.noolweb.app`
    }

    const user = await User.create(
      {
        full_name: fullName,
        email,
        phone: step.phone,
        // Mobile owners sign in with OTP; this random password is never shown or used.
        password: crypto.randomBytes(18).toString('base64url'),
        role: 'partner',
        status: 'active',
        group_id: group.id,
        app_only: true,
      },
      { transaction: t }
    )

    group.ownerId = user.id
    await group.save({ transaction: t })
    await t.commit()
    // new owners wait for superadmin approval (15 days); outside the transaction so a missing column can't break sign-up
    await markPending(group.id)

    const fresh = await User.findByPk(user.id, {
      include: [{ model: Group, as: 'group', attributes: ['id', 'name', 'status'] }],
    })
    fresh._stg = temp
    return completeLogin(fresh, res)
  } catch (err) {
    await t.rollback().catch(() => {})
    console.error('Mobile register error:', err)
    return fail(res, 500, 'Could not create your account. Please try again.')
  }
  })
})

// ── account (signed in) ─────────────────────────────────────
// Edit profile: name (on every account with this number) and an optional contact email
router.patch('/me', authenticate, async (req, res) => {
  const me = req.user
  const fullName = req.body?.fullName !== undefined ? String(req.body.fullName || '').trim() : undefined
  const emailIn = req.body?.email !== undefined ? String(req.body.email || '').trim().toLowerCase() : undefined
  if (fullName !== undefined && fullName.length < 2) return fail(res, 400, 'Enter your name.')
  if (emailIn && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailIn)) return fail(res, 400, 'Enter a valid email address.')
  if (emailIn && emailIn !== me.email && (await User.count({ where: { email: emailIn } }))) {
    return fail(res, 409, 'This email is already used by another account.')
  }
  const p10 = normalizePhone(me.phone)
  const t = await sequelize.transaction()
  try {
    if (fullName !== undefined && p10.length === 10) {
      await User.update({ full_name: fullName }, { where: { phone: { [Op.in]: phoneVariants(p10) } }, transaction: t })
    } else if (fullName !== undefined) {
      me.full_name = fullName
    }
    if (emailIn !== undefined) {
      // Empty = remove the contact email (a placeholder login email is kept, as email is required)
      me.email = emailIn || `${p10 || me.id}.${me.role}.${crypto.randomBytes(3).toString('hex')}@mobile.noolweb.app`
    }
    if (fullName !== undefined) me.full_name = fullName
    await me.save({ transaction: t })
    await t.commit()
  } catch (err) {
    await t.rollback().catch(() => {})
    throw err
  }
  const fresh = await User.findByPk(me.id, { include: [{ model: Group, as: 'group', attributes: ['id', 'name', 'status'] }] })
  res.json({ user: publicUser(fresh) })
})

// All roles this mobile number has (for "Switch role")
router.get('/accounts', authenticate, async (req, res) => {
  const p10 = normalizePhone(req.user.phone)
  const list = p10.length === 10 ? await accountsForPhone(p10) : [req.user]
  const ids = list.map((u) => u.id)
  const busesOf = async () => [
    await Bus.findAll({ where: { managedBy: { [Op.in]: ids } }, attributes: ['id', 'regNumber', 'managedBy'], raw: true }),
    await BusStaff.findAll({ where: { userId: { [Op.in]: ids } }, include: [{ model: Bus, as: 'bus', attributes: ['id', 'regNumber'] }] }),
  ]
  const [managed, links] = await inPublic(busesOf)
  if (list.some((u) => u._stg)) {
    const [m2, l2] = await inStaging(busesOf)
    managed.push(...m2)
    links.push(...l2)
  }
  res.json({
    currentId: req.user.id,
    accounts: list.map((u) => ({
      ...publicUser(u),
      managedBuses: managed.filter((b) => b.managedBy === u.id).map((b) => b.regNumber),
      buses: links.filter((l) => l.userId === u.id && l.bus).map((l) => l.bus.regNumber),
    })),
  })
})

// Switch to another role on the same number (no OTP needed – already signed in on this phone)
router.post('/switch', authenticate, async (req, res) => {
  const p10 = normalizePhone(req.user.phone)
  const list = p10.length === 10 ? await accountsForPhone(p10) : []
  const target = list.find((u) => u.id === req.body?.userId)
  if (!target) return fail(res, 404, 'That role is not available for your number.')
  return completeLogin(target, res)
})

// Renew the session when the app opens (keeps the user logged in)
router.post('/refresh', authenticate, async (req, res) => {
  const user = req.user
  user.last_login_at = new Date()
  await user.save({ fields: ['last_login_at'] }).catch(() => {})
  res.json({ status: 'ok', token: signSession(user), user: publicUser(user) })
})

export default router
