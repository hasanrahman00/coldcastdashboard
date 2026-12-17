import { useCallback, useState } from 'react'
import Modal from '../../components/Modal.jsx'

export const fmtNum = (n) => (n == null ? '—' : Number(n).toLocaleString())

// A list's source key (the capture surface it was created from, data server
// migration 009) → a friendly label + a badge tone. An unknown key is prettified
// so a capture surface added on the server needs no change here.
export const LIST_SOURCES = {
  'salesnav-people-search': { label: 'Sales Nav · People', tone: 'sn' },
  'salesnav-company-search': { label: 'Sales Nav · Companies', tone: 'sn' },
  'linkedin-people-search': { label: 'LinkedIn · People', tone: 'li' },
  'linkedin-company-search': { label: 'LinkedIn · Companies', tone: 'li' },
  'linkedin-company-page': { label: 'LinkedIn · Company page', tone: 'li' },
  'linkedin-services-search': { label: 'LinkedIn · Services', tone: 'li' },
  'linkedin-profile': { label: 'LinkedIn · Profile', tone: 'li' },
  'linkedin-post-engagers': { label: 'LinkedIn · Post engagers', tone: 'li' },
  manual: { label: 'Manual', tone: 'muted' },
}
export function sourceLabel(src) {
  if (!src) return { label: 'Unknown', tone: 'muted' }
  if (LIST_SOURCES[src]) return LIST_SOURCES[src]
  const label = String(src).replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
  return { label, tone: 'muted' }
}

export function timeAgo(iso) {
  if (!iso) return '—'
  const s = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000)
  if (s < 45) return 'just now'
  if (s < 3600) return `${Math.round(s / 60)} min ago`
  if (s < 86400) return `${Math.round(s / 3600)} h ago`
  if (s < 86400 * 30) return `${Math.round(s / 86400)} d ago`
  return new Date(iso).toLocaleDateString()
}

// A job's status → chip tone + words.
export function jobStatus(j) {
  switch (j.status) {
    case 'queued': return { tone: '', label: 'Waiting for a browser' }
    case 'running': return { tone: 'good busy', label: 'Running' }
    case 'paused': return { tone: 'warn', label: 'Paused' }
    case 'done': return { tone: 'good', label: 'Done' }
    case 'failed': return { tone: 'bad', label: 'Failed' }
    case 'cancelled': return { tone: '', label: 'Stopped' }
    default: return { tone: '', label: j.status }
  }
}

// How far a job is: leads found of the leads it can get.
export function jobProgress(j) {
  const target = Math.max(1, Math.min(j.maxRows || 2500, j.total == null ? j.maxRows || 2500 : j.total))
  const pct = j.status === 'done' ? 100 : Math.min(100, Math.round((100 * (j.rowsFound || 0)) / target))
  return { target: j.total === 0 ? 0 : target, pct }
}

// Error codes worth our own words (Core, the extension's connect:finish, the data server).
const FRIENDLY = {
  not_configured: 'Browser connections aren’t set up yet.',
  invalid_code: 'That connect code ran out. Click Connect again.',
  too_many_browsers: 'You have connected the most browsers allowed. Remove one in the list below, then connect again.',
  not_installed: 'The Coldcast extension is not installed in this browser.',
}
export function errText(e) {
  if (e && FRIENDLY[e.code]) return FRIENDLY[e.code]
  if (e instanceof TypeError) return 'Could not reach Coldcast. Check your connection.'
  return (e && e.message) || 'Something went wrong. Try again.'
}

// Confirm and prompt as small modals (no browser dialogs).
// const [dialog, ask] = useDialog();  await ask.confirm({...});  await ask.prompt({...})
export function useDialog() {
  const [d, setD] = useState(null)
  const close = (v) => { d && d.resolve(v); setD(null) }
  const confirm = useCallback((o) => new Promise((resolve) => setD({ kind: 'confirm', resolve, ...o })), [])
  const prompt = useCallback((o) => new Promise((resolve) => setD({ kind: 'prompt', resolve, value: o.value || '', ...o })), [])
  const el = d && (
    <Modal open title={d.title} onClose={() => close(d.kind === 'prompt' ? null : false)} width={440}>
      {d.text && <p style={{ fontSize: 13.5, color: 'var(--text-muted)', lineHeight: 1.55, margin: '0 0 16px' }}>{d.text}</p>}
      <form onSubmit={(e) => { e.preventDefault(); close(d.kind === 'prompt' ? d.value.trim() || null : true) }}>
        {d.kind === 'prompt' && (
          <div className="fg">
            {d.label && <label htmlFor="dp-prompt">{d.label}</label>}
            <input id="dp-prompt" className="dp-input" type="text" autoFocus value={d.value} maxLength={120}
              onChange={(e) => setD({ ...d, value: e.target.value })} placeholder={d.placeholder || ''} />
          </div>
        )}
        <div className="dp-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-g" onClick={() => close(d.kind === 'prompt' ? null : false)}>Cancel</button>
          <button type="submit" className={'btn ' + (d.danger ? 'btn-d' : 'btn-p')} disabled={d.kind === 'prompt' && !d.value.trim()}>
            {d.ok || 'OK'}
          </button>
        </div>
      </form>
    </Modal>
  )
  return [el, { confirm, prompt }]
}
