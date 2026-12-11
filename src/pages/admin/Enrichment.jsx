import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Modal from '../../components/Modal.jsx'
import { useToast } from '../../store/ToastProvider.jsx'
import { adminData } from '../../lib/adminData.js'
import { IconGlobe, IconKeyOutline, IconPlus, IconTrash, IconRetry, IconWarn, IconUpload } from '../../lib/icons.jsx'

// ─────────────────────────────────────────────────────────────────────────────
//  Enrichment on the Admin page: the provider logins (Lusha, ContactOut,
//  SalesQL) and the proxies Server 2 uses to find each lead's email domain.
//  Stored on the data server, sealed for Server 2; cookies, tokens and proxy
//  passwords are never shown again once saved.
// ─────────────────────────────────────────────────────────────────────────────

const PROVIDERS = [
  { id: 'lusha', name: 'Lusha' },
  { id: 'contactout', name: 'ContactOut' },
  { id: 'salesql', name: 'SalesQL' },
]
const providerName = (id) => (PROVIDERS.find((p) => p.id === id) || { name: id }).name

const HOW_TO = {
  lusha: [
    'In a separate browser profile, sign in at lusha.com and open the dashboard.',
    'Export the cookies with a cookie extension (Cookie-Editor → Export → JSON).',
    'Paste the export here, then close that profile without signing out.',
  ],
  contactout: [
    'In a separate browser profile, sign in at contactout.com and open the dashboard.',
    'Export the cookies with a cookie extension (Cookie-Editor → Export → JSON).',
    'Paste the export here, then close that profile without signing out.',
  ],
  salesql: [
    'Signed in at app.salesql.com, open the developer tools → Network.',
    'Pick a request to api.salesql.com and copy what follows "Token " in its Authorization header.',
    'Paste it here.',
  ],
}
const PLACEHOLDER = {
  lusha: 'Paste the cookies: Cookie-Editor JSON, a cookies.txt file or a Cookie: header',
  contactout: 'Paste the cookies: Cookie-Editor JSON, a cookies.txt file or a Cookie: header',
  salesql: 'Paste the token',
}

function ago(s) {
  if (!s) return ''
  const m = Math.round((Date.now() - new Date(s).getTime()) / 60000)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} h ago`
  return new Date(s).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
const clock = (s) => new Date(s).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })

// What the login's state means, for a person.
function stateOf(a) {
  switch (a.state) {
    case 'ok': return a.lastOkAt ? { label: 'Working', tone: 'good', hint: `Last answer ${ago(a.lastOkAt)}` } : { label: 'Ready', tone: 'good', hint: 'Not used yet' }
    case 'cooldown': return { label: a.cooldownUntil ? `Resting till ${clock(a.cooldownUntil)}` : 'Resting', tone: 'warn', hint: a.lastError || 'Rate limited by the provider' }
    case 'signed_out': return { label: 'Signed out', tone: 'bad', hint: 'Sign in again and use Replace login' }
    case 'error': return { label: 'Error', tone: 'bad', hint: a.lastError || '' }
    case 'disabled': return { label: 'Off', tone: 'off', hint: 'Switched off here' }
    case 'no_login': return { label: 'No login', tone: 'off', hint: 'Use Replace login' }
    case 'no_proxy': return { label: 'Needs a proxy', tone: 'warn', hint: 'Give it a proxy: each login is used only through its own' }
    default: return { label: a.state || '—', tone: 'off', hint: a.lastError || '' }
  }
}
function proxyStateOf(p) {
  if (p.status === 'ok') return { label: 'OK', tone: 'good' }
  if (p.status === 'failing') return { label: 'Failing', tone: 'bad' }
  return { label: 'Off', tone: 'off' }
}
const canUse = (provider, p) => provider !== 'salesql' || p.scheme === 'http' || p.scheme === 'https'

function Badge({ tone, children, title }) {
  return <span className={`en-badge ${tone}`} title={title || undefined}>{children}</span>
}

// ── data ─────────────────────────────────────────────────────────────────────
function useEnrichment() {
  const [status, setStatus] = useState(null)
  const [accounts, setAccounts] = useState([])
  const [proxies, setProxies] = useState([])
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const busy = useRef(false)

  const refresh = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      const [s, a, p] = await Promise.all([adminData.status(), adminData.accounts(), adminData.proxies()])
      setStatus(s); setAccounts(a); setProxies(p); setError('')
    } catch (e) {
      setError(e.message || 'Could not load the enrichment settings.')
    } finally {
      busy.current = false
      setLoaded(true)
    }
  }, [])

  useEffect(() => {
    refresh()
    const tick = () => { if (!document.hidden) refresh() }
    const t = setInterval(tick, 30000)
    window.addEventListener('focus', tick)
    return () => { clearInterval(t); window.removeEventListener('focus', tick) }
  }, [refresh])

  return { status, accounts, proxies, error, loaded, refresh }
}

// ── the section ──────────────────────────────────────────────────────────────
export default function Enrichment({ tab }) {
  const { status, accounts, proxies, error, loaded, refresh } = useEnrichment()

  if (!loaded) return <div className="sbox"><div className="profile-empty">Loading…</div><EnrichmentStyles /></div>
  if (error && !status) {
    return (
      <div className="sbox">
        <div className="en-alert bad"><IconWarn /><div><b>Can't reach the enrichment settings.</b> {error}</div></div>
        <button className="btn btn-g btn-sm" onClick={refresh}><IconRetry /> Try again</button>
        <EnrichmentStyles />
      </div>
    )
  }
  return (
    <>
      <Overview status={status} accounts={accounts} proxies={proxies} />
      {tab === 'proxies'
        ? <Proxies proxies={proxies} sealing={status?.sealing} refresh={refresh} />
        : <Logins accounts={accounts} proxies={proxies} sealing={status?.sealing} refresh={refresh} />}
      <EnrichmentStyles />
    </>
  )
}

function Overview({ status, accounts, proxies }) {
  const usable = PROVIDERS.map((p) => ({ ...p, n: accounts.filter((a) => a.provider === p.id && a.usable && a.state === 'ok').length }))
  const free = proxies.filter((p) => p.status === 'ok' && !p.account).length
  return (
    <>
      {status && !status.sealing && (
        <div className="en-alert warn" data-testid="sealing-missing">
          <IconWarn />
          <div>
            <b>Server 2's public key isn't set yet, so logins and proxies can't be saved.</b> On Server 2 run{' '}
            <code>docker compose run --rm enrich node src/keys.js --public</code>, put the line it prints into Server 1's{' '}
            <code>/opt/coldcast-data/.env</code> and restart the data server.
          </div>
        </div>
      )}
      <div className="en-stats">
        {usable.map((p) => (
          <div key={p.id} className="en-stat">
            <span className="en-stat-k">{p.name}</span>
            <span className="en-stat-v">{p.n}</span>
            <span className="en-stat-s">{p.n === 1 ? 'login working' : 'logins working'}</span>
          </div>
        ))}
        <div className="en-stat">
          <span className="en-stat-k">Proxies</span>
          <span className="en-stat-v">{free}</span>
          <span className="en-stat-s">free of {proxies.length}</span>
        </div>
        <div className="en-stat">
          <span className="en-stat-k">Email domains</span>
          <span className="en-stat-v">{(status?.emailDomains?.last24h ?? 0).toLocaleString()}</span>
          <span className="en-stat-s">found in 24 h · {((status?.queue?.queued ?? 0) + (status?.queue?.leased ?? 0)).toLocaleString()} waiting</span>
        </div>
      </div>
    </>
  )
}

// ── provider logins ──────────────────────────────────────────────────────────
function Logins({ accounts, proxies, sealing, refresh }) {
  const toast = useToast()
  const [adding, setAdding] = useState(false)
  const [replacing, setReplacing] = useState(null)

  const setProxy = async (a, value) => {
    try {
      await adminData.updateAccount(a.id, { proxyId: value === '' ? null : value })
      toast(value === '' ? 'Proxy taken away' : 'Proxy changed', 'ok')
      refresh()
    } catch (e) { toast(e.message, 'err') }
  }
  const toggle = async (a) => {
    try {
      await adminData.updateAccount(a.id, { enabled: !a.enabled })
      toast(a.enabled ? `${a.label} switched off` : `${a.label} switched on`, 'ok')
      refresh()
    } catch (e) { toast(e.message, 'err') }
  }
  const remove = async (a) => {
    if (!window.confirm(`Delete the login "${a.label}"? Its proxy becomes free. Server 2 stops using it within a minute.`)) return
    try { await adminData.deleteAccount(a.id); toast('Login deleted', 'ok'); refresh() } catch (e) { toast(e.message, 'err') }
  }

  return (
    <div className="sbox" data-testid="logins">
      <div className="sbox-h en-h">
        <div className="sbox-ic"><IconKeyOutline /></div>
        <h3>Provider logins <span className="en-count">({accounts.length})</span></h3>
        <button className="btn btn-p btn-sm en-h-btn" onClick={() => setAdding(true)} disabled={!sealing}><IconPlus /> Add login</button>
      </div>
      <p>
        Each lead's email domain is asked of Lusha first, then ContactOut, then SalesQL, until one knows it.
        Each login is used only through its own proxy, from its own browser profile on Server 2.
      </p>
      {accounts.length === 0 ? (
        <div className="profile-empty">No logins yet. Add the proxies first, then a login per provider account.</div>
      ) : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead>
              <tr><th>Login</th><th>Provider</th><th>State</th><th>Proxy</th><th>Uploaded</th><th>Today</th><th className="adm-actions-h">Actions</th></tr>
            </thead>
            <tbody>
              {accounts.map((a) => {
                const st = stateOf(a)
                const options = proxies.filter((p) => p.status === 'ok' && !p.account && canUse(a.provider, p))
                return (
                  <tr key={a.id} data-testid={`login-${a.id}`}>
                    <td className="adm-name">{a.label}{a.label !== a.id && <div className="adm-sub">{a.id}</div>}</td>
                    <td>{providerName(a.provider)}</td>
                    <td>
                      <Badge tone={st.tone} title={st.hint}>{st.label}</Badge>
                      {st.tone === 'bad' && st.hint && <div className="adm-sub en-why">{st.hint}</div>}
                    </td>
                    <td>
                      <select className="en-select" value={a.proxy ? a.proxy.id : ''} onChange={(e) => setProxy(a, e.target.value)} aria-label={`Proxy for ${a.label}`}>
                        <option value="">No proxy</option>
                        {a.proxy && <option value={a.proxy.id}>{a.proxy.label}{a.proxy.status !== 'ok' ? ` (${a.proxy.status})` : ''}</option>}
                        {options.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                      </select>
                    </td>
                    <td>
                      <div>{a.login.note || '—'}</div>
                      <div className="adm-sub">
                        {ago(a.login.updatedAt)}
                        {a.provider !== 'salesql' && a.login.version > 0 && (a.login.inProfile ? ' · in its profile' : ' · not in its profile yet')}
                      </div>
                    </td>
                    <td className="en-num">{(a.callsToday ?? 0).toLocaleString()} <span className="adm-sub">/ {a.perDay.toLocaleString()}</span></td>
                    <td>
                      <div className="adm-actions">
                        <button className="btn btn-g btn-sm" onClick={() => setReplacing(a)} disabled={!sealing}>Replace login</button>
                        <button className="btn btn-g btn-sm" onClick={() => toggle(a)}>{a.enabled ? 'Switch off' : 'Switch on'}</button>
                        <button className="btn btn-d btn-sm" onClick={() => remove(a)} aria-label={`Delete ${a.label}`}><IconTrash /></button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      <LoginModal open={adding} onClose={() => setAdding(false)} proxies={proxies} onSaved={refresh} />
      <LoginModal open={!!replacing} account={replacing} onClose={() => setReplacing(null)} proxies={proxies} onSaved={refresh} />
    </div>
  )
}

// Add a login, or replace the cookies / token of one (account given).
function LoginModal({ open, onClose, account, proxies, onSaved }) {
  const toast = useToast()
  const [provider, setProvider] = useState('lusha')
  const [login, setLogin] = useState('')
  const [busy, setBusy] = useState(false)
  const [warnings, setWarnings] = useState(null)

  useEffect(() => {
    if (!open) return
    setProvider(account ? account.provider : 'lusha'); setLogin(''); setWarnings(null); setBusy(false)
  }, [open, account])

  const prov = account ? account.provider : provider
  const free = useMemo(() => proxies.filter((p) => p.status === 'ok' && !p.account && canUse(prov, p)), [proxies, prov])
  const close = () => { setLogin(''); onClose() }

  const submit = async (e) => {
    e.preventDefault()
    if (!login.trim()) return toast(prov === 'salesql' ? 'Paste the token' : 'Paste the cookies', 'err')
    setBusy(true)
    try {
      let r
      if (account) {
        r = await adminData.replaceLogin(account.id, login)
      } else {
        // Just the login: it gets a free proxy (or the next one uploaded) and the default limits.
        r = await adminData.createAccount({ provider, login })
      }
      setLogin('')   // don't keep the secret around
      onSaved()
      const w = (r && r.warnings) || []
      if (w.length) setWarnings({ name: r.account ? r.account.label : '', list: w })
      else { toast(account ? 'Login replaced' : 'Login added', 'ok'); onClose() }
    } catch (err) {
      toast(err.message, 'err')
    } finally {
      setBusy(false)
    }
  }

  const title = account ? `Replace login: ${account.label}` : 'Add a provider login'
  if (warnings) {
    return (
      <Modal open={open} onClose={close} title={account ? 'Login replaced' : 'Login added'} width={560}>
        <p className="en-p">Saved {warnings.name && <b>{warnings.name}</b>}. Check these before you rely on it:</p>
        <ul className="en-warnings" data-testid="login-warnings">{warnings.list.map((w, i) => <li key={i}>{w}</li>)}</ul>
        <div className="en-foot"><button className="btn btn-p" onClick={close}>Done</button></div>
      </Modal>
    )
  }
  return (
    <Modal open={open} onClose={close} title={title} width={600}>
      <form onSubmit={submit} className="en-form" autoComplete="off">
        {!account && (
          <div>
            <label className="adm-l">Provider</label>
            <div className="en-seg" role="radiogroup" aria-label="Provider">
              {PROVIDERS.map((p) => (
                <button type="button" key={p.id} role="radio" aria-checked={provider === p.id} className={provider === p.id ? 'on' : ''} onClick={() => setProvider(p.id)}>{p.name}</button>
              ))}
            </div>
          </div>
        )}
        <ol className="en-steps">{HOW_TO[prov].map((s, i) => <li key={i}>{s}</li>)}</ol>
        <div>
          <label className="adm-l" htmlFor="en-login">{prov === 'salesql' ? 'Token' : 'Cookies'}</label>
          <textarea id="en-login" className="adm-inp en-secret" rows={prov === 'salesql' ? 2 : 6} value={login} onChange={(e) => setLogin(e.target.value)}
            placeholder={PLACEHOLDER[prov]} spellCheck={false} autoCorrect="off" autoCapitalize="off" data-lpignore="true" />
          <div className="en-note">Sent once over HTTPS and sealed for Server 2; it can't be shown again. Paste it only here, never in a chat or an email.</div>
        </div>
        {!account && (
          <div className="en-note en-proxynote" data-testid="login-proxy-note">
            {free.length
              ? `It gets one of the ${free.length} free ${free.length === 1 ? 'proxy' : 'proxies'} automatically.`
              : 'No free proxy yet: it gets the next one you upload, and waits until then.'}
          </div>
        )}
        <div className="en-foot">
          <button type="button" className="btn btn-g" onClick={close}>Cancel</button>
          <button type="submit" className="btn btn-p" disabled={busy}>{busy ? 'Saving…' : account ? 'Replace login' : 'Save login'}</button>
        </div>
      </form>
    </Modal>
  )
}

// ── proxies ──────────────────────────────────────────────────────────────────
// The lines the server reads (it skips blank lines and # comments), with their
// line numbers in what was pasted or uploaded: the server numbers only these.
function proxyLines(text) {
  const out = []
  String(text || '').split(/\r?\n/).forEach((l, i) => {
    const t = l.trim()
    if (t && !t.startsWith('#')) out.push({ n: i + 1, text: l })
  })
  return out
}
const MAX_FILE = 256 * 1024   // the data server reads at most this much per request

function Proxies({ proxies, sealing, refresh }) {
  const toast = useToast()
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [dragging, setDragging] = useState(false)
  const fileInput = useRef(null)

  // Sends a list (pasted, or a file's contents). Lines that can't be read come
  // back with their own line numbers; when pasted, only those stay in the box.
  const submit = async (list, file) => {
    const lines = proxyLines(list)
    if (!lines.length) return toast(file ? `${file} has no proxies in it` : 'Paste one proxy per line', 'err')
    setBusy(true); setResult(null)
    try {
      const r = await adminData.addProxies(list)
      const errors = (r.errors || []).map((x) => ({ ...x, line: (lines[x.line - 1] || { n: x.line }).n }))
      setResult({ ...r, errors, file })
      if (!file) {
        const bad = new Set(errors.map((x) => x.line))
        setText(lines.filter((l) => bad.has(l.n)).map((l) => l.text).join('\n'))
      }
      toast(`${r.added} ${r.added === 1 ? 'proxy' : 'proxies'} added`, r.added ? 'ok' : 'err')
      refresh()
    } catch (err) { toast(err.message, 'err') } finally { setBusy(false) }
  }
  const add = (e) => { e.preventDefault(); submit(text, null) }

  // A .txt file (e.g. Webshare's download): read here, sent like a paste.
  const upload = async (f) => {
    if (!f || busy || !sealing) return
    if (f.size > MAX_FILE) return toast(`${f.name} is too big: at most 256 KB (about 2,000 proxies) at a time`, 'err')
    if (f.type && !/^text\/|^application\/(octet-stream|vnd\.ms-excel)$/.test(f.type) && !/\.(txt|csv|list)$/i.test(f.name)) {
      return toast(`${f.name} isn't a text file: upload a .txt with one proxy per line`, 'err')
    }
    let content
    try { content = await f.text() } catch { return toast(`Could not read ${f.name}`, 'err') }
    await submit(content, f.name)
  }
  const onPick = (e) => { const f = e.target.files && e.target.files[0]; e.target.value = ''; upload(f) }
  const onDrop = (e) => { e.preventDefault(); setDragging(false); upload(e.dataTransfer.files && e.dataTransfer.files[0]) }
  const onDrag = (e) => { e.preventDefault(); if (sealing && !busy) setDragging(e.type !== 'dragleave') }
  const toggle = async (p) => {
    const on = p.status !== 'ok'
    try { await adminData.setProxyEnabled(p.id, on); toast(on ? 'Proxy switched on' : 'Proxy switched off', 'ok'); refresh() } catch (e) { toast(e.message, 'err') }
  }
  const remove = async (p) => {
    const who = p.account ? ` ${p.account.label} is left without a proxy and waits for another.` : ''
    if (!window.confirm(`Delete ${p.label}?${who}`)) return
    try { await adminData.deleteProxy(p.id); toast('Proxy deleted', 'ok'); refresh() } catch (e) { toast(e.message, 'err') }
  }

  return (
    <div className="sbox" data-testid="proxies">
      <div className="sbox-h en-h">
        <div className="sbox-ic"><IconGlobe /></div>
        <h3>Proxies <span className="en-count">({proxies.length})</span></h3>
      </div>
      <p>One login per proxy, so each login always comes from the same address. Use residential or static proxies; SalesQL needs http or https.</p>
      <div className={`en-drop${dragging ? ' on' : ''}${!sealing || busy ? ' off' : ''}`} data-testid="proxy-drop"
        onDragEnter={onDrag} onDragOver={onDrag} onDragLeave={onDrag} onDrop={onDrop}>
        <IconUpload />
        <div>
          <b>{busy ? 'Uploading…' : 'Drop a proxy list here'}</b>
          <span>A .txt file with one proxy per line, like Webshare's download (up to 2,000)</span>
        </div>
        <button type="button" className="btn btn-g btn-sm" onClick={() => fileInput.current && fileInput.current.click()} disabled={busy || !sealing}>Choose file</button>
        <input ref={fileInput} type="file" accept=".txt,.csv,.list,text/plain" onChange={onPick} hidden aria-label="Proxy list file" />
      </div>
      <div className="en-or"><span>or paste them</span></div>
      <form onSubmit={add} className="en-form en-addproxy" autoComplete="off">
        <textarea className="adm-inp en-secret" rows={4} value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} disabled={!sealing}
          placeholder={'One per line:\nuser:pass@host:port\nhost:port:user:pass\nsocks5://user:pass@host:port'} aria-label="Proxies, one per line" data-lpignore="true" />
        <div className="en-row">
          <span className="en-note">Passwords are sealed for Server 2 and never shown again. Logins without a proxy get one of the new ones.</span>
          <button type="submit" className="btn btn-p btn-sm" disabled={busy || !sealing}><IconPlus /> {busy ? 'Adding…' : 'Add proxies'}</button>
        </div>
        {result && (
          <div className="en-result" data-testid="proxy-result">
            {result.file && <>From <b>{result.file}</b>: </>}{result.added} added{result.duplicates ? `, ${result.duplicates} already there` : ''}{result.assigned ? `, ${result.assigned} given to logins` : ''}.
            {result.errors && result.errors.length > 0 && (
              <ul>{result.errors.map((x) => <li key={x.line}>Line {x.line}: {x.reason}</li>)}</ul>
            )}
          </div>
        )}
      </form>
      {proxies.length === 0 ? (
        <div className="profile-empty">No proxies yet.</div>
      ) : (
        <div className="adm-table-wrap">
          <table className="adm-table">
            <thead><tr><th>Proxy</th><th>Type</th><th>State</th><th>Used by</th><th>Last problem</th><th className="adm-actions-h">Actions</th></tr></thead>
            <tbody>
              {proxies.map((p) => {
                const st = proxyStateOf(p)
                return (
                  <tr key={p.id} data-testid={`proxy-${p.id}`}>
                    <td className="en-mono">{p.label}</td>
                    <td>{p.scheme}</td>
                    <td><Badge tone={st.tone}>{st.label}</Badge></td>
                    <td>{p.account ? <>{p.account.label}<div className="adm-sub">{providerName(p.account.provider)}</div></> : <span className="en-free">free</span>}</td>
                    <td><div className="en-clip" title={p.lastError || ''}>{p.lastError ? `${p.lastError} · ${ago(p.checkedAt)}` : '—'}</div></td>
                    <td>
                      <div className="adm-actions">
                        <button className="btn btn-g btn-sm" onClick={() => toggle(p)}>{p.status === 'ok' ? 'Switch off' : 'Switch on'}</button>
                        <button className="btn btn-d btn-sm" onClick={() => remove(p)} aria-label={`Delete ${p.label}`}><IconTrash /></button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function EnrichmentStyles() {
  return (
    <style>{`
      .en-h{align-items:center}
      .en-h-btn{margin-left:auto}
      .en-count{color:var(--text-muted);font-weight:500;font-size:13px}
      .en-badge{display:inline-flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;font-size:11px;font-weight:700;white-space:nowrap;color:var(--text-muted);background:var(--bg-elev-2)}
      .en-badge::before{content:"";width:6px;height:6px;border-radius:999px;background:currentColor}
      .en-badge.good{color:#047857;background:rgba(4,120,87,.10)}
      .en-badge.warn{color:#b45309;background:rgba(180,83,9,.10)}
      .en-badge.bad{color:#e11d48;background:rgba(225,29,72,.10)}
      .en-why{max-width:220px;white-space:normal}
      .en-select{max-width:240px;padding:6px 8px;background:var(--bg);border:1px solid var(--border-strong);border-radius:8px;color:var(--text);font:inherit;font-size:12.5px}
      .en-num{font-variant-numeric:tabular-nums}
      .en-mono{font-family:var(--mono);font-size:12px;color:var(--text)}
      .en-free{color:var(--text-faint)}
      .en-clip{max-width:260px;overflow:hidden;text-overflow:ellipsis}
      .en-alert{display:flex;gap:12px;align-items:flex-start;border-radius:12px;padding:13px 16px;margin-bottom:16px;font-size:13px;line-height:1.55;color:var(--text)}
      .en-alert svg{width:18px;height:18px;flex-shrink:0;margin-top:1px}
      .en-alert.warn{background:rgba(245,158,11,.10);border:1px solid rgba(245,158,11,.35)}
      .en-alert.warn svg{color:#d97706}
      .en-alert.bad{background:rgba(225,29,72,.07);border:1px solid rgba(225,29,72,.3)}
      .en-alert.bad svg{color:#e11d48}
      .en-alert code{font-family:var(--mono);font-size:11.5px;background:var(--bg-elev-2);padding:1px 6px;border-radius:5px}
      .en-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin-bottom:16px}
      .en-stat{display:flex;flex-direction:column;gap:2px;background:var(--bg);border:1px solid var(--border);border-radius:12px;padding:12px 14px}
      .en-stat-k{font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.6px;color:var(--text-dim)}
      .en-stat-v{font-size:22px;font-weight:750;color:var(--text);font-variant-numeric:tabular-nums;letter-spacing:-.02em}
      .en-stat-s{font-size:12px;color:var(--text-muted)}
      .en-form{display:flex;flex-direction:column;gap:14px}
      .en-addproxy{margin-bottom:8px}
      .en-drop{display:flex;align-items:center;gap:14px;padding:16px 18px;border:1.5px dashed var(--border-strong);border-radius:12px;background:var(--bg-elev-1);transition:border-color .15s,background .15s}
      .en-drop > svg{width:22px;height:22px;color:var(--brand);flex-shrink:0}
      .en-drop > div{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
      .en-drop b{font-size:13.5px;color:var(--text)}
      .en-drop span{font-size:12px;color:var(--text-muted)}
      .en-drop.on{border-color:var(--brand);background:var(--accent-soft)}
      .en-drop.off{opacity:.6}
      .en-or{display:flex;align-items:center;gap:10px;margin:12px 0;color:var(--text-faint);font-size:11.5px;text-transform:uppercase;letter-spacing:.6px}
      .en-or::before,.en-or::after{content:"";flex:1;height:1px;background:var(--border)}
      .adm-inp.en-secret{font-family:var(--mono);font-size:12px;line-height:1.55}
      .en-note{font-size:12px;color:var(--text-muted);line-height:1.5;margin-top:6px}
      .en-row{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
      .en-row .en-note{margin:0}
      .en-result{font-size:13px;color:var(--text);background:var(--bg-elev-2);border:1px solid var(--border);border-radius:10px;padding:10px 14px}
      .en-result ul{margin:6px 0 0;padding-left:18px;color:#b45309}
      .en-seg{display:inline-flex;border:1px solid var(--border-strong);border-radius:10px;overflow:hidden}
      .en-seg button{border:none;background:var(--bg);color:var(--text-muted);font:inherit;font-size:13px;font-weight:600;padding:8px 16px;cursor:pointer}
      .en-seg button+button{border-left:1px solid var(--border-strong)}
      .en-seg button.on{background:var(--brand);color:#fff}
      .en-steps{margin:0;padding-left:20px;font-size:13px;line-height:1.7;color:var(--text-muted)}
      .en-proxynote{margin:-4px 0 0;padding:9px 12px;border-radius:9px;background:var(--bg-elev-2)}
      .en-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
      .en-p{font-size:13.5px;color:var(--text);margin:0 0 10px}
      .en-warnings{margin:0 0 14px;padding-left:20px;font-size:13px;line-height:1.6;color:#b45309}
    `}</style>
  )
}
