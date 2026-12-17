// ─────────────────────────────────────────────────────────────────────────────
//  The data server (https://data.coldcast.io): jobs, leads and lists.
//
//  It never sees the Core session. Core hands out a short-lived token for it
//  (POST /api/data/token → { token, expiresAt, dataUrl }); it is cached until a
//  minute before it runs out, and fetched again once on a 401 token_expired.
//  Errors arrive as { error: { code, message } }.
// ─────────────────────────────────────────────────────────────────────────────
import { api } from './api.js'

let cached = null      // { token, expiresAt, dataUrl }
let pending = null

async function token() {
  if (cached && cached.expiresAt - 60_000 > Date.now()) return cached
  if (!pending) {
    pending = api.dataToken()
      .then((d) => {
        if (!d || !d.token || !d.dataUrl) throw new Error('Core did not give a data token.')
        cached = { token: d.token, expiresAt: Number(d.expiresAt) || Date.now() + 5 * 60_000, dataUrl: String(d.dataUrl).replace(/\/+$/, '') }
        return cached
      })
      .finally(() => { pending = null })
  }
  return pending
}

export function forgetDataToken() { cached = null }

export class DataError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code }
}

async function raw(path, opts = {}, retried = false) {
  const t = await token()
  let res
  try {
    res = await fetch(t.dataUrl + path, {
      ...opts,
      headers: {
        Authorization: 'Bearer ' + t.token,
        ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
        ...(opts.headers || {}),
      },
    })
  } catch {
    throw new DataError(0, 'network', 'Could not reach the Coldcast data server. Check your connection.')
  }
  if (res.status === 401 && !retried) {
    // Spent: fetch a new one, once, however many requests hit the 401 together.
    if (cached && cached.token === t.token) cached = null
    return raw(path, opts, true)
  }
  if (!res.ok) {
    let body = null
    try { body = await res.json() } catch { /* not JSON */ }
    const e = body && body.error
    throw new DataError(res.status, (e && e.code) || 'error', (e && e.message) || `Request failed (${res.status})`)
  }
  return res
}

const json = async (path, opts) => (await raw(path, opts)).json()
const body = (method, data) => ({ method, body: JSON.stringify(data || {}) })
const q = (params) => {
  const s = new URLSearchParams()
  for (const [k, v] of Object.entries(params || {})) if (v != null && v !== '') s.set(k, String(v))
  const str = s.toString()
  return str ? `?${str}` : ''
}

// The CSV is behind the token, so a plain link can't fetch it: download it here.
async function download(path, fallbackName) {
  const res = await raw(path)
  const blob = await res.blob()
  const cd = res.headers.get('content-disposition') || ''
  const m = cd.match(/filename="([^"]+)"/)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = (m && m[1]) || fallbackName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}

const enc = encodeURIComponent

export const data = {
  // The user's browsers online right now: [{ deviceId, busy, linkedin: { state, name, hasSalesNav } }]
  onlineDevices: async () => (await json('/v1/devices')).devices || [],

  createJob: (payload) => json('/v1/jobs', body('POST', payload)),
  jobs: (params) => json('/v1/jobs' + q(params)),
  job: (id) => json(`/v1/jobs/${enc(id)}`),
  cancelJob: (id) => json(`/v1/jobs/${enc(id)}/cancel`, { method: 'POST' }),
  deleteJob: (id) => json(`/v1/jobs/${enc(id)}`, { method: 'DELETE' }),
  jobLeads: (id, params) => json(`/v1/jobs/${enc(id)}/leads` + q(params)),
  jobCsv: (id) => download(`/v1/jobs/${enc(id)}/leads.csv`, `leads-${id.slice(0, 8)}.csv`),

  lists: () => json('/v1/lists'),
  createList: (name) => json('/v1/lists', body('POST', { name })),
  renameList: (id, name) => json(`/v1/lists/${enc(id)}`, body('PATCH', { name })),
  deleteList: (id) => json(`/v1/lists/${enc(id)}`, { method: 'DELETE' }),
  addJobToList: (id, jobId) => json(`/v1/lists/${enc(id)}/people`, body('POST', { jobId })),
  addPeopleToList: (id, personIds) => json(`/v1/lists/${enc(id)}/people`, body('POST', { personIds })),
  removeFromList: (id, personIds) => json(`/v1/lists/${enc(id)}/people`, body('DELETE', { personIds })),
  listLeads: (id, params) => json(`/v1/lists/${enc(id)}/people` + q(params)),
  listCsv: (id, name) => download(`/v1/lists/${enc(id)}/people.csv`, `${name || 'list'}.csv`),

  // Company lists (kind: 'company') — the account/company-search and company-page
  // captures save here. Same cursor paging as people, with a `companies` array.
  listCompanies: (id, params) => json(`/v1/lists/${enc(id)}/companies` + q(params)),
  companiesCsv: (id, name) => download(`/v1/lists/${enc(id)}/companies.csv`, `${name || 'companies'}.csv`),
  removeCompaniesFromList: (id, companyIds) => json(`/v1/lists/${enc(id)}/companies`, body('DELETE', { companyIds })),
}

export const ACTIVE_STATUSES = new Set(['queued', 'running', 'paused'])
