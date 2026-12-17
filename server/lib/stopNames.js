import { Op } from 'sequelize'
import { Stop } from '../models/index.js'

/**
 * Spelling-tolerant stop names.
 *
 * skeleton() reduces a name to a rough "sound" key so common spelling variants line up:
 *   Palarivattom / Palarivatom / Palari vattom  ->  palarivatom
 *   Kozhikkode / Kozhikode                       ->  kozikode
 *   Kaloor / Kalur, Thrissur / Trissur           ->  kalur, trisur
 * Two names are "similar" when their skeletons are equal or a typo or two apart.
 */
export function skeleton(name) {
  return String(name || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .replace(/oo/g, 'u')
    .replace(/ee/g, 'i')
    .replace(/([tdbgkps])h/g, '$1')
    .replace(/zh/g, 'z')
    .replace(/w/g, 'v')
    .replace(/(.)\1+/g, '$1')
}

// Levenshtein distance, giving up (returns max + 1) once it exceeds max
export function editDistance(a, b, max = 3) {
  if (a === b) return 0
  if (Math.abs(a.length - b.length) > max) return max + 1
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
      if (cur[j] < best) best = cur[j]
    }
    if (best > max) return max + 1
    prev = cur
  }
  return prev[b.length]
}

// How many typos we forgive for a name of this length
export const allowedTypos = (len) => (len <= 4 ? 0 : len <= 8 ? 1 : 2)

export function similarity(skelA, skelB) {
  if (!skelA || !skelB) return null
  if (skelA === skelB) return 0
  const max = allowedTypos(Math.min(skelA.length, skelB.length))
  if (!max) return null
  const d = editDistance(skelA, skelB, max)
  return d <= max ? d : null
}

// Straight-line distance in km (for "are these really the same place?")
export function kmBetween(a, b) {
  const la1 = Number(a?.latitude), lo1 = Number(a?.longitude), la2 = Number(b?.latitude), lo2 = Number(b?.longitude)
  if (![la1, lo1, la2, lo2].every(Number.isFinite) || (!la1 && !lo1) || (!la2 && !lo2)) return null
  const r = (x) => (x * Math.PI) / 180
  const h = Math.sin(r(la2 - la1) / 2) ** 2 + Math.cos(r(la1)) * Math.cos(r(la2)) * Math.sin(r(lo2 - lo1) / 2) ** 2
  return 6371 * 2 * Math.asin(Math.sqrt(h))
}

// ── in-memory index of active (not merged) stops, refreshed every 2 minutes ──
const TTL_MS = 2 * 60 * 1000
let cache = { at: 0, list: [], loading: null }

export async function stopIndex({ fresh = false } = {}) {
  if (!fresh && cache.list.length && Date.now() - cache.at < TTL_MS) return cache.list
  if (cache.loading) return cache.loading
  cache.loading = Stop.findAll({
    where: { mergedIntoId: null },
    attributes: ['id', 'name', 'nameMl', 'latitude', 'longitude', 'district', 'state', 'createdAt'],
    raw: true,
  })
    .then((rows) => {
      cache = { at: Date.now(), list: rows.map((s) => ({ ...s, skel: skeleton(s.name) })), loading: null }
      return cache.list
    })
    .catch((err) => {
      cache.loading = null
      throw err
    })
  return cache.loading
}

export function forgetStopIndex() {
  cache = { at: 0, list: [], loading: null }
}

/**
 * Stops whose name is spelled like `q` but doesn't contain it (the substring
 * matches come from SQL). Returns [{ ...stop, typos }], best first.
 */
export async function similarStops(q, { limit = 10, exclude = new Set() } = {}) {
  const qs = skeleton(q)
  if (qs.length < 3) return []
  const list = await stopIndex()
  const out = []
  for (const s of list) {
    if (exclude.has(s.id) || !s.skel) continue
    // also match the start of longer names: "palarivat" -> "palarivatom junction"
    const head = s.skel.length > qs.length + 2 ? s.skel.slice(0, qs.length) : s.skel
    let typos = similarity(qs, head)
    if (typos === null && head !== s.skel) typos = similarity(qs, s.skel)
    if (typos === null) continue
    out.push({ ...s, typos: typos + (head !== s.skel ? 0.5 : 0) })
  }
  out.sort((a, b) => a.typos - b.typos || a.name.length - b.name.length || a.name.localeCompare(b.name))
  return out.slice(0, limit)
}

/** Best single match for a typed name (used by "Add many stops"). Only very safe matches. */
export async function confidentMatch(name) {
  const qs = skeleton(name)
  if (qs.length < 4) return null
  const list = await stopIndex()
  const same = list.filter((s) => s.skel === qs)
  if (same.length) return same.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))[0]
  return null
}

/**
 * Groups of stops that look like the same place spelled differently.
 * ignored: Set of "idA|idB" (sorted) pairs the admin said are different places.
 */
export async function duplicateGroups(ignored = new Set()) {
  const list = (await stopIndex({ fresh: true })).filter((s) => s.skel && s.skel.length >= 3)
  const buckets = new Map()
  for (const s of list) {
    const key = s.skel.slice(0, 2)
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(s)
  }
  // union-find over similar pairs
  const parent = new Map(list.map((s) => [s.id, s.id]))
  const find = (x) => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)))
      x = parent.get(x)
    }
    return x
  }
  const pairInfo = new Map()
  for (const group of buckets.values()) {
    group.sort((a, b) => a.skel.length - b.skel.length)
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const a = group[i], b = group[j]
        if (b.skel.length - a.skel.length > 2) break
        const typos = similarity(a.skel, b.skel)
        if (typos === null) continue
        const key = [a.id, b.id].sort().join('|')
        if (ignored.has(key)) continue
        pairInfo.set(key, typos)
        parent.set(find(a.id), find(b.id))
      }
    }
  }
  const byRoot = new Map()
  for (const s of list) {
    const root = find(s.id)
    if (!byRoot.has(root)) byRoot.set(root, [])
    byRoot.get(root).push(s)
  }
  const groups = []
  for (const members of byRoot.values()) {
    if (members.length < 2) continue
    let far = 0
    for (let i = 0; i < members.length; i++)
      for (let j = i + 1; j < members.length; j++) far = Math.max(far, kmBetween(members[i], members[j]) ?? 0)
    const exactSpelling = new Set(members.map((m) => m.skel)).size === 1
    groups.push({
      key: members.map((m) => m.id).sort().join(','),
      exactSpelling,
      maxKm: Math.round(far * 10) / 10,
      stops: members.map(({ skel, ...m }) => m),
    })
  }
  // most likely duplicates first: same spelling key and close together
  groups.sort((a, b) => Number(b.exactSpelling) - Number(a.exactSpelling) || a.maxKm - b.maxKm || b.stops.length - a.stops.length)
  return groups
}

export const activeStopWhere = { mergedIntoId: null }
export { Op }
