import express from 'express'
import jwt from 'jsonwebtoken'
import { User, Group } from '../models/index.js'
import { authenticate } from '../middleware/auth.js'
import { permissionsOf } from '../lib/adminRoles.js'

const router = express.Router()

// POST /api/auth/login
router.post('/login', async (req, res) => {
  try {
    const { email, phone, password, pin } = req.body
    const secret = password || pin

    if ((!email && !phone) || !secret) {
      return res.status(400).json({ message: 'Email or phone and password/PIN are required.' })
    }

    const where = email
      ? { email: email.toLowerCase().trim() }
      : { phone: phone.trim() }

    const user = await User.findOne({
      where,
      include: {
        model: Group,
        as: 'group',
        attributes: ['id', 'name', 'status']
      }
    })

    if (!user) {
      return res.status(401).json({ message: 'Invalid credentials.' })
    }

    if (user.status === 'inactive') {
      return res.status(403).json({ message: 'Your account is deactivated.' })
    }

    const isMatch = await user.validatePassword(secret)
    if (!isMatch) {
      return res.status(401).json({ message: 'Invalid credentials.' })
    }

    // Mobile app accounts can't use the website (checked after the password, so this doesn't reveal accounts)
    if (user.app_only && user.role !== 'superadmin') {
      return res.status(403).json({ message: 'This account is for the Nool mobile app. Please sign in on the app.' })
    }

    // Update last login
    user.last_login_at = new Date()
    await user.save()

    if (!process.env.JWT_SECRET) {
      console.error('FATAL: JWT_SECRET environment variable is missing.')
      return res.status(500).json({ message: 'Internal server configuration error.' })
    }

    // Sign JWT
    const token = jwt.sign(
      { id: user.id, role: user.role },
      process.env.JWT_SECRET,
      { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
    )

    // Format user response to include group field if any, matching mock expectation
    const userJSON = user.toJSON()
    const groupName = user.group ? user.group.name : (user.role === 'superadmin' ? 'All Groups' : 'No Group')

    res.json({
      token,
      user: {
        ...userJSON,
        group: groupName, // add group string for legacy components
        ...(user.role === 'admin' ? { group: 'Nool team', permissions: permissionsOf(user) } : {}),
      }
    })
  } catch (error) {
    console.error('Login error:', error)
    res.status(500).json({ message: 'Internal server error.' })
  }
})

// GET /api/auth/me
router.get('/me', authenticate, async (req, res) => {
  try {
    const user = req.user
    // an app sign-in can't be reused to open the website
    if (user.app_only && user.role !== 'superadmin') {
      return res.status(403).json({ message: 'This account is for the Nool mobile app. Please sign in on the app.' })
    }
    const userJSON = user.toJSON()
    const groupName = user.group ? user.group.name : (user.role === 'superadmin' ? 'All Groups' : 'No Group')

    // team member: report their real role and what they may do
    if (req.realRole === 'admin') {
      return res.json({ user: { ...userJSON, role: 'admin', group: 'Nool team', permissions: permissionsOf(user) } })
    }

    res.json({
      user: {
        ...userJSON,
        group: groupName
      }
    })
  } catch (error) {
    console.error('Auth me error:', error)
    res.status(500).json({ message: 'Internal server error.' })
  }
})

// POST /api/auth/logout
router.post('/logout', (req, res) => {
  res.json({ success: true, message: 'Logged out successfully.' })
})

export default router
