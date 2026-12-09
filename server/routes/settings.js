import { Router } from 'express'
import multer from 'multer'
import path from 'path'
import fs from 'fs'
import { fileURLToPath } from 'url'
import { authenticate, requireRole } from '../middleware/auth.js'
import BrandSetting from '../models/BrandSetting.js'

const router = Router()

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const uploadsDir = path.resolve(__dirname, '../uploads')

if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true })
}

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, `logo-${uniqueSuffix}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    // Restrict to safe raster images; disallow SVG to prevent stored XSS via script execution
    const allowed = /\.(png|jpg|jpeg|webp)$/i;
    if (allowed.test(path.extname(file.originalname))) {
      cb(null, true);
    } else {
      cb(new Error('Only safe image files (png, jpg, jpeg, webp) are allowed. SVG is disallowed for security.'));
    }
  },
})

router.put('/branding',
  authenticate,
  requireRole('superadmin'),
  upload.single('logo'),
  async (req, res) => {
    try {
      const settings = await getOrCreateSettings()
      const updates = {}

      if (req.file) {
        const logoPath = `/uploads/${req.file.filename}`
        updates.logo_url = logoPath
      }

      const colorFields = [
        'primary_color', 'brand_light', 'brand_dark',
        'sidebar_bg', 'sidebar_active', 'sidebar_hover',
      ]

      for (const field of colorFields) {
        if (req.body[field]) {
          updates[field] = req.body[field]
        }
      }

      await settings.update(updates)
      const updated = await getOrCreateSettings()
      res.json(updated)
    } catch (error) {
      console.error('Error updating branding settings:', error)
      res.status(500).json({ message: 'Failed to update branding settings' })
    }
  }
)

export default router
