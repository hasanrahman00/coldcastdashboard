import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useToast } from '../../store/ToastProvider.jsx'
import { api } from '../../lib/api.js'
import { data, ACTIVE_STATUSES } from '../../lib/dataApi.js'
import { useExtension } from '../../lib/useExtension.js'
import LeadsTable, { useLeads } from './LeadsTable.jsx'
import AddToListModal from './AddToListModal.jsx'
import { errText, fmtNum, jobProgress, jobStatus, timeAgo, useDialog } from './util.jsx'
import './data.css'

const MAX_ROWS = 2500
const POLL_MS = 3000

// A Sales Navigator people search link. The data server checks the rest.
function checkUrl(v) {
  const s = v.trim()
  if (!s) return ''
  let u
  try { u = new URL(s) } catch { return 'Paste the full link, starting with https://' }
  if (!/^\/sales\/search\/people/.test(u.pathname)) return 'This is not a Sales Navigator people search. Open a lead search in Sales Navigator and copy its link.'
  return ''
}

function Status({ job }) {
  const s = jobStatus(job)
  return <span className={'dp-status ' + s.tone}>{s.label}</span>
}

function Progress({ job }) {
  const { target, pct } = jobProgress(job)
  const bar = job.status === 'done' ? 'done' : job.status === 'failed' ? 'bad' : ''
  return (
    <div className="dp-prog">
      <div className={'dp-bar ' + bar}><span style={{ width: pct + '%' }} /></div>
      <div className="dp-faint">
        {fmtNum(job.rowsFound || 0)} {target ? `of ${fmtNum(target)} ` : ''}leads
        {job.pagesPlanned ? ` · page ${fmtNum(Math.min(job.pagesDone || 0, job.pagesPlanned))} of ${fmtNum(job.pagesPlanned)}` : ''}
      </div>
    </div>
  )
}

// Polls fn every POLL_MS while `on` and the tab is visible.
function usePoll(fn, on) {
  const ref = useRef(fn)
  ref.current = fn
  useEffect(() => {
    if (!on) return
    const t = setInterval(() => { if (!document.hidden) ref.current() }, POLL_MS)
    return () => clearInterval(t)
  }, [on])
}

// Browsers to offer: Core's names joined with the data server's "online now".
function useBrowsers() {
  const [list, setList] = useState(null)
  const load = useCallback(async () => {
    const [core, live] = await Promise.all([
      api.devices().then((d) => d.devices || []).catch(() => []),
      data.onlineDevices().catch(() => []),
    ])
    const names = new Map(core.map((d) => [d.id, d]))
    setList(live.map((d) => ({ ...d, name: names.get(d.deviceId)?.name || 'Browser' })))
  }, [])
  useEffect(() => {
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 15_000)
    return () => clearInterval(t)
  }, [load])
  return [list, load]
}

// ── The form ─────────────────────────────────────────────────────────────────
function NewJob({ prefill, onCreated, clearPrefill }) {
  const toast = useToast()
  const ext = useExtension()
  const [browsers, reloadBrowsers] = useBrowsers()
  const [url, setUrl] = useState(prefill || '')
  const [maxRows, setMaxRows] = useState(String(MAX_ROWS))
  const [name, setName] = useState('')
  const [deviceId, setDeviceId] = useState('')
  const [busy, setBusy] = useState(false)
  const [touched, setTouched] = useState(false)
  const urlRef = useRef(null)

  // The extension's Save button opens #/salesnav?url=… : fill it in.
  useEffect(() => {
    if (prefill) { setUrl(prefill); setTouched(true); urlRef.current?.focus() }
  }, [prefill])
  useEffect(() => { if (ext && ext.connected) reloadBrowsers() }, [ext && ext.connected, ext && ext.status, reloadBrowsers]) // eslint-disable-line react-hooks/exhaustive-deps

  const urlErr = checkUrl(url)
  const n = Number(maxRows)
  const rowsErr = !Number.isInteger(n) || n < 1 || n > MAX_ROWS ? `Pick a number from 1 to ${fmtNum(MAX_ROWS)}.` : ''
  const chosenGone = deviceId && browsers && !browsers.some((b) => b.deviceId === deviceId)

  const submit = async (e) => {
    e.preventDefault()
    setTouched(true)
    if (!url.trim() || urlErr || rowsErr) return
    setBusy(true)
    try {
      const { job } = await data.createJob({
        url: url.trim(),
        maxRows: n,
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(deviceId ? { deviceId } : {}),
      })
      toast('Job started.', 'ok')
      setUrl(''); setName(''); setTouched(false)
      clearPrefill()
      onCreated(job)
    } catch (err) {
      toast(errText(err), 'err', 6000)
    } finally {
      setBusy(false)
    }
  }

  const none = browsers && browsers.length === 0
  return (
    <div className="dp-card">
      <h3>New Sales Navigator job</h3>
      <p className="dp-sub">Paste a lead search from Sales Navigator. A connected browser opens its pages and saves the leads.</p>
      <form className="dp-form" onSubmit={submit} noValidate>
        <div className="fg wide">
          <label htmlFor="sn-url">Search link</label>
          <input id="sn-url" ref={urlRef} className="dp-input" type="url" value={url} placeholder="https://www.linkedin.com/sales/search/people?query=…"
            onChange={(e) => setUrl(e.target.value)} onBlur={() => setTouched(true)} autoComplete="off" spellCheck={false} />
          {touched && urlErr && <div className="dp-hint bad">{urlErr}</div>}
          {prefill && !urlErr && <div className="dp-hint">Filled in from LinkedIn. Check the settings and start the job.</div>}
        </div>
        <div className="fg">
          <label htmlFor="sn-name">Name (optional)</label>
          <input id="sn-name" className="dp-input" type="text" value={name} maxLength={120} placeholder="e.g. CTOs in Berlin"
            onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="fg">
          <label htmlFor="sn-max">Max leads</label>
          <input id="sn-max" className="dp-input" type="number" min={1} max={MAX_ROWS} step={1} value={maxRows}
            onChange={(e) => setMaxRows(e.target.value)} />
          {rowsErr && <div className="dp-hint bad">{rowsErr}</div>}
        </div>
        <div className="fg">
          <label htmlFor="sn-dev">Browser</label>
          <select id="sn-dev" className="dp-select" value={deviceId} onChange={(e) => setDeviceId(e.target.value)}>
            <option value="">Any online browser</option>
            {(browsers || []).map((b) => (
              <option key={b.deviceId} value={b.deviceId}>
                {b.name}{b.busy ? ' (busy)' : ''}{b.linkedin && b.linkedin.state === 'logged_out' ? ' (LinkedIn signed out)' : ''}
              </option>
            ))}
          </select>
        </div>
        <div className="dp-actions">
          {none && <span className="dp-warn" style={{ margin: 0 }}>No browser is online. The job waits until one is.</span>}
          {chosenGone && <span className="dp-warn" style={{ margin: 0 }}>That browser went offline. The job waits for it.</span>}
          <button type="submit" className="btn btn-p" disabled={busy || !url.trim()} data-testid="start-job">
            {busy ? 'Starting…' : 'Start job'}
          </button>
        </div>
      </form>
    </div>
  )
}

// ── The jobs list ────────────────────────────────────────────────────────────
function JobRow({ job, open, onStop, onDelete, onCsv }) {
  const active = ACTIVE_STATUSES.has(job.status)
  return (
    <tr>
      <td>
        <button className="dp-link" onClick={open}>{job.name || 'Sales Navigator search'}</button>
        <div className="dp-faint">Started {timeAgo(job.createdAt)}</div>
      </td>
      <td>
        <Status job={job} />
        {job.error && <div className="dp-err">{job.error}</div>}
      </td>
      <td><Progress job={job} /></td>
      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
        <div className="dp-row" style={{ justifyContent: 'flex-end', gap: 6, flexWrap: 'nowrap' }}>
          {job.rowsFound > 0 && <button className="btn btn-g btn-sm" onClick={open}>View leads</button>}
          {job.rowsFound > 0 && <button className="btn btn-g btn-sm" onClick={onCsv}>CSV</button>}
          {active
            ? <button className="btn btn-g btn-sm" onClick={onStop}>Stop</button>
            : <button className="btn btn-g btn-sm" onClick={onDelete} aria-label="Delete job">Delete</button>}
        </div>
      </td>
    </tr>
  )
}

function Jobs({ nav, ask, version }) {
  const toast = useToast()
  const [jobs, setJobs] = useState(null)
  const [next, setNext] = useState(null)
  const [err, setErr] = useState('')
  const [more, setMore] = useState(false)

  const paged = useRef(false)   // older pages loaded with "Show older jobs"

  const refresh = useCallback(async () => {
    try {
      const d = await data.jobs({ limit: 50 })
      const fresh = d.jobs || []
      setErr('')
      if (!paged.current) { setJobs(fresh); setNext(d.next || null); return }
      // Keep the older pages below the first one.
      const ids = new Set(fresh.map((j) => j.id))
      const last = fresh.length ? Date.parse(fresh[fresh.length - 1].createdAt) : Infinity
      setJobs((prev) => [...fresh, ...(prev || []).filter((j) => !ids.has(j.id) && Date.parse(j.createdAt) < last)])
    } catch (e) {
      setErr(errText(e))
      setJobs((j) => j || [])
    }
  }, [])

  useEffect(() => { refresh() }, [refresh, version])
  const anyActive = !!jobs && jobs.some((j) => ACTIVE_STATUSES.has(j.status))
  usePoll(refresh, anyActive)

  const loadMore = async () => {
    setMore(true)
    paged.current = true
    try {
      const d = await data.jobs({ limit: 50, before: next })
      setJobs((prev) => [...prev, ...(d.jobs || [])])
      setNext(d.next || null)
    } catch (e) {
      toast(errText(e), 'err')
    } finally {
      setMore(false)
    }
  }

  const stop = async (j) => {
    try { await data.cancelJob(j.id); toast('Job stopped.', 'ok'); refresh() } catch (e) { toast(errText(e), 'err') }
  }
  const remove = async (j) => {
    const yes = await ask.confirm({
      title: 'Delete this job?',
      text: 'Its leads stay in any list you added them to.',
      ok: 'Delete', danger: true,
    })
    if (!yes) return
    try {
      await data.deleteJob(j.id)
      setJobs((prev) => prev.filter((x) => x.id !== j.id))
      toast('Job deleted.', 'ok')
    } catch (e) { toast(errText(e), 'err') }
  }
  const csv = async (j) => { try { await data.jobCsv(j.id) } catch (e) { toast(errText(e), 'err') } }

  return (
    <div className="dp-card">
      <div className="dp-head">
        <h3>Jobs</h3>
        {anyActive && <span className="dp-faint">Updates every few seconds</span>}
      </div>
      {err && <div className="dp-err" style={{ marginTop: 10 }}>{err}</div>}
      <div className="dp-tablewrap">
        <table className="dp-table" data-testid="jobs-table">
          <thead>
            <tr><th>Job</th><th>Status</th><th>Progress</th><th></th></tr>
          </thead>
          <tbody>
            {jobs == null && <tr><td colSpan={4} className="dp-empty">Loading…</td></tr>}
            {jobs && jobs.length === 0 && <tr><td colSpan={4} className="dp-empty">No jobs yet. Paste a search above to start one.</td></tr>}
            {(jobs || []).map((j) => (
              <JobRow key={j.id} job={j} open={() => nav('salesnav?job=' + encodeURIComponent(j.id))}
                onStop={() => stop(j)} onDelete={() => remove(j)} onCsv={() => csv(j)} />
            ))}
          </tbody>
        </table>
        {next && (
          <div className="dp-more">
            <button className="btn btn-g btn-sm" onClick={loadMore} disabled={more}>{more ? 'Loading…' : 'Show older jobs'}</button>
          </div>
        )}
      </div>
    </div>
  )
}

// ── One job and its leads ────────────────────────────────────────────────────
function JobView({ id, nav }) {
  const toast = useToast()
  const [job, setJob] = useState(null)
  const [err, setErr] = useState('')
  const [adding, setAdding] = useState(null)   // { jobId } | { personIds }
  const fetchPage = useCallback((p) => data.jobLeads(id, p), [id])
  const L = useLeads(fetchPage, id)

  const loadJob = useCallback(async () => {
    try { const d = await data.job(id); setJob(d.job); setErr('') } catch (e) { setErr(errText(e)) }
  }, [id])
  useEffect(() => { loadJob() }, [loadJob])
  const active = !!job && ACTIVE_STATUSES.has(job.status)
  usePoll(loadJob, active)

  // Leads found since the table was loaded (all pages shown): offer to show them.
  const fresh = job && !L.next ? (job.rowsFound || 0) - L.leads.length : 0
  // While nothing is loaded yet and leads start arriving, show them on their own.
  useEffect(() => { if (job && job.rowsFound > 0 && L.leads.length === 0 && !L.loading && !L.error) L.reload() }, [job && job.rowsFound]) // eslint-disable-line react-hooks/exhaustive-deps

  const stop = async () => { try { await data.cancelJob(id); toast('Job stopped.', 'ok'); loadJob() } catch (e) { toast(errText(e), 'err') } }
  const csv = async () => { try { await data.jobCsv(id) } catch (e) { toast(errText(e), 'err') } }
  const sel = L.selected.size

  return (
    <div className="dp">
      <div><button className="dp-back" onClick={() => nav('salesnav')}>← All jobs</button></div>
      {err && <div className="dp-card"><div className="dp-err">{err}</div></div>}
      {job && (
        <div className="dp-card" data-testid="job-view">
          <div className="dp-head">
            <div className="dp-head-l" style={{ flexDirection: 'column', alignItems: 'flex-start', gap: 4 }}>
              <div className="dp-row" style={{ gap: 10 }}>
                <h3>{job.name || 'Sales Navigator search'}</h3>
                <Status job={job} />
              </div>
              <a className="dp-faint dp-clip" style={{ maxWidth: 520 }} href={job.url} target="_blank" rel="noopener noreferrer" title={job.url}>{job.url}</a>
            </div>
            <div className="dp-row">
              {active && <button className="btn btn-g btn-sm" onClick={stop}>Stop</button>}
              <button className="btn btn-g btn-sm" onClick={csv} disabled={!job.rowsFound}>Download CSV</button>
            </div>
          </div>
          <div style={{ marginTop: 14, maxWidth: 420 }}><Progress job={job} /></div>
          {job.error && <div className="dp-err">{job.error}</div>}

          <div className="dp-toolbar" style={{ marginTop: 18 }}>
            <span className="dp-sel">{sel ? `${fmtNum(sel)} selected` : `${fmtNum(job.rowsFound || 0)} leads`}</span>
            <button className="btn btn-g btn-sm" disabled={!sel} onClick={() => setAdding({ personIds: [...L.selected] })} data-testid="add-selected">
              Add selected to a list
            </button>
            <button className="btn btn-p btn-sm" disabled={!job.rowsFound} onClick={() => setAdding({ jobId: id })} data-testid="add-all">
              Add all {fmtNum(job.rowsFound || 0)} to a list
            </button>
            {fresh > 0 && (
              <button className="btn btn-g btn-sm" style={{ marginLeft: 'auto' }} onClick={() => L.reload()}>
                Show {fmtNum(fresh)} new lead{fresh === 1 ? '' : 's'}
              </button>
            )}
          </div>
          {L.error && <div className="dp-err">{L.error}</div>}
          <LeadsTable leads={L.leads} selected={L.selected} onToggle={L.toggle} onToggleAll={L.toggleAll}
            hasMore={!!L.next} loading={L.loading} onMore={L.more}
            empty={active ? 'No leads yet. They show up here as pages are read.' : 'This job found no leads.'} />
        </div>
      )}
      {!job && !err && <div className="dp-card"><div className="dp-empty">Loading…</div></div>}
      <AddToListModal open={!!adding} source={adding || {}} suggestedName={job?.name || ''}
        count={adding ? (adding.personIds ? adding.personIds.length : job?.rowsFound) : null}
        onClose={(ok) => { setAdding(null); if (ok) L.setSelected(new Set()) }} />
    </div>
  )
}

// ── Page ─────────────────────────────────────────────────────────────────────
export default function SalesNavJobs({ nav, query }) {
  const jobId = query?.get('job') || ''
  const prefill = query?.get('url') || ''
  const [dialog, ask] = useDialog()
  const [version, setVersion] = useState(0)
  const clearPrefill = useMemo(() => () => { if (prefill) nav('salesnav') }, [prefill, nav])

  if (jobId) return <JobView id={jobId} nav={nav} />
  return (
    <div className="dp">
      {dialog}
      <NewJob prefill={prefill} clearPrefill={clearPrefill} onCreated={() => setVersion((v) => v + 1)} />
      <Jobs nav={nav} ask={ask} version={version} />
    </div>
  )
}
