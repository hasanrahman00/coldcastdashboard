import { useCallback, useEffect, useRef, useState } from 'react'

// A page of leads with checkboxes. The parent owns paging and selection.
const initials = (l) => ((l.firstName || '')[0] || '') + ((l.lastName || '')[0] || '')

function Person({ l }) {
  const name = l.fullName || [l.firstName, l.lastName].filter(Boolean).join(' ') || 'Unknown'
  const href = l.salesUrl || l.linkedinUrl
  return (
    <div className="dp-person">
      {l.photoUrl
        ? <img className="dp-avatar" src={l.photoUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
        : <span className="dp-avatar">{initials(l).toUpperCase()}</span>}
      {href ? <a href={href} target="_blank" rel="noopener noreferrer">{name}</a> : <b>{name}</b>}
    </div>
  )
}

const place = (l) => [l.city, l.state, l.country].filter(Boolean).join(', ') || l.location || ''

export default function LeadsTable({ leads, selected, onToggle, onToggleAll, hasMore, loading, onMore, empty }) {
  const all = leads.length > 0 && leads.every((l) => selected.has(l.id))
  return (
    <div className="dp-tablewrap">
      <table className="dp-table" data-testid="leads-table">
        <thead>
          <tr>
            <th className="chk"><input type="checkbox" aria-label="Select all shown" checked={all} onChange={() => onToggleAll(!all)} disabled={!leads.length} /></th>
            <th>Name</th>
            <th>Title</th>
            <th>Company</th>
            <th>Email domain</th>
            <th>Location</th>
            <th>Degree</th>
          </tr>
        </thead>
        <tbody>
          {leads.length === 0 && (
            <tr><td colSpan={7} className="dp-empty">{loading ? 'Loading…' : empty || 'No leads yet.'}</td></tr>
          )}
          {leads.map((l) => (
            <tr key={l.id} className={selected.has(l.id) ? 'sel' : ''}>
              <td className="chk"><input type="checkbox" aria-label="Select" checked={selected.has(l.id)} onChange={() => onToggle(l.id)} /></td>
              <td><Person l={l} /></td>
              <td><div className="dp-clip" title={l.title || ''}>{l.title || '—'}</div></td>
              <td><div className="dp-clip" title={l.companyName || ''}>{l.companyName || '—'}</div></td>
              <td className={l.emailDomain ? '' : 'dp-muted'} data-testid="email-domain">{l.emailDomain ? <span className="dp-domain">@{l.emailDomain}</span> : '—'}</td>
              <td><div className="dp-clip" title={place(l)}>{place(l) || '—'}</div></td>
              <td className="dp-muted">{(l.view && l.view.degree) || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {hasMore && (
        <div className="dp-more">
          <button className="btn btn-g btn-sm" onClick={onMore} disabled={loading}>{loading ? 'Loading…' : 'Show more'}</button>
        </div>
      )}
    </div>
  )
}

// Selection + paging state for a cursor-paged leads endpoint.

export function useLeads(fetchPage, key) {
  const [leads, setLeads] = useState([])
  const [next, setNext] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(() => new Set())
  const gen = useRef(0)

  const load = useCallback(async (cursor) => {
    const g = gen.current
    setLoading(true)
    setError('')
    try {
      const page = await fetchPage({ limit: 100, cursor: cursor || undefined })
      if (g !== gen.current) return
      // People lists return { leads }, company lists return { companies } — same paging.
      const rows = page.leads || page.companies || []
      setLeads((prev) => (cursor ? [...prev, ...rows] : rows))
      setNext(page.next || null)
    } catch (e) {
      if (g === gen.current) setError(e.message || 'Could not load the leads.')
    } finally {
      if (g === gen.current) setLoading(false)
    }
  }, [fetchPage])

  const reload = useCallback(() => { gen.current++; setSelected(new Set()); return load(null) }, [load])
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reload() }, [key])

  const toggle = (id) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const toggleAll = (on) => setSelected(on ? new Set(leads.map((l) => l.id)) : new Set())

  return { leads, next, loading, error, selected, setSelected, toggle, toggleAll, more: () => next && load(next), reload }
}
