import { useCallback, useEffect, useMemo, useState } from 'react'
import { useToast } from '../../store/ToastProvider.jsx'
import { data } from '../../lib/dataApi.js'
import LeadsTable, { useLeads } from './LeadsTable.jsx'
import CompaniesTable from './CompaniesTable.jsx'
import { errText, fmtNum, timeAgo, sourceLabel, useDialog } from './util.jsx'
import './data.css'

const nameTaken = (e) => e && e.code === 'name_taken'
const SourceBadge = ({ source }) => {
  const s = sourceLabel(source)
  return <span className={'dp-badge ' + s.tone} title="Where this list came from">{s.label}</span>
}

// ── One list ─────────────────────────────────────────────────────────────────
// The list is loaded first so the body can render people or companies by kind
// (and run the paging hook with the right fetch) from its first mount.
function ListView({ id, nav, ask }) {
  const [list, setList] = useState(null)
  const [err, setErr] = useState('')

  const loadList = useCallback(async () => {
    try {
      const d = await data.lists()
      const l = (d.lists || []).find((x) => x.id === id)
      if (!l) setErr('This list does not exist anymore.')
      setList(l || null)
    } catch (e) { setErr(errText(e)) }
  }, [id])
  useEffect(() => { loadList() }, [loadList])

  return (
    <div className="dp">
      <div><button className="dp-back" onClick={() => nav('leads')}>← All lists</button></div>
      {err && <div className="dp-card"><div className="dp-err">{err}</div></div>}
      {!list && !err && <div className="dp-card"><div className="dp-empty">Loading…</div></div>}
      {list && <ListBody list={list} nav={nav} ask={ask} onChanged={loadList} />}
    </div>
  )
}

function ListBody({ list, nav, ask, onChanged }) {
  const toast = useToast()
  const id = list.id
  const isCompany = (list.kind || 'people') === 'company'
  const noun = isCompany ? 'company' : 'lead'
  const nouns = isCompany ? 'companies' : 'leads'
  const Table = isCompany ? CompaniesTable : LeadsTable

  const fetchPage = useCallback((p) => (isCompany ? data.listCompanies(id, p) : data.listLeads(id, p)), [id, isCompany])
  const L = useLeads(fetchPage, id)

  const rename = async () => {
    const name = await ask.prompt({ title: 'Rename list', label: 'List name', value: list.name, ok: 'Save' })
    if (!name || name === list.name) return
    try { await data.renameList(id, name); toast('List renamed.', 'ok'); onChanged() }
    catch (e) { toast(nameTaken(e) ? 'You already have a list with that name.' : errText(e), 'err') }
  }
  const remove = async () => {
    const yes = await ask.confirm({ title: `Delete “${list.name}”?`, text: `The list goes away. The ${nouns} stay in the jobs and captures that found them.`, ok: 'Delete', danger: true })
    if (!yes) return
    try { await data.deleteList(id); toast('List deleted.', 'ok'); nav('leads') } catch (e) { toast(errText(e), 'err') }
  }
  const removeSel = async () => {
    const ids = [...L.selected]
    const yes = await ask.confirm({ title: `Remove ${fmtNum(ids.length)} ${ids.length === 1 ? noun : nouns} from this list?`, ok: 'Remove', danger: true })
    if (!yes) return
    try {
      const r = isCompany ? await data.removeCompaniesFromList(id, ids) : await data.removeFromList(id, ids)
      toast(`Removed ${fmtNum(r.removed)} ${r.removed === 1 ? noun : nouns}.`, 'ok')
      L.reload(); onChanged()
    } catch (e) { toast(errText(e), 'err') }
  }
  const csv = async () => {
    try { await (isCompany ? data.companiesCsv(id, list.name) : data.listCsv(id, list.name)) }
    catch (e) { toast(errText(e), 'err') }
  }
  const sel = L.selected.size

  return (
    <div className="dp-card" data-testid="list-view">
      <div className="dp-head">
        <div>
          <h3>{list.name}</h3>
          <p className="dp-sub" style={{ margin: '6px 0 0', color: 'var(--text-muted)', fontSize: 13, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <SourceBadge source={list.source} />
            <span>{fmtNum(list.count)} {list.count === 1 ? noun : nouns} · updated {timeAgo(list.updatedAt)}</span>
          </p>
        </div>
        <div className="dp-row">
          <button className="btn btn-g btn-sm" onClick={rename}>Rename</button>
          <button className="btn btn-g btn-sm" onClick={csv} disabled={!list.count}>Download CSV</button>
          <button className="btn btn-g btn-sm" onClick={remove}>Delete</button>
        </div>
      </div>
      <div className="dp-toolbar" style={{ marginTop: 18 }}>
        <span className="dp-sel">{sel ? `${fmtNum(sel)} selected` : `Select ${nouns} to remove them`}</span>
        <button className="btn btn-g btn-sm" disabled={!sel} onClick={removeSel} data-testid="remove-selected">Remove from list</button>
      </div>
      {L.error && <div className="dp-err">{L.error}</div>}
      <Table leads={L.leads} selected={L.selected} onToggle={L.toggle} onToggleAll={L.toggleAll}
        hasMore={!!L.next} loading={L.loading} onMore={L.more}
        empty={isCompany ? 'This list is empty. Save companies from the Coldcast extension.' : 'This list is empty. Open a job and add its leads here.'} />
    </div>
  )
}

// ── All lists ────────────────────────────────────────────────────────────────
function AllLists({ nav, ask }) {
  const toast = useToast()
  const [lists, setLists] = useState(null)
  const [err, setErr] = useState('')
  const [srcFilter, setSrcFilter] = useState('')   // '' = all sources

  const load = useCallback(async () => {
    try { const d = await data.lists(); setLists(d.lists || []); setErr('') }
    catch (e) { setErr(errText(e)); setLists((l) => l || []) }
  }, [])
  useEffect(() => { load() }, [load])

  const create = async () => {
    const name = await ask.prompt({ title: 'New list', label: 'List name', placeholder: 'e.g. CTOs in Berlin', ok: 'Create' })
    if (!name) return
    try { await data.createList(name); toast('List created.', 'ok'); load() }
    catch (e) { toast(nameTaken(e) ? 'You already have a list with that name.' : errText(e), 'err') }
  }
  const rename = async (l) => {
    const name = await ask.prompt({ title: 'Rename list', label: 'List name', value: l.name, ok: 'Save' })
    if (!name || name === l.name) return
    try { await data.renameList(l.id, name); toast('List renamed.', 'ok'); load() }
    catch (e) { toast(nameTaken(e) ? 'You already have a list with that name.' : errText(e), 'err') }
  }
  const remove = async (l) => {
    const yes = await ask.confirm({ title: `Delete “${l.name}”?`, text: 'The list goes away. The records stay in the jobs and captures that found them.', ok: 'Delete', danger: true })
    if (!yes) return
    try { await data.deleteList(l.id); toast('List deleted.', 'ok'); load() } catch (e) { toast(errText(e), 'err') }
  }
  const csv = async (l) => {
    try { await ((l.kind || 'people') === 'company' ? data.companiesCsv(l.id, l.name) : data.listCsv(l.id, l.name)) }
    catch (e) { toast(errText(e), 'err') }
  }

  // The distinct sources present, for the filter chips (in a stable order).
  const sources = useMemo(() => {
    const seen = new Map()
    for (const l of lists || []) { const k = l.source || ''; if (!seen.has(k)) seen.set(k, sourceLabel(l.source).label) }
    return [...seen.entries()].sort((a, b) => a[1].localeCompare(b[1]))
  }, [lists])
  const shown = (lists || []).filter((l) => !srcFilter || (l.source || '') === srcFilter)

  return (
    <div className="dp-card">
      <div className="dp-head">
        <div>
          <h3>Lists</h3>
          <p className="dp-sub" style={{ margin: '4px 0 0', color: 'var(--text-muted)', fontSize: 13 }}>
            People and company lists from your jobs and extension captures. A record is kept once, even if it is in many lists.
          </p>
        </div>
        <button className="btn btn-p btn-sm" onClick={create} data-testid="new-list">New list</button>
      </div>

      {sources.length > 1 && (
        <div className="dp-filter" data-testid="source-filter">
          <button className={'dp-chip' + (srcFilter === '' ? ' on' : '')} onClick={() => setSrcFilter('')}>All</button>
          {sources.map(([key, label]) => (
            <button key={key || 'unknown'} className={'dp-chip' + (srcFilter === key ? ' on' : '')} onClick={() => setSrcFilter(key)}>{label}</button>
          ))}
        </div>
      )}

      {err && <div className="dp-err" style={{ marginTop: 10 }}>{err}</div>}
      <div className="dp-tablewrap">
        <table className="dp-table" data-testid="lists-table">
          <thead>
            <tr><th>Name</th><th>Source</th><th className="num">Count</th><th>Updated</th><th></th></tr>
          </thead>
          <tbody>
            {lists == null && <tr><td colSpan={5} className="dp-empty">Loading…</td></tr>}
            {lists && shown.length === 0 && (
              <tr><td colSpan={5} className="dp-empty">{srcFilter ? 'No lists from that source.' : 'No lists yet. Create one, or save leads from a job or the extension.'}</td></tr>
            )}
            {shown.map((l) => (
              <tr key={l.id}>
                <td><button className="dp-link" onClick={() => nav('leads?list=' + encodeURIComponent(l.id))}>{l.name}</button></td>
                <td><SourceBadge source={l.source} /></td>
                <td className="num">{fmtNum(l.count)}</td>
                <td className="dp-muted" style={{ fontSize: 12.5 }}>{timeAgo(l.updatedAt)}</td>
                <td style={{ textAlign: 'right' }}>
                  <div className="dp-row" style={{ justifyContent: 'flex-end', gap: 6, flexWrap: 'nowrap' }}>
                    <button className="btn btn-g btn-sm" onClick={() => csv(l)} disabled={!l.count}>CSV</button>
                    <button className="btn btn-g btn-sm" onClick={() => rename(l)}>Rename</button>
                    <button className="btn btn-g btn-sm" onClick={() => remove(l)}>Delete</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

export default function Lists({ nav, query }) {
  const listId = query?.get('list') || ''
  const [dialog, ask] = useDialog()
  return (
    <div className="dp">
      {dialog}
      {listId ? <ListView id={listId} nav={nav} ask={ask} /> : <AllLists nav={nav} ask={ask} />}
    </div>
  )
}
