/**
 * Temporary (staging) storage for owners who signed up in the app and aren't approved yet.
 *
 * The database has a second schema, `staging`, with copies of the fleet tables
 * (groups, users, buses, routes, trips, tickets, expenses …, see scripts/migrateStagingSchema.sql).
 * Requests from a not-yet-approved owner or their staff carry `stg` in their login token; those
 * requests run with search_path "staging, public", so every Sequelize query reads and writes the
 * temporary tables, while tables that only exist in public (stops, states, …) are shared.
 * When superadmin approves the owner, lib/fleetApproval.js moves the rows into the main tables.
 *
 * How: an AsyncLocalStorage keeps the schema for the current request, and a Sequelize
 * afterPoolAcquire hook sets search_path on each database connection as it is handed out.
 */
import { AsyncLocalStorage } from 'async_hooks'
import jwt from 'jsonwebtoken'

export const dbContext = new AsyncLocalStorage()

export const isStaging = () => dbContext.getStore()?.schema === 'staging'
export const inStaging = (fn) => dbContext.run({ schema: 'staging' }, fn)
export const inPublic = (fn) => dbContext.run({ schema: 'public' }, fn)
export const inSchema = (staging, fn) => (staging ? inStaging(fn) : inPublic(fn))

let readyCache = { at: 0, value: false }
/** Has scripts/migrateStagingSchema.sql been run? (checked at most once a minute) */
export async function stagingReady(sequelize) {
  if (Date.now() - readyCache.at < 60000) return readyCache.value
  try {
    const [rows] = await inPublic(() => sequelize.query("SELECT to_regclass('staging.users') AS t, to_regclass('staging.groups') AS g"))
    readyCache = { at: Date.now(), value: Boolean(rows?.[0]?.t && rows?.[0]?.g) }
  } catch {
    readyCache = { at: Date.now(), value: false }
  }
  return readyCache.value
}

export function installSchemaSwitch(sequelize) {
  sequelize.addHook('afterPoolAcquire', async (connection) => {
    const want = isStaging() ? 'staging' : 'public'
    if (connection.__noolSchema === want) return
    await connection.query(want === 'staging' ? 'SET search_path TO staging, public' : 'SET search_path TO "$user", public')
    connection.__noolSchema = want
  })
}

/**
 * Express middleware: a token marked `stg` runs the request against the temporary tables.
 * If that person was approved meanwhile (moved to the main tables), the request runs normally.
 */
export function stagingRequests(sequelize) {
  return (req, res, next) => {
    const h = req.headers.authorization
    if (!h || !h.startsWith('Bearer ') || !process.env.JWT_SECRET) return next()
    let d = null
    try {
      d = jwt.verify(h.slice(7), process.env.JWT_SECRET)
    } catch {
      return next()
    }
    if (!d?.stg || !d.id) return next()
    return inStaging(async () => {
      try {
        const [rows] = await sequelize.query('SELECT 1 FROM staging.users WHERE id = :id LIMIT 1', { replacements: { id: d.id } })
        if (!rows.length) dbContext.enterWith({ schema: 'public' }) // approved and moved
      } catch {
        dbContext.enterWith({ schema: 'public' })
      }
      next()
    })
  }
}
