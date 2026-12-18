import jwt from 'jsonwebtoken'
import { User, Group } from '../models/index.js'
import { canAccess } from '../lib/adminRoles.js'

export const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ message: 'Authentication required. No token provided.' })
    }

    if (!process.env.JWT_SECRET) {
      console.error('FATAL: JWT_SECRET environment variable is missing.')
      return res.status(500).json({ message: 'Internal server configuration error.' })
    }

    const token = authHeader.split(' ')[1]
    const decoded = jwt.verify(token, process.env.JWT_SECRET)

    const user = await User.findByPk(decoded.id, {
      include: {
        model: Group,
        as: 'group',
        attributes: ['id', 'name', 'status']
      }
    })

    if (!user) {
      return res.status(401).json({ message: 'User not found or session invalid.' })
    }

    if (user.status === 'inactive') {
      return res.status(401).json({ message: 'User account is deactivated.' })
    }

    // Superadmin's team ('admin' role): check the role's permissions for this request,
    // then act as superadmin inside the areas they are allowed into.
    if (user.role === 'admin') {
      const verdict = await canAccess(user, req)
      if (!verdict.ok) return res.status(403).json({ message: verdict.message })
      req.realRole = 'admin'
      user.setDataValue('role', 'superadmin')
      user.changed('role', false) // never saved
    }

    req.user = user
    next()
  } catch (error) {
    console.error('Auth error:', error)
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Token expired. Please login again.' })
    }
    return res.status(401).json({ message: 'Invalid token.' })
  }
}

export const requireRole = (...roles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ message: 'Authentication required.' })
    }

    if (!roles.includes(req.user.role)) {
      return res.status(403).json({ message: 'Access denied. Insufficient permissions.' })
    }

    next()
  }
}
