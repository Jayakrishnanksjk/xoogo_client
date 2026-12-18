import crypto from 'crypto'

/**
 * Bank account numbers are stored encrypted (AES-256-GCM).
 * The key lives only in the server's .env as BANK_ENC_KEY (64 hex characters = 32 bytes).
 * Make one with:  node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 * Keep a safe copy of it: without the key, saved numbers can't be read back.
 */
function key() {
  const hex = String(process.env.BANK_ENC_KEY || '').trim()
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) return null
  return Buffer.from(hex, 'hex')
}

export const bankCryptoReady = () => Boolean(key())

export function encryptAccount(plain) {
  const k = key()
  if (!k) throw Object.assign(new Error('Bank details can’t be saved right now. Please contact support.'), { status: 503 })
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', k, iv)
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()])
  const tag = cipher.getAuthTag()
  return `v1:${iv.toString('base64')}:${tag.toString('base64')}:${enc.toString('base64')}`
}

export function decryptAccount(stored) {
  const k = key()
  if (!k) throw Object.assign(new Error('BANK_ENC_KEY is missing on the server.'), { status: 503 })
  const [v, iv, tag, enc] = String(stored || '').split(':')
  if (v !== 'v1') throw new Error('Unknown format')
  const decipher = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(iv, 'base64'))
  decipher.setAuthTag(Buffer.from(tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(enc, 'base64')), decipher.final()]).toString('utf8')
}

export const cleanAccountNumber = (v) => String(v || '').replace(/[\s-]/g, '')
export const validAccountNumber = (v) => /^\d{9,18}$/.test(v)
export const cleanIfsc = (v) => String(v || '').trim().toUpperCase()
export const validIfsc = (v) => /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v)
