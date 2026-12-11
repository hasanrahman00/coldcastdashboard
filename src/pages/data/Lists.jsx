import { useCallback, useEffect, useState } from 'react'
import { useToast } from '../../store/ToastProvider.jsx'
import { data } from '../../lib/dataApi.js'
import LeadsTable, { useLeads } from './LeadsTable.jsx'
import { errText, fmtNum, timeAgo, useDialog } from './util.jsx'
import './data.css'

const nameTaken = (e) => e && e.code === 'name_taken'

// ── One list ─────────────────────────────────────────────────────────────────
function ListView({ id, nav, ask }) {
  const toast = useToast()
  const [list, setList] = useState(null)
  const [err, setErr] = useState('')
  const fetchPage = useCallback((p) => data.listLeads(id, p), [id])
  const L = useLeads(fetchPage, id)

  // There is no GET /v1/lists/:id: find it in the lists.
  const loadList = useCallback(async () => {
    try {
      const d = await data.lists()
      const l = (d.lists || []).find((x) => x.id === id)
      if (!l) setErr('This list does not exist anymore.')
      setList(l || null)
    } catch (e) { setErr(errText(e)) }
  }, [id])
  useEffect(() => { loadList() }, [loadList])

  const rename = async () => {
    const name = await ask.prompt({ title: 'Rename list', label: 'List name', value: list.name, ok: 'Save' })
    if (!name || name === list.name) return
    try { await data.renameList(id, name); toast('List renamed.', 'ok'); loadList() }
    catch (e) { toast(nameTaken(e) ? 'You already have a list with that name.' : errText(e), 'err') }
  }
  const remove = async () => {
    const yes = await ask.confirm({ title: `Delete “${list.name}”?`, text: 'The list goes away. The leads stay in the jobs that found them.', ok: 'Delete', danger: true })
    if (!yes) return
    try { await data.deleteList(id); toast('List deleted.', 'ok'); nav('leads') } catch (e) { toast(errText(e), 'err') }
  }
  const removeSel = async () => {
    const ids = [...L.selected]
    const yes = await ask.confirm({ title: `Remove ${fmtNum(ids.length)} lead${ids.length === 1 ? '' : 's'} from this list?`, ok: 'Remove', danger: true })
    if (!yes) return
    try {
      const r = await data.removeFromList(id, ids)
      toast(`Removed ${fmtNum(r.removed)} lead${r.removed === 1 ? '' : 's'}.`, 'ok')
      L.reload()
      loadList()
    } catch (e) { toast(errText(e), 'err') }
  }
  const csv = async () => { try { await data.listCsv(id, list.name) } catch (e) { toast(errText(e), 'err') } }
  const sel = L.selected.size

  return (
    <div className="dp">
      <div><button className="dp-back" onClick={() => nav('leads')}>← All lists</button></div>
      {err && <div className="dp-card"><div className="dp-err">{err}</div></div>}
      {!list && !err && <div className="dp-card"><div className="dp-empty">Loading…</div></div>}
      {list && (
        <div className="dp-card" data-testid="list-view">
          <div className="dp-head">
            <div>
              <h3>{list.name}</h3>
              <p className="dp-sub" style={{ margin: '4px 0 0', color: 'var(--text-muted)', fontSize: 13 }}>
                {fmtNum(list.count)} lead{list.count === 1 ? '' : 's'} · updated {timeAgo(list.updatedAt)}
              </p>
            </div>
            <div className="dp-row">
              <button className="btn btn-g btn-sm" onClick={rename}>Rename</button>
              <button className="btn btn-g btn-sm" onClick={csv} disabled={!list.count}>Download CSV</button>
              <button className="btn btn-g btn-sm" onClick={remove}>Delete</button>
            </div>
          </div>
          <div className="dp-toolbar" style={{ marginTop: 18 }}>
            <span className="dp-sel">{sel ? `${fmtNum(sel)} selected` : 'Select leads to remove them'}</span>
            <button className="btn btn-g btn-sm" disabled={!sel} onClick={removeSel} data-testid="remove-selected">Remove from list</button>
          </div>
          {L.error && <div className="dp-err">{L.error}</div>}
          <LeadsTable leads={L.leads} selected={L.selected} onToggle={L.toggle} onToggleAll={L.toggleAll}
            hasMore={!!L.next} loading={L.loading} onMore={L.more}
            empty="This list is empty. Open a job and add its leads here." />
        </div>
      )}
    </div>
  )
}

// ── All lists ────────────────────────────────────────────────────────────────
function AllLists({ nav, ask }) {
  const toast = useToast()
  const [lists, setLists] = useState(null)
  const [err, setErr] = useState('')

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
    const yes = await ask.confirm({ title: `Delete “${l.name}”?`, text: 'The list goes away. The leads stay in the jobs that found them.', ok: 'Delete', danger: true })
    if (!yes) return
    try { await data.deleteList(l.id); toast('List deleted.', 'ok'); load() } catch (e) { toast(errText(e), 'err') }
  }
  const csv = async (l) => { try { await data.listCsv(l.id, l.name) } catch (e) { toast(errText(e), 'err') } }

  return (
    <div className="dp-card">
      <div className="dp-head">
        <div>
          <h3>Lists</h3>
          <p className="dp-sub" style={{ margin: '4px 0 0', color: 'var(--text-muted)', fontSize: 13 }}>
            Group leads from your jobs. A lead is kept once, even if it is in many lists.
          </p>
        </div>
        <button className="btn btn-p btn-sm" onClick={create} data-testid="new-list">New list</button>
      </div>
      {err && <div className="dp-err" style={{ marginTop: 10 }}>{err}</div>}
      <div className="dp-tablewrap">
        <table className="dp-table" data-testid="lists-table">
          <thead>
            <tr><th>Name</th><th className="num">Leads</th><th>Updated</th><th></th></tr>
          </thead>
          <tbody>
            {lists == null && <tr><td colSpan={4} className="dp-empty">Loading…</td></tr>}
            {lists && lists.length === 0 && (
              <tr><td colSpan={4} className="dp-empty">No lists yet. Create one, or add leads from a job.</td></tr>
            )}
            {(lists || []).map((l) => (
              <tr key={l.id}>
                <td><button className="dp-link" onClick={() => nav('leads?list=' + encodeURIComponent(l.id))}>{l.name}</button></td>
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
