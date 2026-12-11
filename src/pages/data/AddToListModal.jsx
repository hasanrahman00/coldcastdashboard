import { useEffect, useState } from 'react'
import Modal from '../../components/Modal.jsx'
import { useToast } from '../../store/ToastProvider.jsx'
import { data } from '../../lib/dataApi.js'
import { errText, fmtNum } from './util.jsx'

// Save leads to a list: a whole job ({ jobId }) or chosen people ({ personIds }).
export default function AddToListModal({ open, onClose, source, count, suggestedName }) {
  const toast = useToast()
  const [lists, setLists] = useState(null)
  const [pick, setPick] = useState('new')
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setLists(null)
    setName(suggestedName || '')
    data.lists()
      .then((d) => { setLists(d.lists || []); setPick((d.lists || []).length ? d.lists[0].id : 'new') })
      .catch((e) => { setLists([]); toast(errText(e), 'err') })
  }, [open, suggestedName, toast])

  const save = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      let listId = pick
      let listName = (lists || []).find((l) => l.id === pick)?.name
      if (pick === 'new') {
        const made = await data.createList(name.trim())
        listId = made.list.id
        listName = made.list.name
      }
      const r = source.jobId ? await data.addJobToList(listId, source.jobId) : await data.addPeopleToList(listId, source.personIds)
      toast(r.added ? `Added ${fmtNum(r.added)} lead${r.added === 1 ? '' : 's'} to “${listName}”.` : `They were already in “${listName}”.`, 'ok')
      onClose(true)
    } catch (err) {
      toast(errText(err), 'err')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open={open} onClose={() => onClose(false)} title={`Add ${count != null ? fmtNum(count) + ' ' : ''}lead${count === 1 ? '' : 's'} to a list`} width={460}>
      <form onSubmit={save}>
        {lists == null ? (
          <p className="dp-muted" style={{ fontSize: 13 }}>Loading your lists…</p>
        ) : (
          <div className="dp-pick" role="radiogroup">
            {lists.map((l) => (
              <label key={l.id} className={pick === l.id ? 'on' : ''}>
                <input type="radio" name="dp-list" checked={pick === l.id} onChange={() => setPick(l.id)} />
                {l.name}
                <span className="cnt">{fmtNum(l.count)} leads</span>
              </label>
            ))}
            <label className={pick === 'new' ? 'on' : ''}>
              <input type="radio" name="dp-list" checked={pick === 'new'} onChange={() => setPick('new')} />
              New list
            </label>
          </div>
        )}
        {pick === 'new' && (
          <div className="fg">
            <label htmlFor="dp-newlist">List name</label>
            <input id="dp-newlist" className="dp-input" type="text" value={name} maxLength={120} autoFocus
              onChange={(e) => setName(e.target.value)} placeholder="e.g. CTOs in Berlin" />
          </div>
        )}
        <div className="dp-row" style={{ justifyContent: 'flex-end' }}>
          <button type="button" className="btn btn-g" onClick={() => onClose(false)}>Cancel</button>
          <button type="submit" className="btn btn-p" disabled={busy || lists == null || (pick === 'new' && !name.trim())}>
            {busy ? 'Saving…' : 'Add to list'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
