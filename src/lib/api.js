// ─────────────────────────────────────────────────────────────────────────────
//  api.js — the single place that knows how to talk to the backend.
//
//  The dashboard is hosted SEPARATELY from the API (cross-origin), so every URL
//  is prefixed with VITE_SALESNAV_SCRAPER_URL and auth travels as a Bearer token (read from
//  localStorage) — never cookies. SSE + file downloads can't send headers, so
//  for those the token rides in a ?token= query param (the server accepts both).
// ─────────────────────────────────────────────────────────────────────────────

const BASE = (import.meta.env.VITE_SALESNAV_SCRAPER_URL || '').replace(/\/$/, '')
// Coldcast Core owns auth + billing + admin (shared by every product). The
// dashboard calls Core directly for those; product calls (jobs/profiles) stay on
// BASE (the scraper). If VITE_CORE_URL is unset, CORE_BASE falls back to BASE so
// the old single-host setup keeps working unchanged — set it to flip auth to Core.
const CORE_BASE = (import.meta.env.VITE_CORE_URL || '').replace(/\/$/, '') || BASE

export const apiUrl = (path) => BASE + path
export const coreUrl = (path) => CORE_BASE + path

// The Apollo FREE scraper — a SEPARATE product/server (the extension-bridge webapp:
// browser-IP mixed_people/search replay + real-time CSRF), distinct from the paid Apollo above.
// Defaults to the production host; override with VITE_APOLLO_FREE_SCRAPER_URL.
const APOLLO_FREE_BASE = (import.meta.env.VITE_APOLLO_FREE_SCRAPER_URL || 'https://apollo.coldcast.io').replace(/\/$/, '')
export const apolloFreeUrl = (path) => APOLLO_FREE_BASE + path

// The LinkedIn URL Enricher also runs on its OWN server. Point the dashboard at it
// via VITE_LINKEDIN_ENRICHER_URL. Empty until deployed — the tab shows a setup hint.
const ENRICHER_BASE = (import.meta.env.VITE_LINKEDIN_ENRICHER_URL || '').replace(/\/$/, '')
export const enricherUrl = (path) => ENRICHER_BASE + path

// The Company (Sales Nav account/company search) scraper — its OWN server too.
// Defaults to the production host; override with VITE_COMPANY_SCRAPER_URL.
const COMPANY_BASE = (import.meta.env.VITE_COMPANY_SCRAPER_URL || 'https://companyscraper.coldcast.io').replace(/\/$/, '')
export const companyUrl = (path) => COMPANY_BASE + path

// The LinkedIn Post-engagers scraper — its OWN server too (drives the user's browser
// via the extension bridge). Defaults to the production host; override with VITE_POST_SCRAPER_URL.
const POST_BASE = (import.meta.env.VITE_POST_SCRAPER_URL || 'https://linkedinpostscraper.coldcast.io').replace(/\/$/, '')
export const postUrl = (path) => POST_BASE + path

// The ZoomInfo scraper — its OWN server too (drives the user's browser via the bridge).
// Defaults to the production host; override with VITE_ZOOMINFO_SCRAPER_URL.
const ZOOMINFO_BASE = (import.meta.env.VITE_ZOOMINFO_SCRAPER_URL || 'https://zoominfo.coldcast.io').replace(/\/$/, '')
export const zoominfoUrl = (path) => ZOOMINFO_BASE + path

// The Domain Enricher — its OWN server (drives the user's browser via the bridge for
// the browser-based sources; the rest are server-side). Upload a CSV of company domains.
// Defaults to the production host; override with VITE_DOMAIN_SCRAPER_URL.
const DOMAIN_BASE = (import.meta.env.VITE_DOMAIN_SCRAPER_URL || 'https://domainenrich.coldcast.io').replace(/\/$/, '')
export const domainUrl = (path) => DOMAIN_BASE + path

// The LinkedIn Search scraper — its OWN server (People/Services search + enrichment,
// via the bridge). Defaults to the production host; override with VITE_LISEARCH_SCRAPER_URL.
const LISEARCH_BASE = (import.meta.env.VITE_LISEARCH_SCRAPER_URL || 'https://linkedin-scraper.coldcast.io').replace(/\/$/, '')
export const lisearchUrl = (path) => LISEARCH_BASE + path

// Host (origin authority) of each scraper server — the extension reports per-hub
// connection keyed by this same host, so the dashboard can show accurate
// per-scraper "this browser connected / not connected" status. Empty for scrapers
// that aren't configured. Add a new scraper's base above and here → it inherits the
// same connection gating automatically (no per-scraper wiring).
const hostOf = (u) => { try { return new URL(u).host } catch { return '' } }
export const SCRAPER_HOSTS = {
  salesnav: hostOf(BASE),
  apollofree: hostOf(APOLLO_FREE_BASE),
  company: hostOf(COMPANY_BASE),
  enricher: hostOf(ENRICHER_BASE),
  post: hostOf(POST_BASE),
  zoominfo: hostOf(ZOOMINFO_BASE),
  domain: hostOf(DOMAIN_BASE),
  lisearch: hostOf(LISEARCH_BASE),
}

// ── session storage (same localStorage keys the old dashboard used) ──────────
const TOKEN_KEY = 'vk_token'
const ME_KEY = 'vk_me'
const LEGACY_KEY_KEY = 'vk_key' // the old access key — no longer used; removed on sign-out
export const getToken = () => localStorage.getItem(TOKEN_KEY) || ''
export const setToken = (t) => localStorage.setItem(TOKEN_KEY, t || '')

// Cache the last-known session so a refresh — or a transient backend hiccup —
// doesn't bounce a logged-in user to login. secondsLeft is recomputed from the
// stored expiresAt on every read so it never goes stale.
export const setCachedMe = (m) => {
  try { localStorage.setItem(ME_KEY, JSON.stringify(m)) } catch { /* quota */ }
}
export const getCachedMe = () => {
  try {
    const m = JSON.parse(localStorage.getItem(ME_KEY) || 'null')
    if (m && m.expiresAt) {
      m.secondsLeft = Math.max(0, Math.floor((new Date(m.expiresAt).getTime() - Date.now()) / 1000))
    }
    return m
  } catch { return null }
}

export const clearAuth = () => {
  localStorage.removeItem(TOKEN_KEY)
  localStorage.removeItem(LEGACY_KEY_KEY)
  localStorage.removeItem(ME_KEY)
  // Also drop the admin session (in-memory + sessionStorage) so the NEXT user in this tab
  // can't inherit a previous admin's access. 'cc_admin_pw' matches Admin.jsx's PW_KEY.
  setAdminPassword('')
  try { sessionStorage.removeItem('cc_admin_pw') } catch { /* ignore */ }
}

// An email sign-up waiting for its verification click: { email, pollToken }. Kept per
// tab (sessionStorage) so a refresh of the "check your inbox" screen keeps waiting.
const PENDING_KEY = 'cc_pending_signup'
export const getPendingSignup = () => {
  try {
    const p = JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null')
    return p && p.pollToken ? p : null
  } catch { return null }
}
export const setPendingSignup = (p) => {
  try { sessionStorage.setItem(PENDING_KEY, JSON.stringify({ email: p.email || '', pollToken: p.pollToken })) } catch { /* ignore */ }
}
export const clearPendingSignup = () => {
  try { sessionStorage.removeItem(PENDING_KEY) } catch { /* ignore */ }
}

// Thrown on HTTP 401 so the app can force a logout from one place.
export class AuthError extends Error {
  constructor(msg = 'Unauthorized') {
    super(msg)
    this.name = 'AuthError'
  }
}

async function request(path, opts = {}) {
  const { base = BASE, ...rest } = opts
  const headers = { ...(rest.headers || {}) }
  const token = getToken()
  if (token) headers['Authorization'] = 'Bearer ' + token
  const res = await fetch(base + path, { ...rest, headers })
  if (res.status === 401) throw new AuthError()
  return res
}

// Error carrying the server's machine-readable `code` (e.g. EMAIL_NOT_VERIFIED) + status.
function httpError(res, data) {
  const err = new Error((data && data.error) || `Request failed (${res.status})`)
  err.status = res.status
  err.code = (data && data.code) || ''
  err.data = data
  return err
}

// Parse JSON + surface { error } as a thrown Error so callers can try/catch.
async function asJson(path, opts) {
  const res = await request(path, opts)
  let data = null
  try {
    data = await res.json()
  } catch {
    /* empty / non-JSON body */
  }
  if (!res.ok) throw httpError(res, data)
  return data
}

// Unauthenticated Core call (sign-in screens): no Bearer header, and a 401 is just an
// error for the form to show — not a reason to log anybody out.
async function publicPost(path, body) {
  let res
  try {
    res = await fetch(CORE_BASE + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    })
  } catch {
    throw Object.assign(new Error('Network error — check your connection and try again.'), { code: 'NETWORK' })
  }
  let data = null
  try { data = await res.json() } catch { /* empty */ }
  if (!res.ok) throw httpError(res, data)
  return data
}

const postJson = (path, body, opts = {}) =>
  asJson(path, {
    ...opts,
    method: 'POST',
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...(opts.headers || {}) },
    body: body ? JSON.stringify(body) : undefined,
  })

const del = (path, opts = {}) => asJson(path, { ...opts, method: 'DELETE' })

export const api = {
  base: BASE,

  // ── auth (Core owns identity — these go to CORE_BASE) ────────────────────
  // Every sign-in answers Core's session { token, user, isNew }. Errors carry .code
  // (INVALID_CREDENTIALS, EMAIL_NOT_VERIFIED, EMAIL_IN_USE, TOO_MANY_ATTEMPTS, …).
  //
  // Email + password (Core stores the password; Resend sends the emails):
  // → { verifyPending, email, pollToken } — no account until the emailed link is clicked.
  signup: ({ name, email, password }) => publicPost('/api/auth/signup', { name, email, password }),
  // "Check your inbox" screen: { verified:false } until the link is clicked, then the session.
  signupStatus: (pollToken) => publicPost('/api/auth/signup/status', { pollToken }),
  resendVerification: (pollToken) => publicPost('/api/auth/email/verification', { pollToken }),
  // The link in the verify email → creates the account → session.
  verifyEmail: (token) => publicPost('/api/auth/email/verify', { token }),
  // 403 EMAIL_NOT_VERIFIED carries { email, pollToken } for the inbox screen.
  login: (email, password) => publicPost('/api/auth/login', { email, password }),
  // Always { ok:true } for a valid address (never reveals whether an account exists).
  passwordReset: (email) => publicPost('/api/auth/password/reset', { email }),
  checkReset: (token) => publicPost('/api/auth/password/reset/check', { token }),
  confirmReset: (token, password) => publicPost('/api/auth/password/reset/confirm', { token, password }),
  // Google: Firebase ID token from the popup → session.
  google: (idToken) => publicPost('/api/auth/google', { idToken }),
  me: () => asJson('/api/auth/me', { base: CORE_BASE }),
  // logout is fire-and-forget (keepalive) so it survives the redirect.
  logout: () => {
    const token = getToken()
    if (!token) return
    try {
      fetch(coreUrl('/api/auth/logout'), {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token },
        keepalive: true,
      })
    } catch {
      /* ignore */
    }
  },

  // ── config ─────────────────────────────────────────────────────────────
  uiConfig: () => asJson('/api/ui-config'),

  // ── extension API keys (Core) ───────────────────────────────────────────
  // → { keys: [{ id, name, hint, keyHash, createdAt, lastUsedAt }], max }
  listKeys: () => asJson('/api/keys', { base: CORE_BASE }),
  // → { key: 'cc_…' (shown once), apiKey: {…} }
  createKey: (name) => postJson('/api/keys', { name }, { base: CORE_BASE }),
  revokeKey: (id) => del(`/api/keys/${encodeURIComponent(id)}`, { base: CORE_BASE }),

  // ── jobs ───────────────────────────────────────────────────────────────
  createJob: (payload) => postJson('/api/jobs', payload),
  // "Add to existing list" — point a list at a new search; its next run appends.
  appendJob: (id, payload) => postJson(`/api/jobs/${encodeURIComponent(id)}/append`, payload),
  startJob: (id) => postJson(`/api/jobs/${id}/start`),
  stopJob: (id) => postJson(`/api/jobs/${id}/stop`),
  deleteJob: (id) => del(`/api/jobs/${id}`),
  jobLogs: (id) => asJson(`/api/jobs/${id}/logs`),
  // download links open in a new tab → token in the query (no headers possible).
  downloadUrl: (id, fmt) =>
    apiUrl(`/api/jobs/${id}/${fmt}?token=${encodeURIComponent(getToken())}`),
  // Fetch a finished job's leads CSV as a File (Bearer header, bytes into JS) so it
  // can be POSTed to Core's enrich proxy — unlike downloadUrl which is a tab nav.
  jobCsvBlob: async (id) => {
    const res = await request(`/api/jobs/${id}/csv`) // scraper BASE + Bearer; 401 → AuthError
    if (!res.ok) throw new Error(`Could not fetch leads (${res.status})`)
    const blob = await res.blob()
    return new File([blob], `job-${id}.csv`, { type: 'text/csv' })
  },

  // ── profiles / extension status ────────────────────────────────────────
  agentStatus: () => asJson('/api/agent/status'),
  activateProfile: (id) => postJson(`/api/profiles/${encodeURIComponent(id)}/activate`),
  renameProfile: (id, name) => postJson(`/api/profiles/${encodeURIComponent(id)}`, { name }),
  deleteProfile: (id) => del(`/api/profiles/${encodeURIComponent(id)}`),

  // ── live updates (Server-Sent Events) ──────────────────────────────────
  // EventSource can't set headers, so the token rides in the query string.
  events: () => new EventSource(apiUrl(`/api/events?token=${encodeURIComponent(getToken())}`)),
  // REST jobs list (yours only) — poll fallback for when the SSE silently stalls
  // (sleep / backgrounded tab / proxy idle-timeout), so the grid never freezes.
  jobs: () => asJson('/api/jobs'),

  // ── email enricher (Core proxies the job to the enricher engine) ─────────
  // Core checks/reserves credits, forwards the file, and bills as valids resolve.
  enrichStart: (file) => {
    const fd = new FormData()
    fd.append('file', file)
    return asJson('/api/enrich/start', { base: CORE_BASE, method: 'POST', body: fd })
  },
  enrichStatus: (id) => asJson(`/api/enrich/jobs/${encodeURIComponent(id)}`, { base: CORE_BASE }),
  // Cleaned, user-facing job log ("why did it stop / fail") — { logs: [...] }.
  enrichLogs: (id) => asJson(`/api/enrich/jobs/${encodeURIComponent(id)}/logs`, { base: CORE_BASE }),
  // Server-side, per-user enrich job history (cross-device — Core filters by the token's user).
  enrichList: () => asJson('/api/enrich/jobs', { base: CORE_BASE }),
  enrichDelete: (id) => del(`/api/enrich/jobs/${encodeURIComponent(id)}`, { base: CORE_BASE }),
  // Opened as a link → token rides in the query (Core's requireAuth accepts ?token=).
  enrichDownloadUrl: (id, type = 'valid', fmt = 'csv') =>
    coreUrl(`/api/enrich/download/${encodeURIComponent(id)}?type=${type}&format=${fmt}&token=${encodeURIComponent(getToken())}`),
  // Live credit wallet (persisted − in-flight usage) for the header/credit pill.
  creditsBalance: () => asJson('/api/credits/balance', { base: CORE_BASE }),

  // ── email verifier (Core proxies the job to the verifier engine) ─────────
  // Core checks/reserves credits, forwards the file, and bills per email checked
  // (verify rate 0.5). Same shape as enrich, keyed by the verify job id.
  verifyStart: (file) => {
    const fd = new FormData()
    fd.append('file', file)
    return asJson('/api/verify/start', { base: CORE_BASE, method: 'POST', body: fd })
  },
  verifyStatus: (id) => asJson(`/api/verify/jobs/${encodeURIComponent(id)}`, { base: CORE_BASE }),
  verifyList: () => asJson('/api/verify/jobs', { base: CORE_BASE }),
  verifyStop: (id) => postJson(`/api/verify/jobs/${encodeURIComponent(id)}/stop`, undefined, { base: CORE_BASE }),
  verifyDelete: (id) => del(`/api/verify/jobs/${encodeURIComponent(id)}`, { base: CORE_BASE }),
  // Opened as a link → token rides in the query (Core's requireAuth accepts ?token=).
  verifyDownloadUrl: (id, fmt = 'csv') =>
    coreUrl(`/api/verify/download/${encodeURIComponent(id)}?format=${fmt}&token=${encodeURIComponent(getToken())}`),

  // ── Apollo FREE scraper (SEPARATE server — the extension-bridge webapp) ──
  apolloFreeConfigured: () => Boolean(APOLLO_FREE_BASE),
  apolloFreeJobs: () => asJson('/api/jobs', { base: APOLLO_FREE_BASE }),
  apolloFreeCreate: (payload) => postJson('/api/jobs', payload, { base: APOLLO_FREE_BASE }),
  // profileId (optional): the browser online now → the server re-binds the job to it (run-time bind).
  apolloFreeStart: (id, profileId) => postJson(`/api/jobs/${id}/start`, profileId ? { profileId } : undefined, { base: APOLLO_FREE_BASE }),
  apolloFreeAppend: (id, payload) => postJson(`/api/jobs/${id}/append`, payload, { base: APOLLO_FREE_BASE }),
  apolloFreeStop: (id) => postJson(`/api/jobs/${id}/stop`, undefined, { base: APOLLO_FREE_BASE }),
  apolloFreeDelete: (id) => del(`/api/jobs/${id}`, { base: APOLLO_FREE_BASE }),
  apolloFreeLogs: (id) => asJson(`/api/jobs/${id}/logs`, { base: APOLLO_FREE_BASE }),
  apolloFreeEvents: () => new EventSource(apolloFreeUrl(`/api/events?token=${encodeURIComponent(getToken())}`)),
  apolloFreeDownloadUrl: (id) => apolloFreeUrl(`/api/jobs/${id}/csv?token=${encodeURIComponent(getToken())}`),

  // ── LinkedIn URL Enricher (its OWN server; same Bearer auth + shared Core billing) ──
  // Jobs are created by UPLOADING a CSV / pasting URLs (multipart), logs are plain
  // text, and downloads split into enriched vs issues-only.
  enricherConfigured: () => Boolean(ENRICHER_BASE),
  enricherJobs: async () => {
    const d = await asJson('/api/jobs', { base: ENRICHER_BASE })
    return d && Array.isArray(d.jobs) ? d.jobs : []
  },
  enricherUpload: (formData) => asJson('/api/upload', { base: ENRICHER_BASE, method: 'POST', body: formData }),
  enricherPause: (id) => postJson(`/api/pause/${id}`, undefined, { base: ENRICHER_BASE }),
  enricherResume: (id) => postJson(`/api/resume/${id}`, undefined, { base: ENRICHER_BASE }),
  enricherCancel: (id) => postJson(`/api/cancel/${id}`, undefined, { base: ENRICHER_BASE }),
  enricherDelete: (id) => del(`/api/jobs/${id}`, { base: ENRICHER_BASE }),
  enricherProviders: () => asJson('/api/providers', { base: ENRICHER_BASE }),
  enricherLogsText: async (id) => {
    const res = await request(`/api/logs/${id}`, { base: ENRICHER_BASE })
    return res.ok ? res.text() : ''
  },
  enricherDownloadUrl: (id, issues = false) =>
    enricherUrl(`/api/export/${id}?${issues ? 'issues=1&' : ''}token=${encodeURIComponent(getToken())}`),

  // ── Company scraper (Sales Nav account/company search; its OWN server) ──
  // Same job API as Apollo — create from a URL, SSE, csv download (+ xlsx server-side).
  companyConfigured: () => Boolean(COMPANY_BASE),
  companyJobs: () => asJson('/api/jobs', { base: COMPANY_BASE }),
  companyCreate: (payload) => postJson('/api/jobs', payload, { base: COMPANY_BASE }),
  // profileId (optional): the browser online RIGHT NOW — sent so the server re-binds the job to
  // the browser the user is actually in (they may have opened a different one since creating it).
  companyStart: (id, profileId) => postJson(`/api/jobs/${id}/start`, profileId ? { profileId } : undefined, { base: COMPANY_BASE }),
  // "Add to existing list" — point a list at a new company search; its next run appends (deduped).
  companyAppend: (id, payload) => postJson(`/api/jobs/${id}/append`, payload, { base: COMPANY_BASE }),
  companyStop: (id) => postJson(`/api/jobs/${id}/stop`, undefined, { base: COMPANY_BASE }),
  companyDelete: (id) => del(`/api/jobs/${id}`, { base: COMPANY_BASE }),
  companyLogs: (id) => asJson(`/api/jobs/${id}/logs`, { base: COMPANY_BASE }),
  companyEvents: () => new EventSource(companyUrl(`/api/events?token=${encodeURIComponent(getToken())}`)),
  companyDownloadUrl: (id, fmt = 'csv') => companyUrl(`/api/jobs/${id}/${fmt}?token=${encodeURIComponent(getToken())}`),

  // ── LinkedIn Post-engagers scraper (its OWN server; same Bearer auth + shared Core billing) ──
  // One post URL → reactor / commenter / reposter profile URLs, scraped in the user's
  // connected browser via the extension bridge. Same job API shape as Company/Apollo.
  postConfigured: () => Boolean(POST_BASE),
  postJobs: async () => {
    const d = await asJson('/api/jobs', { base: POST_BASE })
    return d && Array.isArray(d.jobs) ? d.jobs : []
  },
  postCreate: (payload) => postJson('/api/jobs', payload, { base: POST_BASE }),
  postStart: (id) => postJson(`/api/jobs/${id}/start`, undefined, { base: POST_BASE }),
  postStop: (id) => postJson(`/api/jobs/${id}/stop`, undefined, { base: POST_BASE }),
  postDelete: (id) => del(`/api/jobs/${id}`, { base: POST_BASE }),
  // The full job carries its own log tail — surface it as { logs } for the logs modal.
  postLogs: async (id) => {
    const j = await asJson(`/api/jobs/${encodeURIComponent(id)}`, { base: POST_BASE })
    return { logs: (j && j.logs) || [] }
  },
  postEvents: () => new EventSource(postUrl(`/api/events?token=${encodeURIComponent(getToken())}`)),
  postDownloadUrl: (id) => postUrl(`/api/jobs/${id}/csv?token=${encodeURIComponent(getToken())}`),

  // ── ZoomInfo scraper (its OWN server; same Bearer auth + shared Core billing) ──
  // A ZoomInfo Lite search URL → people/company rows, scraped in the user's connected
  // browser via the extension bridge. Same job API shape as the other scrapers.
  zoominfoConfigured: () => Boolean(ZOOMINFO_BASE),
  zoominfoJobs: async () => {
    const d = await asJson('/api/jobs', { base: ZOOMINFO_BASE })
    return d && Array.isArray(d.jobs) ? d.jobs : []
  },
  zoominfoCreate: (payload) => postJson('/api/jobs', payload, { base: ZOOMINFO_BASE }),
  zoominfoStart: (id) => postJson(`/api/jobs/${id}/start`, undefined, { base: ZOOMINFO_BASE }),
  zoominfoStop: (id) => postJson(`/api/jobs/${id}/stop`, undefined, { base: ZOOMINFO_BASE }),
  zoominfoDelete: (id) => del(`/api/jobs/${id}`, { base: ZOOMINFO_BASE }),
  zoominfoLogs: async (id) => {
    const j = await asJson(`/api/jobs/${encodeURIComponent(id)}`, { base: ZOOMINFO_BASE })
    return { logs: (j && j.logs) || [] }
  },
  zoominfoEvents: () => new EventSource(zoominfoUrl(`/api/events?token=${encodeURIComponent(getToken())}`)),
  zoominfoDownloadUrl: (id, fmt = 'csv') => zoominfoUrl(`/api/jobs/${id}/${fmt}?token=${encodeURIComponent(getToken())}`),

  // ── Domain Enricher (its OWN server; same Bearer auth + shared Core credit billing) ──
  // Upload a CSV of company domains → firmographics + decision-makers, enriched in the
  // user's connected browser via the bridge. Billed 2 credits per input domain. The CSV
  // rides as a `csv` text field; hard cap 10,000 domains/upload (enforced server-side too).
  domainConfigured: () => Boolean(DOMAIN_BASE),
  domainJobs: async () => {
    const d = await asJson('/api/jobs', { base: DOMAIN_BASE })
    return d && Array.isArray(d.jobs) ? d.jobs : []
  },
  // Preflight the upload: detected columns + domain count + whether it's over the cap.
  domainValidate: (csv) => postJson('/api/validate', { csv }, { base: DOMAIN_BASE }),
  domainCreate: (payload) => postJson('/api/jobs', payload, { base: DOMAIN_BASE }),
  domainStart: (id) => postJson(`/api/jobs/${id}/start`, undefined, { base: DOMAIN_BASE }),
  domainStop: (id) => postJson(`/api/jobs/${id}/stop`, undefined, { base: DOMAIN_BASE }),
  domainDelete: (id) => del(`/api/jobs/${id}`, { base: DOMAIN_BASE }),
  domainLogs: async (id) => {
    const j = await asJson(`/api/jobs/${encodeURIComponent(id)}`, { base: DOMAIN_BASE })
    return { logs: (j && j.logs) || [] }
  },
  domainEvents: () => new EventSource(domainUrl(`/api/events?token=${encodeURIComponent(getToken())}`)),
  domainDownloadUrl: (id) => domainUrl(`/api/jobs/${id}/csv?token=${encodeURIComponent(getToken())}`),

  // ── LinkedIn Search scraper (its OWN server; same Bearer auth + shared Core billing) ──
  // A LinkedIn People or Services search URL → rows (+ optional Lusha/ContactOut/SalesQL
  // enrichment), scraped in the user's connected browser via the bridge.
  lisearchConfigured: () => Boolean(LISEARCH_BASE),
  lisearchJobs: async () => {
    const d = await asJson('/api/jobs', { base: LISEARCH_BASE })
    return d && Array.isArray(d.jobs) ? d.jobs : []
  },
  lisearchCreate: (payload) => postJson('/api/jobs', payload, { base: LISEARCH_BASE }),
  lisearchStart: (id) => postJson(`/api/jobs/${id}/start`, undefined, { base: LISEARCH_BASE }),
  lisearchStop: (id) => postJson(`/api/jobs/${id}/stop`, undefined, { base: LISEARCH_BASE }),
  lisearchDelete: (id) => del(`/api/jobs/${id}`, { base: LISEARCH_BASE }),
  lisearchLogs: async (id) => {
    const j = await asJson(`/api/jobs/${encodeURIComponent(id)}`, { base: LISEARCH_BASE })
    return { logs: (j && j.logs) || [] }
  },
  lisearchEvents: () => new EventSource(lisearchUrl(`/api/events?token=${encodeURIComponent(getToken())}`)),
  lisearchDownloadUrl: (id) => lisearchUrl(`/api/jobs/${id}/csv?token=${encodeURIComponent(getToken())}`),
}

// ─────────────────────────────────────────────────────────────────────────────
//  Admin client — a SEPARATE auth scheme from the user app: every call carries
//  an X-Admin-Password header (matched against ADMIN_PASSWORD on the server),
//  not the user Bearer token. The password is held in memory (set by the Admin
//  page from sessionStorage), never sent anywhere but this header.
// ─────────────────────────────────────────────────────────────────────────────
let adminPw = ''
export const setAdminPassword = (pw) => { adminPw = pw || '' }

// Admin endpoints live on Core too (centralized user management).
async function adminReq(path, opts = {}) {
  const headers = { ...(opts.headers || {}), 'X-Admin-Password': adminPw }
  const res = await fetch(coreUrl(path), { ...opts, headers })
  let data = null
  try { data = await res.json() } catch { /* empty body */ }
  if (res.status === 403) throw new Error((data && data.error) || 'Wrong admin password')
  if (!res.ok) throw new Error((data && data.error) || `Request failed (${res.status})`)
  return data
}

const adminPost = (path, body) =>
  adminReq(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body || {}),
  })

export const admin = {
  setPassword: setAdminPassword,
  listUsers: () => adminReq('/api/auth/users'),
  setDisabled: (id, disabled) => adminPost(`/api/auth/users/${encodeURIComponent(id)}/disable`, { disabled }),
  setCredits: (id, credits) => adminPost(`/api/auth/users/${encodeURIComponent(id)}/credits`, { credits }),
  // ADD prepaid scrape credits (the $3 / 10,000 pack grant). `add` increments the balance.
  grantScrapeCredits: (id, add) => adminPost(`/api/auth/users/${encodeURIComponent(id)}/scrape-credits`, { add }),
  // Set the user's scraper concurrency cap (jobs at once, all scrapers). Default 1; raise per plan.
  setConcurrency: (id, limit) => adminPost(`/api/auth/users/${encodeURIComponent(id)}/concurrency`, { limit }),
  remove: (id) => adminReq(`/api/auth/users/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  // Proxy pool health → { total, alive, owned, idle, paidActive, shortage }.
  proxyStatus: () => adminReq('/api/proxy/status'),
  // End-to-end proxy self-test (acquire → prove egress IP → release) → { proxyId, exitIp, routed }.
  proxySelfTest: (userId) => adminReq('/api/proxy/self-test' + (userId ? `?userId=${encodeURIComponent(userId)}` : '')),
}
