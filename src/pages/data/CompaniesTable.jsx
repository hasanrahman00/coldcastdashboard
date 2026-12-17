// A page of companies with checkboxes — the company-list counterpart of
// LeadsTable. The parent owns paging and selection (the same useLeads hook,
// which reads the `companies` array a company list returns).
const initials = (c) => String(c.name || '').replace(/[^A-Za-z0-9 ]/g, '').trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('')

// The best link to the company: its flagship /company page (companyUrl, present
// once the server surfaces public_id), else the Sales Navigator company URL, else
// a numeric /company/<id>.
const companyHref = (c) => c.companyUrl || c.salesUrl || (c.linkedinId ? `https://www.linkedin.com/company/${c.linkedinId}` : null)
const place = (c) => [c.city, c.state, c.country].filter(Boolean).join(', ') || c.location || ''

function Company({ c }) {
  const name = c.name || 'Unknown company'
  const href = companyHref(c)
  return (
    <div className="dp-person">
      {c.logoUrl
        ? <img className="dp-avatar sq" src={c.logoUrl} alt="" loading="lazy" referrerPolicy="no-referrer" />
        : <span className="dp-avatar sq">{initials(c).toUpperCase()}</span>}
      {href ? <a href={href} target="_blank" rel="noopener noreferrer">{name}</a> : <b>{name}</b>}
    </div>
  )
}

export default function CompaniesTable({ leads, selected, onToggle, onToggleAll, hasMore, loading, onMore, empty }) {
  const companies = leads
  const all = companies.length > 0 && companies.every((c) => selected.has(c.id))
  return (
    <div className="dp-tablewrap">
      <table className="dp-table" data-testid="companies-table">
        <thead>
          <tr>
            <th className="chk"><input type="checkbox" aria-label="Select all shown" checked={all} onChange={() => onToggleAll(!all)} disabled={!companies.length} /></th>
            <th>Company</th>
            <th>Industry</th>
            <th>Location</th>
            <th>Size</th>
            <th>Website</th>
          </tr>
        </thead>
        <tbody>
          {companies.length === 0 && (
            <tr><td colSpan={6} className="dp-empty">{loading ? 'Loading…' : empty || 'No companies yet.'}</td></tr>
          )}
          {companies.map((c) => (
            <tr key={c.id} className={selected.has(c.id) ? 'sel' : ''}>
              <td className="chk"><input type="checkbox" aria-label="Select" checked={selected.has(c.id)} onChange={() => onToggle(c.id)} /></td>
              <td><Company c={c} /></td>
              <td><div className="dp-clip" title={c.industry || ''}>{c.industry || '—'}</div></td>
              <td><div className="dp-clip" title={place(c)}>{place(c) || '—'}</div></td>
              <td className="dp-muted">{c.employeeCount || '—'}</td>
              <td>{c.website
                ? <a className="dp-link" href={/^https?:\/\//.test(c.website) ? c.website : `https://${c.website}`} target="_blank" rel="noopener noreferrer">{c.domain || String(c.website).replace(/^https?:\/\//, '')}</a>
                : (c.domain ? <span className="dp-domain">{c.domain}</span> : '—')}</td>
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
