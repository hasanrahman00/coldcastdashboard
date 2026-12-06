import {
  createContext,
  useContext,
  useEffect,
  useState,
  useCallback,
  useMemo,
  useRef,
} from 'react'
import { api, AuthError, SCRAPER_HOSTS } from '../lib/api.js'
import { subscribeLocalExtension } from '../lib/extBridge.js'
import { useToast } from './ToastProvider.jsx'

// ─────────────────────────────────────────────────────────────────────────────
//  AppStore — the authenticated app's shared state:
//    • me           : { user, expiresAt, secondsLeft }  (+ live countdown)
//    • jobs         : kept live by an SSE stream (init / job:update / job:delete)
//    • profiles     : polled every 8s (extension/LinkedIn connection status)
//    • uiConfig     : { hideLogs, hideSettings }
//  …plus action wrappers that funnel every 401 to a single logout path.
// ─────────────────────────────────────────────────────────────────────────────

const AppCtx = createContext(null)
export const useApp = () => useContext(AppCtx)

// Enrich job statuses that count as FINISHED (stop polling, release the Run lock).
// NOTE: the enricher writes meta status 'pause' / 'stop' (present tense) for a
// credit halt / user stop — include both those and the past-tense forms.
const ENRICH_TERMINAL = ['done', 'completed', 'failed', 'error', 'stop', 'stopped', 'pause', 'paused', 'cancelled']
// In-flight enrich statuses — while one holds, this job's scrape Run is disabled.
// NOTE: the enricher reports the running status as 'run' (not 'running'); both are
// listed so the live panel matches whatever the engine sends.
export const ENRICH_ACTIVE = ['uploading', 'queued', 'queueing', 'run', 'running', 'processing', 'started', 'stopping', 'pausing']

// Verify job lifecycle (the verifier engine emits queued|running|done|failed|stopped).
export const VERIFY_ACTIVE = ['uploading', 'queued', 'running', 'stopping']
const VERIFY_TERMINAL = ['done', 'failed', 'error', 'stopped', 'cancelled']

// Persist each verify UPLOAD (keyed by its verifyJobId) per-user, so a reload restores
// the live progress + finished counts. Same per-user isolation as the enrich uploads.
const VERIFY_PERSIST_FIELDS = ['status', 'verifyJobId', 'fileName', 'createdAt', 'total', 'done', 'statusCounts', 'creditsUsed', 'hasResults', 'error']
const verifyKey = (uid) => 'vk_verify_uploads:' + (uid || 'anon')
function readVerifyState(uid) {
  try { return JSON.parse(localStorage.getItem(verifyKey(uid)) || '{}') || {} } catch { return {} }
}
function persistVerifyState(uid, map) {
  try {
    const out = {}
    for (const [jid, e] of Object.entries(map || {})) {
      if (!e || !e.status || e.status === 'idle') continue
      const slim = {}
      for (const f of VERIFY_PERSIST_FIELDS) if (e[f] !== undefined) slim[f] = e[f]
      out[jid] = slim
    }
    localStorage.setItem(verifyKey(uid), JSON.stringify(out))
  } catch { /* quota */ }
}

// Persist scrapeJobId → enrichJobId so a page reload RESUMES the live enrich view
// (and prevents an accidental double-charge re-run of an already-running job).
// Persist a compact snapshot of every Waterfall enrich UPLOAD (keyed by its enrichJobId)
// so a browser reload restores the live "Enriching…" progress AND the finished result.
// Written on every state change, hydrated by the useState initializer + resume effect.
const ENRICH_PERSIST_FIELDS = ['status', 'enrichJobId', 'fileName', 'createdAt', 'total', 'done', 'valid', 'creditsUsed', 'haltReason', 'completedAt', 'error']
// SCOPE the persisted enrich jobs PER USER. localStorage is browser-global, so without a
// per-user key a different account logging in on the same browser would see the previous
// user's jobs. (The data itself is already safe — Core's download endpoint is ownership-
// checked — but the list must not show another account's jobs.)
const enrichKey = (uid) => 'vk_enrich_uploads:' + (uid || 'anon')
function readEnrichState(uid) {
  try { return JSON.parse(localStorage.getItem(enrichKey(uid)) || '{}') || {} } catch { return {} }
}
function persistEnrichState(uid, map) {
  try {
    const out = {}
    for (const [jid, e] of Object.entries(map || {})) {
      if (!e || !e.status || e.status === 'idle') continue
      const slim = {}
      for (const f of ENRICH_PERSIST_FIELDS) if (e[f] !== undefined) slim[f] = e[f]
      out[jid] = slim
    }
    localStorage.setItem(enrichKey(uid), JSON.stringify(out))
  } catch { /* quota */ }
}

// ── Per-user job-list cache (instant first-frame render on reload) ──────────────
// The dashboard talks to up to 5 separate backends, each a cold cross-region TLS
// handshake on reload — so every job grid sat EMPTY until its own SSE/poll arrived
// over that slow path. Cache each scraper's last-known list under a PER-USER key
// (localStorage is browser-global) and hydrate it in the useState initializer: the
// grid paints from the FIRST frame, then the live SSE/poll REPLACES it with the
// authoritative data. Same per-user isolation as the enrich uploads above — a
// different account signing in on this browser never sees the previous user's jobs.
// Slimmed (no logs/results) + capped so the snapshot can't approach the storage quota.
const JOBS_CACHE_MAX = 60
const jobsKey = (uid, scraper) => `vk_jobs:${scraper}:${uid || 'anon'}`
const slimJob = (j) => {
  if (!j || typeof j !== 'object') return j
  const { logs, results, ...rest } = j // drop the heavy arrays — cards don't read them
  return rest
}
function readJobsCache(uid, scraper) {
  try {
    const a = JSON.parse(localStorage.getItem(jobsKey(uid, scraper)) || '[]')
    return Array.isArray(a) ? a : []
  } catch { return [] }
}
function writeJobsCache(uid, scraper, list) {
  try {
    const slim = (Array.isArray(list) ? list : []).slice(0, JOBS_CACHE_MAX).map(slimJob)
    localStorage.setItem(jobsKey(uid, scraper), JSON.stringify(slim))
  } catch { /* quota — skip; the live stream still populates the grid */ }
}

export function AppProvider({ initialMe, onLogout, children }) {
  const toast = useToast()
  const [me, setMe] = useState(initialMe)
  // Stable per-user id used to namespace this account's enrich jobs in localStorage.
  const uid = me?.user?.id || initialMe?.user?.id || ''
  // Hydrate each grid from THIS user's cached snapshot so a reload renders instantly;
  // the live SSE/poll below replaces it with authoritative data the moment it arrives.
  const [jobs, setJobs] = useState(() => readJobsCache(uid, 'salesnav'))
  const [apolloFreeJobs, setApolloFreeJobs] = useState(() => readJobsCache(uid, 'apollofree')) // Apollo FREE scraper jobs (its OWN server) — SSE slice below
  const [enricherJobs, setEnricherJobs] = useState(() => readJobsCache(uid, 'enricher')) // LinkedIn URL Enricher jobs (separate server) — polled below
  const [companyJobs, setCompanyJobs] = useState(() => readJobsCache(uid, 'company')) // Company scraper jobs (separate server) — SSE below
  const [postJobs, setPostJobs] = useState(() => readJobsCache(uid, 'post')) // LinkedIn post-engagers scraper (separate server) — SSE below
  const [zoominfoJobs, setZoomInfoJobs] = useState(() => readJobsCache(uid, 'zoominfo')) // ZoomInfo scraper (separate server) — SSE below
  const [domainJobs, setDomainJobs] = useState(() => readJobsCache(uid, 'domain')) // Domain enricher (separate server) — SSE below
  const [lisearchJobs, setLisearchJobs] = useState(() => readJobsCache(uid, 'lisearch')) // LinkedIn Search scraper (separate server) — SSE below
  const [profiles, setProfiles] = useState([])
  const [activeProfileId, setActiveProfileId] = useState(null)
  const [connectorOnline, setConnectorOnline] = useState(false)
  const [statusLoaded, setStatusLoaded] = useState(false) // first agentStatus poll returned (avoids flashing "different account" before profiles load)
  // This account's extension API keys (metadata from Core — never the raw keys). Each carries
  // its SHA-256 keyHash, compared with the hash the extension reports. null = not loaded yet.
  const [apiKeys, setApiKeys] = useState(null)
  const [apiKeysMax, setApiKeysMax] = useState(10)
  // The key created in THIS page view, kept in memory only so the setup guide / API keys page
  // can still show it for copying. Never persisted; gone on reload (by design).
  const [freshKey, setFreshKey] = useState(null) // { id, key }
  // Scrape wallet — prepaid credit model, read straight from Core (refreshCredits). Seed
  // from the login `me` snapshot so the header paints the right number with no zero-flash.
  const [usage, setUsage] = useState(() => {
    const s = initialMe?.user?.scrapeCredits ?? 0
    return { creditModel: true, remaining: s, limit: s, used: 0, resetsDaily: false }
  })
  const [credits, setCredits] = useState(() => initialMe?.user?.credits ?? 0) // pay-per-use wallet (enrich / verify / domain)
  const [uiConfig, setUiConfig] = useState({ hideLogs: false, hideSettings: false })
  // THIS browser's extension state, reported by the extension's dashboard
  // bridge. installed=false until a message arrives (extension missing OR a
  // pre-bridge version) — treat as "unknown", not "not installed".
  const [localExt, setLocalExt] = useState({
    installed: false, connected: false, hasKey: false,
    profileId: '', profileName: '', authError: '',
    serverStatus: {}, // { '<scraper host>': bool } — per-hub connection for THIS browser
    providers: null,  // { lusha, contactout, salesql, linkedin } login booleans; null until a modern ext reports it
  })
  // Per-scrape-job enrich state, keyed by job id. Kept OUT of the `jobs` array
  // because SSE replaces job objects wholesale on every job:update (which would
  // wipe it). The enricher has no SSE → we poll Core for live counts.
  // Hydrate the persisted upload snapshot in the initializer so a reload shows the right
  // state from the FIRST frame — active progress OR the finished result. The resume
  // effect (below) re-attaches live polls to any still-running upload.
  const [enrichUploads, setEnrichUploads] = useState(() => readEnrichState(uid))
  const enrichTimers = useRef({}) // enrichJobId -> setInterval handle
  const enrichErrs = useRef({})   // enrichJobId -> consecutive poll-error count

  // Email verifier — standalone CSV/XLSX uploads (keyed by verifyJobId). Same
  // upload → poll → download lifecycle as the enricher, but the result is a
  // per-email status list and billing is per email checked.
  const [verifyUploads, setVerifyUploads] = useState(() => readVerifyState(uid))
  const verifyTimers = useRef({}) // verifyJobId -> setInterval handle
  const verifyErrs = useRef({})   // verifyJobId -> consecutive poll-error count

  // Run an API call; a 401 anywhere → single logout. Other errors propagate so
  // the calling component can toast a useful message.
  const guarded = useCallback(
    async (fn) => {
      try {
        return await fn()
      } catch (e) {
        if (e instanceof AuthError) {
          onLogout()
          return undefined
        }
        throw e
      }
    },
    [onLogout],
  )

  // ── SSE: live Sales Nav jobs (+ poll fallback + revive-on-wake) ──────────
  // SSE gives instant updates, but an EventSource can silently die on laptop sleep,
  // a backgrounded tab, or a proxy idle-timeout WITHOUT a clean CLOSED event — which
  // used to freeze this grid until the user hard-refreshed. So we ALSO poll (gated on
  // visibility) and, on focus/visible, force a fresh fetch + revive the stream if it
  // isn't OPEN. Mirrors the Apollo/Company slices, which already poll.
  useEffect(() => {
    let es
    let closed = false
    let retry
    let backoff = 3000  // reconnect delay; grows on repeated failures, resets on a healthy stream
    let failures = 0    // consecutive SSE closes without a successful reopen

    const load = async () => {
      if (closed) return
      try {
        const list = await api.jobs()
        if (!closed && Array.isArray(list)) setJobs(list)
      } catch (e) {
        // An expired/invalid token surfaces here as an AuthError. An SSE 401 only
        // CLOSES the stream (no catchable error), so this paired load() is how we
        // detect a dead token — stop the reconnect loop and log out.
        if (e instanceof AuthError) { closed = true; clearTimeout(retry); onLogout(); return }
        /* else keep last-known; the SSE + next poll reconcile */
      }
    }

    const connect = () => {
      try { es = api.events() } catch { return }
      es.addEventListener('init', (ev) => {
        failures = 0; backoff = 3000  // healthy stream → reset the backoff
        try { setJobs(JSON.parse(ev.data) || []) } catch { /* ignore */ }
      })
      es.addEventListener('job:update', (ev) => {
        try {
          const d = JSON.parse(ev.data)
          setJobs((prev) => {
            const i = prev.findIndex((j) => j.id === d.id)
            if (i >= 0) {
              const next = prev.slice()
              next[i] = d
              return next
            }
            return [d, ...prev]
          })
        } catch { /* ignore */ }
      })
      es.addEventListener('job:delete', (ev) => {
        try {
          const { id } = JSON.parse(ev.data)
          setJobs((prev) => prev.filter((j) => j.id !== id))
        } catch { /* ignore */ }
      })
      // Reconnect once fully CLOSED (token rejected / server closed it). Transient
      // drops auto-reconnect; a silent stall is covered by the poll + visibility revive.
      // Exponential backoff (capped at 30s) so a persistently-failing endpoint isn't
      // hammered every 3s; after several straight failures the token is likely dead —
      // a load() confirms (AuthError → onLogout) and stops the loop.
      es.onerror = () => {
        if (es.readyState === EventSource.CLOSED && !closed) {
          clearTimeout(retry)
          if (++failures >= 4) load()
          retry = setTimeout(connect, backoff)
          backoff = Math.min(backoff * 2, 30000)
        }
      }
    }

    load()      // instant fresh list on mount, even before the SSE `init` lands
    connect()

    // Poll fallback — keeps the grid live even if the SSE silently stalls.
    const poll = setInterval(() => { if (!document.hidden) load() }, 8000)

    // Tab became visible/focused → refresh now AND revive the stream if it died while
    // hidden (the #1 "had to hard-refresh" cause: a slept/backgrounded tab's dead SSE).
    const onVisible = () => {
      if (document.hidden) return
      load()
      if (!es || es.readyState !== EventSource.OPEN) {
        try { if (es) es.close() } catch { /* ignore */ }
        connect()
      }
    }
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      closed = true
      clearTimeout(retry)
      clearInterval(poll)
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
      if (es) es.close()
    }
  }, [])

  // ── Apollo FREE scraper jobs (its OWN separate server) — same SSE + 5s poll shape ──
  const upsertApolloFreeJob = useCallback((job) => {
    if (!job || !job.id) return
    setApolloFreeJobs((prev) => {
      const i = prev.findIndex((j) => j.id === job.id)
      if (i === -1) return [job, ...prev]
      const next = prev.slice()
      next[i] = job
      return next
    })
  }, [])
  const removeApolloFreeJob = useCallback((id) => {
    setApolloFreeJobs((prev) => prev.filter((j) => j.id !== id))
  }, [])

  // Resilient live stream for Apollo-FREE — same hardened shape as the Sales Nav slice above:
  // reconnect with exponential backoff on a CLOSED stream, a paired load() that detects a dead
  // token (AuthError → onLogout, since an SSE 401 only closes silently), and a focus/visibility
  // revive so a slept/backgrounded tab's dead stream comes back instantly instead of freezing on
  // the 5s poll. Retry is applied ONLY to the read-only stream + jobs GET — never to mutations.
  useEffect(() => {
    if (!api.apolloFreeConfigured()) return
    let es
    let closed = false
    let retry
    let backoff = 3000
    let failures = 0

    const load = async () => {
      if (closed) return
      try {
        const list = await api.apolloFreeJobs()
        if (!closed && Array.isArray(list)) setApolloFreeJobs(list)
      } catch (e) {
        if (e instanceof AuthError) { closed = true; clearTimeout(retry); onLogout(); return }
        /* else keep last-known; the SSE + next poll reconcile */
      }
    }

    const connect = () => {
      try { es = api.apolloFreeEvents() } catch { return }
      es.addEventListener('init', (e) => {
        failures = 0; backoff = 3000   // healthy stream → reset the backoff
        try { const d = JSON.parse(e.data); setApolloFreeJobs(Array.isArray(d) ? d : []) } catch {}
      })
      es.addEventListener('job:update', (e) => {
        try { upsertApolloFreeJob(JSON.parse(e.data)) } catch {}
      })
      es.addEventListener('job:delete', (e) => {
        try { const { id } = JSON.parse(e.data); setApolloFreeJobs((p) => p.filter((j) => j.id !== id)) } catch {}
      })
      es.onerror = () => {
        if (es.readyState === EventSource.CLOSED && !closed) {
          clearTimeout(retry)
          if (++failures >= 4) load()   // several straight closes → confirm the token (AuthError → logout)
          retry = setTimeout(connect, backoff)
          backoff = Math.min(backoff * 2, 30000)
        }
      }
    }

    load()
    connect()
    const poll = setInterval(() => { if (!document.hidden) load() }, 5000)
    const onVisible = () => {
      if (document.hidden) return
      load()
      if (!es || es.readyState !== EventSource.OPEN) { try { if (es) es.close() } catch {} connect() }
    }
    window.addEventListener('focus', onVisible)
    document.addEventListener('visibilitychange', onVisible)

    return () => {
      closed = true
      clearTimeout(retry)
      clearInterval(poll)
      window.removeEventListener('focus', onVisible)
      document.removeEventListener('visibilitychange', onVisible)
      try { es?.close() } catch {}
    }
  }, [upsertApolloFreeJob])

  // ── LinkedIn URL Enricher jobs (its OWN server) — polled for the GLOBAL counters ──
  // No global SSE (its stream is per-job), so a light 6s poll keeps the header's
  // Total/Running live from any tab. No-op when the enricher server isn't configured.
  useEffect(() => {
    if (!api.enricherConfigured()) return
    let alive = true
    const load = async () => {
      try {
        const list = await api.enricherJobs()
        if (alive) setEnricherJobs(Array.isArray(list) ? list : [])
      } catch {
        /* keep last-known */
      }
    }
    load()
    const poll = setInterval(() => { if (!document.hidden) load() }, 6000)
    return () => { alive = false; clearInterval(poll) }
  }, [])

  // ── Company scraper jobs (its OWN server) — live for the tab + GLOBAL counters ──
  // Same shape as the Apollo slice (global SSE + 5s poll); the Company tab reads this
  // shared store. No-op when the Company server isn't configured.
  const upsertCompanyJob = useCallback((job) => {
    if (!job || !job.id) return
    setCompanyJobs((prev) => {
      const i = prev.findIndex((j) => j.id === job.id)
      if (i === -1) return [job, ...prev]
      const next = prev.slice()
      next[i] = job
      return next
    })
  }, [])
  const removeCompanyJob = useCallback((id) => {
    setCompanyJobs((prev) => prev.filter((j) => j.id !== id))
  }, [])

  useEffect(() => {
    if (!api.companyConfigured()) return
    let alive = true
    let es
    const load = async () => {
      try {
        const list = await api.companyJobs()
        if (alive) setCompanyJobs(Array.isArray(list) ? list : [])
      } catch {
        /* keep last-known; the 5s poll reconciles */
      }
    }
    load()
    try {
      es = api.companyEvents()
      es.addEventListener('init', (e) => {
        try { const d = JSON.parse(e.data); if (alive) setCompanyJobs(Array.isArray(d) ? d : []) } catch {}
      })
      es.addEventListener('job:update', (e) => {
        try { upsertCompanyJob(JSON.parse(e.data)) } catch {}
      })
      es.addEventListener('job:delete', (e) => {
        try { const { id } = JSON.parse(e.data); if (alive) setCompanyJobs((p) => p.filter((j) => j.id !== id)) } catch {}
      })
    } catch {
      /* EventSource unavailable → poll only */
    }
    const poll = setInterval(() => { if (!document.hidden) load() }, 5000)
    return () => { alive = false; clearInterval(poll); try { es?.close() } catch {} }
  }, [upsertCompanyJob])

  // ── LinkedIn Post-engagers scraper jobs (its OWN server) — live for the tab + counters ──
  // Same shape as the Company slice (global SSE + 5s poll); the Post tab reads this
  // shared store. No-op when the Post scraper server isn't configured.
  const upsertPostJob = useCallback((job) => {
    if (!job || !job.id) return
    setPostJobs((prev) => {
      const i = prev.findIndex((j) => j.id === job.id)
      if (i === -1) return [job, ...prev]
      const next = prev.slice()
      next[i] = job
      return next
    })
  }, [])
  const removePostJob = useCallback((id) => {
    setPostJobs((prev) => prev.filter((j) => j.id !== id))
  }, [])

  useEffect(() => {
    if (!api.postConfigured()) return
    let alive = true
    let es
    const load = async () => {
      try {
        const list = await api.postJobs()
        if (alive) setPostJobs(Array.isArray(list) ? list : [])
      } catch { /* keep last-known; the 5s poll reconciles */ }
    }
    load()
    try {
      es = api.postEvents()
      es.addEventListener('init', (e) => {
        try { const d = JSON.parse(e.data); if (alive) setPostJobs(Array.isArray(d) ? d : []) } catch {}
      })
      es.addEventListener('job:update', (e) => { try { upsertPostJob(JSON.parse(e.data)) } catch {} })
      es.addEventListener('job:delete', (e) => {
        try { const { id } = JSON.parse(e.data); if (alive) setPostJobs((p) => p.filter((j) => j.id !== id)) } catch {}
      })
    } catch { /* EventSource unavailable → poll only */ }
    const poll = setInterval(() => { if (!document.hidden) load() }, 5000)
    return () => { alive = false; clearInterval(poll); try { es?.close() } catch {} }
  }, [upsertPostJob])

  // ── ZoomInfo scraper jobs (its OWN server) — live for the tab + counters ──
  const upsertZoomInfoJob = useCallback((job) => {
    if (!job || !job.id) return
    setZoomInfoJobs((prev) => {
      const i = prev.findIndex((j) => j.id === job.id)
      if (i === -1) return [job, ...prev]
      const next = prev.slice()
      next[i] = job
      return next
    })
  }, [])
  const removeZoomInfoJob = useCallback((id) => {
    setZoomInfoJobs((prev) => prev.filter((j) => j.id !== id))
  }, [])

  useEffect(() => {
    if (!api.zoominfoConfigured()) return
    let alive = true
    let es
    const load = async () => {
      try {
        const list = await api.zoominfoJobs()
        if (alive) setZoomInfoJobs(Array.isArray(list) ? list : [])
      } catch { /* keep last-known; the 5s poll reconciles */ }
    }
    load()
    try {
      es = api.zoominfoEvents()
      es.addEventListener('init', (e) => {
        try { const d = JSON.parse(e.data); if (alive) setZoomInfoJobs(Array.isArray(d) ? d : []) } catch {}
      })
      es.addEventListener('job:update', (e) => { try { upsertZoomInfoJob(JSON.parse(e.data)) } catch {} })
      es.addEventListener('job:delete', (e) => {
        try { const { id } = JSON.parse(e.data); if (alive) setZoomInfoJobs((p) => p.filter((j) => j.id !== id)) } catch {}
      })
    } catch { /* EventSource unavailable → poll only */ }
    const poll = setInterval(() => { if (!document.hidden) load() }, 5000)
    return () => { alive = false; clearInterval(poll); try { es?.close() } catch {} }
  }, [upsertZoomInfoJob])

  // ── Domain enricher jobs (its OWN server) — live for the tab + counters ──
  const upsertDomainJob = useCallback((job) => {
    if (!job || !job.id) return
    setDomainJobs((prev) => {
      const i = prev.findIndex((j) => j.id === job.id)
      if (i === -1) return [job, ...prev]
      const next = prev.slice()
      next[i] = job
      return next
    })
  }, [])
  const removeDomainJob = useCallback((id) => {
    setDomainJobs((prev) => prev.filter((j) => j.id !== id))
  }, [])

  useEffect(() => {
    if (!api.domainConfigured()) return
    let alive = true
    let es
    const load = async () => {
      try {
        const list = await api.domainJobs()
        if (alive) setDomainJobs(Array.isArray(list) ? list : [])
      } catch { /* keep last-known; the 5s poll reconciles */ }
    }
    load()
    try {
      es = api.domainEvents()
      es.addEventListener('init', (e) => {
        try { const d = JSON.parse(e.data); if (alive) setDomainJobs(Array.isArray(d) ? d : []) } catch {}
      })
      es.addEventListener('job:update', (e) => { try { upsertDomainJob(JSON.parse(e.data)) } catch {} })
      es.addEventListener('job:delete', (e) => {
        try { const { id } = JSON.parse(e.data); if (alive) setDomainJobs((p) => p.filter((j) => j.id !== id)) } catch {}
      })
    } catch { /* EventSource unavailable → poll only */ }
    const poll = setInterval(() => { if (!document.hidden) load() }, 5000)
    return () => { alive = false; clearInterval(poll); try { es?.close() } catch {} }
  }, [upsertDomainJob])

  // ── LinkedIn Search scraper jobs (its OWN server) — live for the tab + counters ──
  const upsertLisearchJob = useCallback((job) => {
    if (!job || !job.id) return
    setLisearchJobs((prev) => {
      const i = prev.findIndex((j) => j.id === job.id)
      if (i === -1) return [job, ...prev]
      const next = prev.slice()
      next[i] = job
      return next
    })
  }, [])
  const removeLisearchJob = useCallback((id) => {
    setLisearchJobs((prev) => prev.filter((j) => j.id !== id))
  }, [])

  useEffect(() => {
    if (!api.lisearchConfigured()) return
    let alive = true
    let es
    const load = async () => {
      try {
        const list = await api.lisearchJobs()
        if (alive) setLisearchJobs(Array.isArray(list) ? list : [])
      } catch { /* keep last-known; the 5s poll reconciles */ }
    }
    load()
    let retry
    const connect = () => {
      try {
        es = api.lisearchEvents()
        es.addEventListener('init', (e) => {
          try { const d = JSON.parse(e.data); if (alive) setLisearchJobs(Array.isArray(d) ? d : []) } catch {}
        })
        es.addEventListener('job:update', (e) => { try { upsertLisearchJob(JSON.parse(e.data)) } catch {} })
        es.addEventListener('job:delete', (e) => {
          try { const { id } = JSON.parse(e.data); if (alive) setLisearchJobs((p) => p.filter((j) => j.id !== id)) } catch {}
        })
        // Revive the stream if it fully closes (token rejected / server closed / slept tab).
        es.onerror = () => { if (es.readyState === EventSource.CLOSED && alive) { clearTimeout(retry); retry = setTimeout(connect, 3000) } }
      } catch { /* EventSource unavailable → poll only */ }
    }
    connect()
    const poll = setInterval(() => { if (!document.hidden) load() }, 5000)
    return () => { alive = false; clearTimeout(retry); clearInterval(poll); try { es?.close() } catch {} }
  }, [upsertLisearchJob])

  // ── profiles + extension status (poll, focus-refresh) ──────────────────
  const refreshProfiles = useCallback(async () => {
    try {
      const d = await api.agentStatus()
      // Dedup by id: Core can return the SAME profileId more than once (a duplicate
      // profile doc gets created when the extension registers the same fresh
      // profileId across several hub sockets at once / re-registers). Collapse them
      // to one row per id so the list doesn't show the same browser many times; if
      // any duplicate is online, the kept row is online.
      const rawProfiles = Array.isArray(d.profiles) ? d.profiles : []
      const byId = new Map()
      for (const p of rawProfiles) {
        if (!p || !p.id) continue
        const ex = byId.get(p.id)
        if (ex) { if (p.online) ex.online = true }
        else byId.set(p.id, { ...p })
      }
      setProfiles([...byId.values()])
      setActiveProfileId(d.activeProfileId || null)
      setConnectorOnline(!!d.connectorOnline)
      setStatusLoaded(true)
      // NOTE: neither the scrape meter NOR credits come from agentStatus anymore.
      // BOTH balances are read straight from Core (refreshCredits → /api/credits/balance),
      // so the header no longer depends on a scraper being up + Core-wired, and can't
      // flicker between a scraper's lagging value and Core's live wallet.
    } catch (e) {
      if (e instanceof AuthError) onLogout()
      // network blip → keep last-known cache
    }
  }, [onLogout])

  useEffect(() => {
    refreshProfiles()
    const poll = setInterval(() => {
      if (!document.hidden) refreshProfiles()
    }, 8000)
    const onFocus = () => {
      if (!document.hidden) refreshProfiles()
    }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      clearInterval(poll)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [refreshProfiles])

  // ── credit wallet (poll Core's LIVE balance) ───────────────────────────
  // The credit pill's single source of truth: Core's liveBalance = persisted −
  // in-flight usage. Always the REMAINING amount, updated in real time as enrich/
  // verify debits it. (The per-job enrich poller also calls setCredits during a run.)
  const refreshCredits = useCallback(async () => {
    try {
      const d = await api.creditsBalance()
      if (d && typeof d.credits === 'number') setCredits(d.credits)
      // Scrape balance comes STRAIGHT from Core now (like email credits) — no longer
      // relayed through the Sales Nav /api/agent/status. Prepaid credit model: the
      // wallet IS the balance (1 credit = 1 scrape unit), so limit==remaining, used=0.
      if (d && typeof d.scrapeCredits === 'number') {
        setUsage({ creditModel: true, remaining: d.scrapeCredits, limit: d.scrapeCredits, used: 0, resetsDaily: false })
      }
    } catch (e) {
      if (e instanceof AuthError) onLogout()
    }
  }, [onLogout])

  useEffect(() => {
    refreshCredits()
    const poll = setInterval(() => { if (!document.hidden) refreshCredits() }, 8000)
    const onFocus = () => { if (!document.hidden) refreshCredits() }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      clearInterval(poll)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [refreshCredits])

  // ── account status (poll Core's LIVE /api/auth/me) ─────────────────────
  // `me` carries the plan / expiry / limits and is set once at LOGIN. When an admin RENEWS a
  // user (extends expiry, bumps the plan / daily limit) the change lives in Core, but the
  // dashboard's cached `me` stayed stale until a logout + re-login. Poll /me (+ refresh on
  // focus/visible, the key trigger when the user returns to the tab after being renewed) so the
  // new status shows up live — no re-login. api.me() recomputes secondsLeft from the fresh
  // expiresAt, so the countdown re-syncs (and jumps back up on a renewal). guarded → a real 401
  // logs out; a transient network error is swallowed so the poll survives.
  const refreshMe = useCallback(async () => {
    const d = await guarded(() => api.me())
    if (d) {
      setMe((m) => ({ ...(m || {}), ...d }))
      // publicView already carries the scrape wallet, so keep the header's scrape meter
      // fresh from Core here too — no dependency on /api/credits/balance being redeployed
      // or on any scraper's agentStatus.
      const s = d?.user?.scrapeCredits
      if (typeof s === 'number') setUsage({ creditModel: true, remaining: s, limit: s, used: 0, resetsDaily: false })
    }
    return d
  }, [guarded])

  useEffect(() => {
    refreshMe().catch(() => {})   // also freshens on every mount/reload (initialMe can be a stale cache)
    const poll = setInterval(() => { if (!document.hidden) refreshMe().catch(() => {}) }, 15000)
    const onFocus = () => { if (!document.hidden) refreshMe().catch(() => {}) }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      clearInterval(poll)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, [refreshMe])

  // ── Live meters off the SSE stream (no hard refresh) ─────────────────────
  // The credit wallet + scrape-usage meters are otherwise poll-only (every 8s), so
  // they lag behind a running job's debits. Each scraper's SSE `job:update` mutates
  // its jobs array the instant the server reports progress/billing — so we watch
  // those arrays and, while a job is active, refresh the meters right after the
  // change (debounced 1.2s to coalesce a burst of row-progress events). Credits +
  // usage now tick live as a job runs, without a reload — and stay quiet when idle
  // (the 8s poll covers that) so Core isn't hammered.
  useEffect(() => {
    const active = [jobs, apolloFreeJobs, companyJobs, postJobs, zoominfoJobs, domainJobs, lisearchJobs, enricherJobs]
      .some((list) => (list || []).some((j) => j && (j.status === 'running' || j.status === 'queued')))
    if (!active) return
    const t = setTimeout(() => {
      if (document.hidden) return
      refreshCredits()
      refreshProfiles()
    }, 1200)
    return () => clearTimeout(t)
  }, [jobs, apolloFreeJobs, companyJobs, postJobs, zoominfoJobs, domainJobs, lisearchJobs, enricherJobs, refreshCredits, refreshProfiles])

  // ── Default the active-profile radio to THIS BROWSER ───────────────────
  // The profile connected through the dashboard's own browser (localExt) is the
  // one the user is sitting in — the sensible default to scrape with. Once it's
  // known + present in the list, select + PERSIST it (so the 8s poll doesn't
  // flicker it back). One-shot per load; a manual radio change afterward sticks.
  const autoSelectedLocalRef = useRef(false)
  useEffect(() => {
    if (autoSelectedLocalRef.current) return
    const localId = localExt.profileId
    if (!localId || !profiles.some((p) => p.id === localId)) return
    autoSelectedLocalRef.current = true
    if (activeProfileId !== localId) {
      setActiveProfileId(localId)
      api.activateProfile(localId).catch(() => {})
    }
  }, [localExt.profileId, profiles, activeProfileId])

  // ── Refresh on live extension state ────────────────────────────────────
  // The extension's dashboard bridge pushes a live `state` message whenever it
  // connects, disconnects, or switches profile. Refetch the account profile
  // list on those transitions so the connection (and the THIS-BROWSER radio)
  // updates immediately instead of waiting for the 8s poll. Keyed on the
  // primitive flags, so identical repeat messages don't trigger a refetch.
  useEffect(() => {
    refreshProfiles()
  }, [localExt.connected, localExt.profileId, refreshProfiles])

  // ── ui-config (logs/settings visibility) ───────────────────────────────
  useEffect(() => {
    api.uiConfig().then(setUiConfig).catch(() => {})
  }, [])

  // ── THIS browser's extension (dashboard bridge messages) ───────────────
  useEffect(() => subscribeLocalExtension(setLocalExt), [])

  // ── This account's API keys — for the API keys page, the setup guide, and to detect an
  //    extension signed in under a DIFFERENT account (its reported key hash won't be one of
  //    ours). Refetched when the extension's key changes so a just-pasted key is recognised. ──
  const refreshKeys = useCallback(async () => {
    const d = await guarded(() => api.listKeys())
    if (d && Array.isArray(d.keys)) {
      setApiKeys(d.keys)
      if (d.max) setApiKeysMax(d.max)
    }
    return d
  }, [guarded])
  useEffect(() => {
    refreshKeys().catch(() => {})
  }, [refreshKeys, localExt.keyHash])

  // ── session countdown (decrement once per second) ──────────────────────
  useEffect(() => {
    const t = setInterval(() => {
      setMe((m) =>
        // secondsLeft === null means time-expiry is disabled server-side (pure pay-as-you-go) —
        // preserve null so the countdown never manufactures a 0 that reads as "expired".
        m ? { ...m, secondsLeft: m.secondsLeft == null ? null : Math.max(0, m.secondsLeft - 1) } : m,
      )
    }, 1000)
    return () => clearInterval(t)
  }, [])

  // Account expired → DON'T log out. The dashboard stays usable READ-ONLY; every product
  // action is disabled via the derived `expired` flag + the top-nav "Expired" pill, and the
  // server blocks running regardless. (Genuine token invalidation is still handled by
  // guarded() → AuthError → onLogout on a real 401.) Toast the expiry once, non-blocking.
  const expiredToasted = useRef(false)
  useEffect(() => {
    if (me && (me.user?.expired || me.secondsLeft === 0)) {
      if (!expiredToasted.current) {
        expiredToasted.current = true
        toast('Account expired — you can still view your data. Renew to run jobs.', 'err')
      }
    } else {
      expiredToasted.current = false
    }
  }, [me, toast])

  // ── Waterfall Email Enricher — standalone CSV uploads (keyed by enrichJobId) ──
  // Upload a file → POST to /api/enrich/start → poll live → download the result. No
  // scrape job and no merge: the user downloads the enriched file. The engine halts at
  // the credit budget, so credits charged == valid emails in the result. Persisted +
  // resumed across reloads so a running job's live panel survives a refresh.
  const patchEnrich = useCallback((id, patch) => {
    setEnrichUploads((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...patch } }))
  }, [])

  const stopEnrichPoll = useCallback((id) => {
    const t = enrichTimers.current[id]
    if (t) { clearInterval(t); delete enrichTimers.current[id] }
    delete enrichErrs.current[id]
  }, [])

  // Delete an upload: stop polling, drop it locally, and delete it server-side (ownership-
  // checked in Core) so it's gone everywhere — not just hidden in this browser.
  const removeEnrichUpload = useCallback(async (id) => {
    stopEnrichPoll(id)
    setEnrichUploads((prev) => { const n = { ...prev }; delete n[id]; return n })
    try { await api.enrichDelete(id) }
    catch (e) { if (e instanceof AuthError) onLogout() /* else best-effort — a reload reconciles from the server */ }
  }, [stopEnrichPoll, onLogout])

  // One status poll for a standalone enrich job (keyed by its own enrichJobId). Maps the
  // enricher's fields → live counts and stops on a terminal status.
  const pollEnrichOnce = useCallback(async (id) => {
    try {
      const s = await api.enrichStatus(id)
      enrichErrs.current[id] = 0
      const total = s.totals?.totalRows ?? s.progress?.totalContacts ?? 0
      const done = s.progress?.processedContacts ?? s.resultCount ?? 0
      const validCount = s.progress?.statusCounts?.valid
      const status = String(s.status || 'running').toLowerCase()
      const terminal = ENRICH_TERMINAL.includes(status) || !!s.completedAt
      patchEnrich(id, {
        status, total, done,
        valid: typeof validCount === 'number' ? validCount
          : (typeof s.resultCount === 'number' ? s.resultCount : null),
        creditsUsed: typeof s.creditsUsed === 'number' ? s.creditsUsed : 0,
        haltReason: s.haltReason || null,
        completedAt: s.completedAt || null,
      })
      // s.balance = Core's live balance, computed fresh each poll → keeps the pill ticking
      // down in real time as valids resolve (no flicker; matches refreshCredits).
      const bal = typeof s.balance === 'number' ? s.balance
        : (typeof s.creditsRemaining === 'number' ? s.creditsRemaining : null)
      if (bal != null) setCredits(bal)
      if (terminal) stopEnrichPoll(id)
    } catch (e) {
      if (e instanceof AuthError) { stopEnrichPoll(id); onLogout(); return }
      const n = (enrichErrs.current[id] = (enrichErrs.current[id] || 0) + 1)
      if (n >= 4) { // ~10s of failures → the enrich job is gone/unreachable
        stopEnrichPoll(id)
        patchEnrich(id, { status: 'error', error: e.message || 'Lost the enrich job' })
      }
    }
  }, [patchEnrich, stopEnrichPoll, onLogout])

  const startEnrichPoll = useCallback((id) => {
    stopEnrichPoll(id)
    pollEnrichOnce(id)
    enrichTimers.current[id] = setInterval(() => {
      if (!document.hidden) pollEnrichOnce(id)
    }, 2500)
  }, [stopEnrichPoll, pollEnrichOnce])

  // Start enriching an UPLOADED file: POST to Core → track by the new enrich job id →
  // poll for live counts. Returns the start response. Throws for the caller to toast.
  const startEnrich = useCallback(async (file) => {
    try {
      const r = await api.enrichStart(file)
      const id = r && r.jobId
      if (!id) throw new Error('Enricher did not return a job id')
      patchEnrich(id, {
        enrichJobId: id, fileName: file?.name || 'upload.csv', createdAt: Date.now(),
        status: 'queued', total: 0, done: 0, valid: null, creditsUsed: 0,
        error: null, haltReason: null, completedAt: null,
      })
      if (typeof r.balance === 'number') setCredits(r.balance)
      startEnrichPoll(id)
      return r
    } catch (e) {
      if (e instanceof AuthError) { onLogout(); return undefined }
      throw e
    }
  }, [patchEnrich, startEnrichPoll, onLogout])

  // Persist the upload snapshot on every change so a reload restores it verbatim.
  useEffect(() => { persistEnrichState(uid, enrichUploads) }, [uid, enrichUploads])

  // Persist each scraper's live job list to THIS user's cache so the next reload paints
  // the grids instantly (see readJobsCache). Each effect rewrites only when its own list
  // changes; the live SSE/poll stays the source of truth — this is just the warm snapshot.
  useEffect(() => { writeJobsCache(uid, 'salesnav', jobs) }, [uid, jobs])
  useEffect(() => { writeJobsCache(uid, 'apollofree', apolloFreeJobs) }, [uid, apolloFreeJobs])
  useEffect(() => { writeJobsCache(uid, 'enricher', enricherJobs) }, [uid, enricherJobs])
  useEffect(() => { writeJobsCache(uid, 'company', companyJobs) }, [uid, companyJobs])
  useEffect(() => { writeJobsCache(uid, 'post', postJobs) }, [uid, postJobs])
  useEffect(() => { writeJobsCache(uid, 'zoominfo', zoominfoJobs) }, [uid, zoominfoJobs])
  useEffect(() => { writeJobsCache(uid, 'domain', domainJobs) }, [uid, domainJobs])
  useEffect(() => { writeJobsCache(uid, 'lisearch', lisearchJobs) }, [uid, lisearchJobs])

  // On mount: load THIS user's jobs from the server (authoritative + cross-device), replace
  // the localStorage cache, and re-attach a live poll to any still-running one. The
  // useState init already rendered the cached snapshot instantly; this refreshes it. On a
  // fetch failure we keep the cache (graceful offline).
  useEffect(() => {
    let cancelled = false
    api.enrichList()
      .then((res) => {
        if (cancelled || !res || !Array.isArray(res.jobs)) return
        const map = {}
        for (const j of res.jobs) if (j && j.enrichJobId) map[j.enrichJobId] = j
        setEnrichUploads(map)
        for (const j of res.jobs) {
          if (j && j.enrichJobId && ENRICH_ACTIVE.includes(String(j.status || '').toLowerCase())) startEnrichPoll(j.enrichJobId)
        }
      })
      .catch((e) => { if (e instanceof AuthError) onLogout() })
    const timers = enrichTimers.current
    return () => { cancelled = true; for (const t of Object.values(timers)) clearInterval(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── Email verifier — standalone CSV/XLSX uploads (keyed by verifyJobId) ──────
  const patchVerify = useCallback((id, patch) => {
    setVerifyUploads((prev) => ({ ...prev, [id]: { ...(prev[id] || {}), ...patch } }))
  }, [])

  const stopVerifyPoll = useCallback((id) => {
    const t = verifyTimers.current[id]
    if (t) { clearInterval(t); delete verifyTimers.current[id] }
    delete verifyErrs.current[id]
  }, [])

  // Delete an upload: stop polling, drop it locally, and delete it server-side
  // (ownership-checked in Core) so it's gone everywhere — not just hidden here.
  const removeVerifyUpload = useCallback(async (id) => {
    stopVerifyPoll(id)
    setVerifyUploads((prev) => { const n = { ...prev }; delete n[id]; return n })
    try { await api.verifyDelete(id) }
    catch (e) { if (e instanceof AuthError) onLogout() /* else best-effort — a reload reconciles */ }
  }, [stopVerifyPoll, onLogout])

  // One status poll for a verify job. Maps the engine's fields → live counts and
  // stops on a terminal status.
  const pollVerifyOnce = useCallback(async (id) => {
    try {
      const s = await api.verifyStatus(id)
      verifyErrs.current[id] = 0
      const status = String(s.status || 'running').toLowerCase()
      const terminal = VERIFY_TERMINAL.includes(status)
      patchVerify(id, {
        status,
        total: s.total ?? 0,
        done: s.processed ?? 0,
        statusCounts: s.statusCounts || {},
        creditsUsed: typeof s.creditsUsed === 'number' ? s.creditsUsed : 0,
        hasResults: !!s.hasResults,
        error: s.error || null,
      })
      if (typeof s.balance === 'number') setCredits(s.balance)
      if (terminal) stopVerifyPoll(id)
    } catch (e) {
      if (e instanceof AuthError) { stopVerifyPoll(id); onLogout(); return }
      const n = (verifyErrs.current[id] = (verifyErrs.current[id] || 0) + 1)
      if (n >= 4) { // ~10s of failures → the verify job is gone/unreachable
        stopVerifyPoll(id)
        patchVerify(id, { status: 'error', error: e.message || 'Lost the verify job' })
      }
    }
  }, [patchVerify, stopVerifyPoll, onLogout])

  const startVerifyPoll = useCallback((id) => {
    stopVerifyPoll(id)
    pollVerifyOnce(id)
    verifyTimers.current[id] = setInterval(() => {
      if (!document.hidden) pollVerifyOnce(id)
    }, 2500)
  }, [stopVerifyPoll, pollVerifyOnce])

  // Start verifying an UPLOADED file: POST to Core → track by the new verify job id →
  // poll for live counts. Returns the start response. Throws for the caller to toast.
  const startVerify = useCallback(async (file) => {
    try {
      const r = await api.verifyStart(file)
      const id = r && r.jobId
      if (!id) throw new Error('Verifier did not return a job id')
      patchVerify(id, {
        verifyJobId: id, fileName: file?.name || 'upload.csv', createdAt: Date.now(),
        status: 'queued', total: 0, done: 0, statusCounts: {}, creditsUsed: 0,
        hasResults: false, error: null,
      })
      if (typeof r.balance === 'number') setCredits(r.balance)
      startVerifyPoll(id)
      return r
    } catch (e) {
      if (e instanceof AuthError) { onLogout(); return undefined }
      throw e
    }
  }, [patchVerify, startVerifyPoll, onLogout])

  // Persist the upload snapshot on every change so a reload restores it verbatim.
  useEffect(() => { persistVerifyState(uid, verifyUploads) }, [uid, verifyUploads])

  // On mount: load THIS user's verify jobs from the server (authoritative + cross-device),
  // replace the local cache, and re-attach a live poll to any still-running one.
  useEffect(() => {
    let cancelled = false
    api.verifyList()
      .then((res) => {
        if (cancelled || !res || !Array.isArray(res.jobs)) return
        const map = {}
        for (const j of res.jobs) {
          if (!j || !j.verifyJobId) continue
          map[j.verifyJobId] = {
            verifyJobId: j.verifyJobId, fileName: j.fileName, createdAt: j.createdAt,
            status: j.status, total: j.total, done: j.done, statusCounts: j.statusCounts || {},
            creditsUsed: j.creditsUsed, hasResults: j.hasResults, error: null,
          }
        }
        setVerifyUploads(map)
        for (const j of res.jobs) {
          if (j && j.verifyJobId && VERIFY_ACTIVE.includes(String(j.status || '').toLowerCase())) startVerifyPoll(j.verifyJobId)
        }
      })
      .catch((e) => { if (e instanceof AuthError) onLogout() })
    const timers = verifyTimers.current
    return () => { cancelled = true; for (const t of Object.values(timers)) clearInterval(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The profile a NEW job runs on: STRICTLY this browser's own profile, and only when
  // the extension here is connected. NEVER fall back to another profile or the shared
  // "active" profile — those belong to other machines and would route the scrape to the
  // wrong browser (the multi-machine isolation bug). Null when this browser isn't
  // connected → the create flow blocks Run and the server refuses to start.
  // Does the extension's connected profile actually belong to the CURRENTLY logged-in
  // account? The extension's socket can be OPEN under a DIFFERENT account's API key in
  // the same browser (the user switched dashboard login) — that profile won't appear in
  // OUR profile list. This is the guard that stops a different account reading as "connected".
  const localProfileOwned = !!localExt.profileId && profiles.some((p) => p.id === localExt.profileId)

  // Does the SERVER (the hub) actually see THIS browser's profile online right now? This is
  // the same authoritative signal the top-nav uses (agentStatus → hub.isOnline). The
  // extension's own localExt.connected flag can go STALE — an evicted MV3 service worker or
  // a dropped socket leaves chrome.storage saying connected=true — which showed a green
  // "Connected" on a scraper page while the top-nav (server view) correctly said "Not
  // connected". Gating the page on this keeps every surface in agreement.
  const localProfileServerOnline = !!localExt.profileId && profiles.some((p) => p.id === localExt.profileId && p.online)

  // "Connected as a different account". RELIABLE signal: the extension reports its key's
  // HASH (never the raw key); if it isn't the hash of one of THIS account's API keys, the
  // extension is signed in under another Coldcast account (or with a revoked / old key). This replaces the old
  // profileId-ownership check, which gave FALSE NEGATIVES — the machine profileId is reused
  // across accounts, so a profile this account once owned stays in its list and the mismatch
  // went undetected (green "Connected" everywhere). The profileId check remains only as a
  // fallback for older extensions that don't report a key hash yet.
  const keyMismatch = !!(apiKeys && localExt.keyHash && !apiKeys.some((k) => k.keyHash === localExt.keyHash))
  const localAccountMismatch = keyMismatch
    ? !!localExt.installed   // a different key = a different account (whether or not it's fully connected)
    : !!(localExt.installed && localExt.connected && localExt.profileId && statusLoaded && !localProfileOwned)

  // Route jobs to THIS browser only when its profile is connected AND owned by us.
  // Route jobs to THIS browser's profile whenever the extension is connected under THIS
  // account. Use the extension's own profileId (the hub registered it) rather than gating on
  // the laggy salesnav agentStatus, so a freshly-connected browser can run immediately.
  const onlineProfileId = (localExt.connected && localExt.profileId && !localAccountMismatch) ? localExt.profileId : null

  // THIS browser's connection as ONE boolean — the SAME server-confirmed signal
  // scraperConnected uses (minus the per-scraper host check). The top-nav pill reads this so
  // it says "Connected"/"Not connected" for THE BROWSER YOU'RE IN, consistent with the page
  // banners — instead of an account-level "X/Y connected" count that read "0/2 connected"
  // while the page correctly said this browser wasn't connected.
  const browserConnected = !!(
    localExt.installed && localExt.connected && localExt.profileId && !localAccountMismatch &&
    (Object.keys(localExt.serverStatus || {}).length
      ? Object.values(localExt.serverStatus).some(Boolean)            // modern ext: trust its live per-hub map
      : (!statusLoaded || (localProfileOwned && localProfileServerOnline))) // legacy fallback
  )

  // Is THIS browser's extension connected to a specific scraper's hub, FOR THIS account?
  // Uses the extension's per-hub report (serverStatus, keyed by host); requires the
  // profile be ours (a different account's open socket is never "connected" for us).
  // Older extensions with no per-hub status fall back to the aggregate `connected`.
  const scraperConnected = (key) => {
    if (!localExt.installed || !localExt.connected || !localExt.profileId) return false
    if (localAccountMismatch) return false                      // different Coldcast account (reliable keyHash check)
    const host = SCRAPER_HOSTS[key]
    const ss = localExt.serverStatus || {}
    // The extension HOLDS the hub sockets, so its per-hub map is authoritative. Trust
    // serverStatus[host] directly and re-derive the instant it changes (live, no reload). Do
    // NOT gate on the salesnav-only agentStatus p.online: it lags and cross-couples every
    // scraper (a slow/silent salesnav poll made ALL tabs read "not connected" even though the
    // extension was connected to THIS scraper's hub).
    if (host && Object.keys(ss).length) return !!ss[host]
    // Legacy extension (no per-hub map) → fall back to the server's whole-profile view.
    if (statusLoaded && (!localProfileOwned || !localProfileServerOnline)) return false
    return true
  }

  // Account expired: the plan lapsed. READ-ONLY — the dashboard loads + shows past data, but
  // EVERY product action (New Job / Create Job / Run / Resume / enrich upload) is disabled,
  // and Core blocks running server-side too. me.user.expired is the authoritative server flag;
  // secondsLeft<=0 is the live-countdown fallback (an account that expires mid-session).
  const expired = !!(me && (me.user?.expired || (me.secondsLeft != null && me.secondsLeft <= 0)))

  // ── One scraper at a time (per user, across ALL products) ─────────────────
  // Each scraper runs on its OWN backend, so their per-user caps can't stop a
  // user running two products at once. This is the dashboard-wide guard: the
  // ALL active jobs across every scraper (per-plan concurrency, item 11). Core is the hard
  // authority; this drives the UI so an upgraded user (concurrencyLimit=N) can open/run up to N at
  // once. For the default limit of 1 these reduce EXACTLY to the old one-at-a-time semantics
  // (atConcurrencyCap === !!busyJob, jobAtCap(id) === "another job is running").
  const runningJobs = useMemo(() => {
    const A = ['running', 'stopping', 'queued', 'queueing', 'starting', 'pausing']
    const out = []
    const scan = (list, label, set) => {
      for (const j of (list || [])) {
        if ((set || A).includes(String((j && j.status) || '').toLowerCase())) out.push({ scraper: label, id: j.id, name: j.name || '' })
      }
    }
    scan(jobs, 'Sales Nav'); scan(apolloFreeJobs, 'Apollo'); scan(companyJobs, 'Company')
    scan(postJobs, 'Post Engagers'); scan(zoominfoJobs, 'ZoomInfo'); scan(domainJobs, 'Domain Enricher')
    scan(lisearchJobs, 'LinkedIn Search'); scan(enricherJobs, 'URL Enricher', ENRICH_ACTIVE)
    return out
  }, [jobs, apolloFreeJobs, companyJobs, postJobs, zoominfoJobs, domainJobs, lisearchJobs, enricherJobs])

  const concurrencyLimit = Math.max(1, Number(me?.user?.concurrencyLimit) || 1)
  const runningCount = runningJobs.length
  const busyJob = runningJobs[0] || null   // kept for label text ("Finish your <scraper> job…")
  const atConcurrencyCap = runningCount >= concurrencyLimit   // block a NEW job at the plan limit
  // block a specific job's Run when the OTHER running jobs already fill the plan limit
  const jobAtCap = useCallback((id) => runningJobs.filter((j) => j.id !== id).length >= concurrencyLimit, [runningJobs, concurrencyLimit])

  // Tell the extension (via its dashboard-bridge) when THIS browser is connected under a
  // DIFFERENT account than the one logged in here, so the extension popup + sidebar can
  // warn instead of showing a misleading "Connected". The content script writes it to
  // chrome.storage; the popup/sidebar read it. No account identity is sent — just a flag.
  useEffect(() => {
    const send = () => {
      try {
        window.postMessage(
          { source: 'coldcast-page', type: 'dash-state', accountMismatch: localAccountMismatch },
          window.location.origin,
        )
      } catch { /* not in a browser that can postMessage — ignore */ }
    }
    // Assert immediately whenever the verdict OR the extension's own reported state changes
    // (deps below) — so the instant a DIFFERENT account's key connects (localExt.profileId
    // flips to a profile we don't own → mismatch=true), the popup + sidebar drop the
    // misleading green "Connected" and show "Different account", no hard refresh.
    send()
    // Heartbeat: re-assert on a slow cadence so a verdict the bridge missed (service-worker
    // restart, popup/sidebar opened after the change, a reconnect race that reset storage)
    // self-heals within a few seconds. The bridge stores this under a key that's NOT in its
    // own state KEYS, so re-posting never loops back. Quiet while the tab is hidden.
    const t = setInterval(() => { if (!document.hidden) send() }, 5000)
    return () => clearInterval(t)
  }, [localAccountMismatch, localExt.connected, localExt.profileId])

  const value = {
    me,
    expired,
    jobs,
    apolloFreeJobs,
    upsertApolloFreeJob,
    removeApolloFreeJob,
    enricherJobs,
    companyJobs,
    upsertCompanyJob,
    removeCompanyJob,
    postJobs,
    upsertPostJob,
    removePostJob,
    zoominfoJobs,
    upsertZoomInfoJob,
    removeZoomInfoJob,
    domainJobs,
    upsertDomainJob,
    removeDomainJob,
    lisearchJobs,
    upsertLisearchJob,
    removeLisearchJob,
    profiles,
    activeProfileId,
    onlineProfileId,
    scraperConnected,
    browserConnected,
    localAccountMismatch,
    localProfileName: localExt.profileName,
    connectorOnline,
    // Expired accounts show ZERO scraping quota + ZERO email credits everywhere (top nav,
    // waterfall, enricher) — they can't run anything, and Core enforces 0 server-side too.
    usage: expired ? { limit: 0, used: 0, resetsDaily: false } : usage,
    credits: expired ? 0 : credits,
    uiConfig,
    localExt,
    busyJob,   // FIRST active job across ALL scrapers (or null) — label text only now
    // Per-plan concurrency (item 11): default 1 → same as one-at-a-time. Pages gate New Job on
    // atConcurrencyCap and a job's Run on jobAtCap(id); Core is the hard authority server-side.
    concurrencyLimit, runningCount, atConcurrencyCap, jobAtCap,
    refreshProfiles,

    // job actions (SSE pushes the resulting state back, so no manual refetch)
    createJob: (payload) => guarded(() => api.createJob(payload)),
    appendJob: (id, payload) => guarded(() => api.appendJob(id, payload)),
    // Pre-job SSE sync: force a fresh profile/fingerprint fetch BEFORE starting, so a
    // multi-browser user who switched browsers runs against the CURRENT active profile
    // (and the server's online/provider gate validates against fresh state), not a stale one.
    startJob: (id) => guarded(async () => { try { await refreshProfiles() } catch {} return api.startJob(id) }),
    stopJob: (id) => guarded(() => api.stopJob(id)),
    deleteJob: (id) => guarded(() => api.deleteJob(id)),
    jobLogs: (id) => guarded(() => api.jobLogs(id)),
    downloadUrl: api.downloadUrl,

    // Waterfall email enricher (standalone uploads) — see the enrich slice above
    enrichUploads,
    startEnrich,
    removeEnrichUpload,
    enrichDownloadUrl: api.enrichDownloadUrl,

    // Email verifier (standalone uploads) — see the verify slice above
    verifyUploads,
    startVerify,
    removeVerifyUpload,
    verifyDownloadUrl: api.verifyDownloadUrl,

    // profile actions (refresh after, since these aren't streamed)
    activateProfile: async (id) => {
      const d = await guarded(() => api.activateProfile(id))
      refreshProfiles()
      return d
    },
    renameProfile: async (id, name) => {
      const d = await guarded(() => api.renameProfile(id, name))
      refreshProfiles()
      return d
    },
    deleteProfile: async (id) => {
      const d = await guarded(() => api.deleteProfile(id))
      refreshProfiles()
      return d
    },

    // extension API keys
    apiKeys,
    apiKeysMax,
    freshKey,
    refreshKeys,
    createKey: async (name) => {
      const d = await guarded(() => api.createKey(name))
      if (d && d.key) setFreshKey({ id: d.apiKey.id, key: d.key })
      await refreshKeys().catch(() => {})
      return d
    },
    revokeKey: async (id) => {
      const d = await guarded(() => api.revokeKey(id))
      setFreshKey((f) => (f && f.id === id ? null : f))
      await refreshKeys().catch(() => {})
      return d
    },
    refreshMe,   // the polled account refresh (defined above) — single source of truth
  }

  return <AppCtx.Provider value={value}>{children}</AppCtx.Provider>
}
