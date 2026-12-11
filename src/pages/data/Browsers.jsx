import { useCallback, useEffect, useRef, useState } from 'react'
import { useApp } from '../../store/AppStore.jsx'
import { useToast } from '../../store/ToastProvider.jsx'
import { api } from '../../lib/api.js'
import { data } from '../../lib/dataApi.js'
import { connect, disconnect, openLinkedIn, STATUS } from '../../lib/extension.js'
import { useExtension } from '../../lib/useExtension.js'
import { EXT_STORE_URL } from '../../lib/platform.js'
import { IconPuzzle } from '../../lib/icons.jsx'
import { errText, timeAgo, useDialog } from './util.jsx'
import './data.css'

const isChromium = () => typeof window !== 'undefined' && !!window.chrome
const hasRuntime = () => typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.sendMessage)

function Chip({ tone, children, title }) {
  const cls = tone === 'good' ? 'good' : tone === 'warn' ? 'warn' : tone === 'bad' ? 'bad' : ''
  return <span className={'dp-status ' + cls} title={title}>{children}</span>
}

function linkedinText(li) {
  if (!li || li.state === 'unknown') return { tone: '', text: 'Not checked yet' }
  if (li.state === 'ok') return { tone: 'good', text: li.name ? `Signed in as ${li.name}` : 'Signed in' }
  if (li.state === 'logged_out') return { tone: 'warn', text: 'Signed out' }
  return { tone: 'bad', text: 'Could not check' }
}

// ── This browser: install → connect → status ─────────────────────────────────
function ThisBrowser({ ext, uid, fromInstall, onChanged, ask }) {
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [storeOpened, setStoreOpened] = useState(false)
  const autoRan = useRef(false)

  const run = useCallback(async () => {
    setBusy(true)
    try {
      const r = await connect({
        uid,
        link: (challenge) => api.linkDevice(challenge),
        confirm: (other) => ask.confirm({
          title: 'Move this browser to your account?',
          text: `This browser is connected to another Coldcast account${other.email ? ` (${other.email})` : ''}. Its jobs will stop there and run for you instead.`,
          ok: 'Move it',
        }),
      })
      if (r.cancelled) return
      toast(r.alreadyConnected ? 'This browser is already connected.' : 'Browser connected.', 'ok')
      onChanged()
    } catch (e) {
      toast(errText(e), 'err', 6000)
    } finally {
      setBusy(false)
    }
  }, [uid, ask, toast, onChanged])

  // Fresh install: the extension opened #/connect?from=install. Run Connect on our own, once.
  useEffect(() => {
    if (!fromInstall || autoRan.current || !ext || ext.connected) return
    autoRan.current = true
    run()
  }, [fromInstall, ext, run])

  const drop = async () => {
    const yes = await ask.confirm({
      title: 'Disconnect this browser?',
      text: 'Jobs stop running here. You can connect it again at any time.',
      ok: 'Disconnect', danger: true,
    })
    if (!yes) return
    const r = await disconnect()
    if (r && r.ok === false) toast(errText(r.error), 'err')
    else toast('Browser disconnected.', 'ok')
    onChanged()
  }

  let icon = <IconPuzzle />
  let title, text, chip = null, actions = null

  if (ext === undefined) {
    title = 'Looking for the extension…'
    text = 'One moment.'
  } else if (ext === null) {
    title = 'Add the Coldcast extension'
    if (!isChromium()) {
      text = 'Jobs run in your own browser through the Coldcast extension. It works in Google Chrome (and Edge or Brave). Open this page there.'
    } else {
      text = storeOpened
        ? 'Waiting for the extension. Once it is added, this page picks it up by itself.'
        : 'Jobs run in your own browser through the Coldcast extension. Add it to Chrome, then connect this browser.'
      actions = (
        <>
          {storeOpened && (
            <button className="btn btn-g" onClick={() => (hasRuntime() ? onChanged() : window.location.reload())}>I added it</button>
          )}
          <a className="btn btn-p" href={EXT_STORE_URL} target="_blank" rel="noopener noreferrer" onClick={() => setStoreOpened(true)}>
            Add to Chrome
          </a>
        </>
      )
    }
  } else if (!ext.connected) {
    title = 'Connect this browser'
    text = 'The extension is installed. Connect it to your Coldcast account to run jobs here.'
    chip = <Chip tone="">Not connected</Chip>
    actions = <button className="btn btn-p" onClick={run} disabled={busy} data-testid="connect-btn">{busy ? 'Connecting…' : 'Connect'}</button>
  } else if (ext.account && uid && ext.account.uid && ext.account.uid !== uid) {
    title = 'Connected to another account'
    text = `This browser runs jobs for ${ext.account.email || 'another Coldcast account'}. Move it to your account to run your jobs here.`
    chip = <Chip tone="warn">Other account</Chip>
    actions = <button className="btn btn-p" onClick={run} disabled={busy}>{busy ? 'Connecting…' : 'Connect to my account'}</button>
  } else {
    const st = STATUS[ext.status] || STATUS.connecting
    const li = linkedinText(ext.linkedin)
    title = ext.device?.name || 'This browser'
    text = ext.task ? `Working: ${ext.task.label || 'a job'}` : st.hint
    chip = <Chip tone={st.tone} title={ext.lastError || ''}>{st.label}</Chip>
    actions = (
      <>
        {ext.linkedin?.state !== 'ok' && (
          <button className="btn btn-g" onClick={() => openLinkedIn()}>Sign in to LinkedIn</button>
        )}
        <button className="btn btn-g" onClick={drop}>Disconnect</button>
      </>
    )
    text = (
      <>
        {text}
        <br />
        LinkedIn: {li.text}
        {ext.linkedin?.state === 'ok' && (ext.linkedin.hasSalesNav ? ' · Sales Navigator ✓' : ' · no Sales Navigator')}
      </>
    )
  }

  return (
    <div className="dp-card" data-testid="this-browser">
      <div className="dp-head">
        <div>
          <h3>This browser</h3>
          <p className="dp-sub" style={{ margin: '4px 0 0', color: 'var(--text-muted)', fontSize: 13 }}>
            Jobs open LinkedIn pages in a connected browser, using its LinkedIn sign-in.
          </p>
        </div>
      </div>
      <div className="dp-this">
        <div className="dp-this-ic">{icon}</div>
        <div style={{ minWidth: 0 }}>
          <div className="dp-row" style={{ gap: 8, marginBottom: 2 }}>
            <h4 style={{ margin: 0 }}>{title}</h4>
            {chip}
          </div>
          <p>{text}</p>
        </div>
        <div className="dp-row" style={{ justifyContent: 'flex-end' }}>{actions}</div>
      </div>
    </div>
  )
}

// ── All browsers on the account ──────────────────────────────────────────────
export default function Browsers({ query }) {
  const toast = useToast()
  const { me } = useApp()
  const uid = me?.user?.id || ''
  const ext = useExtension()
  const [dialog, ask] = useDialog()
  const [devices, setDevices] = useState(null)
  const [max, setMax] = useState(null)
  const [online, setOnline] = useState(() => new Map())
  const [err, setErr] = useState('')
  const fromInstall = query?.get('from') === 'install'

  // Fresh install, but this tab was open before it: Chrome only exposes the
  // extension to pages loaded after the install, so load once more.
  useEffect(() => {
    if (fromInstall && isChromium() && !hasRuntime() && !sessionStorage.getItem('cc_install_reload')) {
      sessionStorage.setItem('cc_install_reload', '1')
      window.location.reload()
    }
  }, [fromInstall])

  const load = useCallback(async () => {
    try {
      const [core, live] = await Promise.all([
        api.devices(),
        data.onlineDevices().catch(() => null),
      ])
      setDevices((core && core.devices) || [])
      setMax(core && core.max ? core.max : null)
      if (live) setOnline(new Map(live.map((d) => [d.deviceId, d])))
      setErr('')
    } catch (e) {
      setErr(errText(e))
      setDevices((d) => d || [])
    }
  }, [])

  useEffect(() => {
    load()
    const t = setInterval(() => { if (!document.hidden) load() }, 10_000)
    return () => clearInterval(t)
  }, [load])

  // The extension changed (connected, LinkedIn, …): refresh the list soon after.
  const extKey = ext ? `${ext.connected}|${ext.device?.id}|${ext.status}|${ext.linkedin?.state}` : String(ext)
  useEffect(() => {
    const t = setTimeout(load, 600)
    return () => clearTimeout(t)
  }, [extKey, load])

  const thisId = ext && ext.connected ? ext.device?.id : null

  const remove = async (d) => {
    const yes = await ask.confirm({
      title: `Remove ${d.name || 'this browser'}?`,
      text: 'It stops running jobs and is signed out of Coldcast. To use it again, open the dashboard in it and click Connect.',
      ok: 'Remove', danger: true,
    })
    if (!yes) return
    try {
      await api.removeDevice(d.id)
      if (d.id === thisId) await disconnect()
      toast('Browser removed.', 'ok')
      load()
    } catch (e) {
      toast(errText(e), 'err')
    }
  }

  return (
    <div className="dp">
      {dialog}
      <ThisBrowser ext={ext} uid={uid} fromInstall={fromInstall} onChanged={load} ask={ask} />

      <div className="dp-card">
        <div className="dp-head">
          <div>
            <h3>Your browsers</h3>
            <p className="dp-sub" style={{ margin: '4px 0 0', color: 'var(--text-muted)', fontSize: 13 }}>
              Every browser connected to your account. Jobs run in any online one, or the one you pick.
            </p>
          </div>
          {devices && max ? <span className="dp-faint">{devices.length} of {max} browsers</span> : null}
        </div>
        {err && <div className="dp-err" style={{ marginTop: 10 }}>{err}</div>}
        <div className="dp-tablewrap">
          <table className="dp-table" data-testid="devices-table">
            <thead>
              <tr>
                <th>Browser</th>
                <th>Status</th>
                <th>LinkedIn</th>
                <th>Added</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {devices == null && <tr><td colSpan={5} className="dp-empty">Loading…</td></tr>}
              {devices && devices.length === 0 && (
                <tr><td colSpan={5} className="dp-empty">No browsers yet. Connect this one above.</td></tr>
              )}
              {(devices || []).map((d) => {
                const live = online.get(d.id)
                const li = linkedinText((live && live.linkedin) || d.linkedin)
                const sales = ((live && live.linkedin) || d.linkedin || {}).hasSalesNav
                return (
                  <tr key={d.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>
                        {d.name || 'Browser'}
                        {d.id === thisId && <span className="dp-faint" style={{ marginLeft: 8 }}>this browser</span>}
                      </div>
                      <div className="dp-faint">{[d.browser, d.platform, d.extVersion && `v${d.extVersion}`].filter(Boolean).join(' · ')}</div>
                    </td>
                    <td>
                      {live
                        ? <Chip tone="good">{live.busy ? 'Working' : 'Online'}</Chip>
                        : <span className="dp-muted" style={{ fontSize: 12.5 }}>Offline{d.lastSeenAt ? ` · seen ${timeAgo(d.lastSeenAt)}` : ''}</span>}
                    </td>
                    <td>
                      <div className={li.tone === 'warn' ? 'dp-warn' : ''} style={{ fontSize: 12.5, marginTop: 0 }}>{li.text}</div>
                      {sales && <div className="dp-faint">Sales Navigator</div>}
                    </td>
                    <td className="dp-muted" style={{ fontSize: 12.5 }}>{timeAgo(d.createdAt)}</td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn btn-g btn-sm" onClick={() => remove(d)}>Remove</button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
