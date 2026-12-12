// ─────────────────────────────────────────────────────────────────────────────
//  The data server's admin endpoints (/v1/admin/*): the provider logins and
//  proxies Server 2 uses for enrichment.
//
//  Core gives a 10-minute admin token to whoever has the admin password
//  (POST /api/admin/data-token with X-Admin-Password); it is cached until a
//  minute before it runs out, and fetched again once on a 401.
//  Cookies, tokens and proxy passwords are sent once over HTTPS; the data
//  server seals them for Server 2 and never returns them.
// ─────────────────────────────────────────────────────────────────────────────
import { admin } from './api.js'

let cached = null      // { token, expiresAt, dataUrl }
let pending = null

async function token() {
  if (cached && cached.expiresAt - 60_000 > Date.now()) return cached
  if (!pending) {
    pending = admin.dataToken()
      .then((d) => {
        if (!d || !d.token || !d.dataUrl) throw new AdminDataError(0, 'no_token', 'Core did not give an admin token for the data server.')
        cached = { token: d.token, expiresAt: Number(d.expiresAt) || Date.now() + 5 * 60_000, dataUrl: String(d.dataUrl).replace(/\/+$/, '') }
        return cached
      })
      .finally(() => { pending = null })
  }
  return pending
}

// Forget the token (the admin locked the page or the password changed).
export function forgetAdminDataToken() { cached = null }

export class AdminDataError extends Error {
  constructor(status, code, message) { super(message || code); this.status = status; this.code = code }
}

async function req(path, opts = {}, retried = false) {
  const t = await token()
  let res
  try {
    res = await fetch(t.dataUrl + path, {
      ...opts,
      headers: { Authorization: 'Bearer ' + t.token, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    })
  } catch {
    throw new AdminDataError(0, 'network', 'Could not reach the Coldcast data server.')
  }
  if (res.status === 401 && !retried) {
    if (cached && cached.token === t.token) cached = null
    return req(path, opts, true)
  }
  let data = null
  try { data = await res.json() } catch { /* empty body */ }
  if (!res.ok) {
    const e = data && data.error
    throw new AdminDataError(res.status, (e && e.code) || 'error', (e && e.message) || `Request failed (${res.status})`)
  }
  return data
}

const send = (method, path, data) => req(path, { method, body: JSON.stringify(data || {}) })
const enc = encodeURIComponent

export const adminData = {
  status: () => req('/v1/admin/status'),

  // The logins and the browsers they are in: { accounts, browsers }.
  logins: async () => {
    const r = await req('/v1/admin/accounts')
    return { accounts: r.accounts || [], browsers: r.browsers || [] }
  },
  // { provider, email, login, browserId?, label?, linkedinId?, perMinute?, perDay? } → { account, browser, warnings }
  createAccount: (payload) => send('POST', '/v1/admin/accounts', payload),
  replaceLogin: (id, login) => send('POST', `/v1/admin/accounts/${enc(id)}/login`, { login }),
  updateAccount: (id, patch) => send('PATCH', `/v1/admin/accounts/${enc(id)}`, patch),
  deleteAccount: (id) => req(`/v1/admin/accounts/${enc(id)}`, { method: 'DELETE' }),
  // { proxyId: id | 'auto' | null }
  updateBrowser: (id, patch) => send('PATCH', `/v1/admin/browsers/${enc(id)}`, patch),
  deleteBrowser: (id) => req(`/v1/admin/browsers/${enc(id)}`, { method: 'DELETE' }),

  proxies: async () => (await req('/v1/admin/proxies')).proxies || [],
  // One proxy per line → { added, duplicates, assigned, errors: [{ line, reason }] }
  addProxies: (text) => send('POST', '/v1/admin/proxies', { text }),
  setProxyEnabled: (id, enabled) => send('PATCH', `/v1/admin/proxies/${enc(id)}`, { enabled }),
  deleteProxy: (id) => req(`/v1/admin/proxies/${enc(id)}`, { method: 'DELETE' }),
}
