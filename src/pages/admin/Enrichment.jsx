import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import Modal from '../../components/Modal.jsx'
import { useToast } from '../../store/ToastProvider.jsx'
import { adminData } from '../../lib/adminData.js'
import * as ext from '../../lib/extension.js'
import { IconGlobe, IconKeyOutline, IconPlus, IconTrash, IconRetry, IconWarn, IconUpload, IconLayers } from '../../lib/icons.jsx'

// ─────────────────────────────────────────────────────────────────────────────
//  Enrichment on the Admin page: the provider logins (Lusha, ContactOut,
//  SalesQL) and the proxies Server 2 uses to find each lead's email domain.
//  Logins are grouped in browsers: one Nstbrowser profile on Server 2 with its
//  own proxy, holding one login of each provider. Stored on the data server,
//  sealed for Server 2; cookies, tokens and proxy passwords are never shown
//  again once saved. Each login shows its provider account's email, so a
//  signed-out one says which account to log in to again.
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
    'Sign in at app.salesql.com with this account in this browser.',
    'Click "Grab from SalesQL" below — it opens SalesQL and fills in the login.',
    'Check the account email, then Save. (No extension? Copy it by hand instead.)',
  ],
}

// SalesQL keeps its login in app.salesql.com's localStorage, not in cookies, so
// a cookie export doesn't carry it. This bookmark, clicked on app.salesql.com,
// shows { token, uid } ready to copy. It does nothing on any other site.
const SALESQL_BOOKMARK_CODE = `(() => {
  if (!/(^|\\.)salesql\\.com$/.test(location.hostname)) { alert('Open app.salesql.com, signed in, then click this bookmark.'); return; }
  const get = (k) => { const v = localStorage.getItem(k); if (v == null) return ''; try { const p = JSON.parse(v); return typeof p === 'string' || typeof p === 'number' ? String(p) : v; } catch (e) { return v; } };
  const authPage = /(^|\\/)(login|sign[-_]?in|signup|sign[-_]?up|register|forgot|password\\/reset)(\\/|$)/i.test(location.pathname);
  const token = authPage ? '' : get('token');
  if (!token) { alert('Not signed in to SalesQL here: sign in at app.salesql.com, then click this bookmark again.'); return; }
  const out = { token };
  const uid = get('ajs_user_id');
  if (/^[A-Za-z0-9_-]{1,64}$/.test(uid)) out.uid = uid;
  prompt('Your SalesQL login is selected below. Copy it (Ctrl+C, or Cmd+C on a Mac) and paste it on the Coldcast Admin page.', JSON.stringify(out));
})()`
const SALESQL_BOOKMARK = 'javascript:' + encodeURIComponent(SALESQL_BOOKMARK_CODE.replace(/\n\s*/g, ' '))
const PLACEHOLDER = {
  lusha: 'Paste the cookies: Cookie-Editor JSON, a cookies.txt file or a Cookie: header',
  contactout: 'Paste the cookies: Cookie-Editor JSON, a cookies.txt file or a Cookie: header',
  salesql: 'Paste what the "Copy SalesQL login" bookmark showed ({"token":"…","uid":"…"}), or a SalesQL request\'s headers with authorization: Token …',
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
    case 'no_proxy': return { label: 'Needs a proxy', tone: 'warn', hint: 'Its browser has no proxy yet: upload more or pick one' }
    default: return { label: a.state || '—', tone: 'off', hint: a.lastError || '' }
  }
}
function proxyStateOf(p) {
  if (p.status === 'ok') return { label: 'OK', tone: 'good' }
  if (p.status === 'failing') return { label: 'Failing', tone: 'bad' }
  return { label: 'Off', tone: 'off' }
}
const httpProxy = (p) => p.scheme === 'http' || p.scheme === 'https'
const browserName = (id) => `Browser ${id}`
const who = (a) => a.email || a.label

// Where a new login of `provider` goes, as the data server decides it: the
// first browser without one of that provider (SalesQL: whose proxy is http(s)
// or none yet), else a new browser.
function placeFor(provider, browsers, accounts) {
  return browsers.find((b) => !accounts.some((a) => a.browserId === b.id && a.provider === provider)
    && (provider !== 'salesql' || !b.proxy || httpProxy(b.proxy))) || null
}

function Badge({ tone, children, title }) {
  return <span className={`en-badge ${tone}`} title={title || undefined}>{children}</span>
}

// ── data ─────────────────────────────────────────────────────────────────────
function useEnrichment() {
  const [status, setStatus] = useState(null)
  const [accounts, setAccounts] = useState([])
  const [browsers, setBrowsers] = useState([])
  const [proxies, setProxies] = useState([])
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const busy = useRef(false)

  const refresh = useCallback(async () => {
    if (busy.current) return
    busy.current = true
    try {
      const [s, l, p] = await Promise.all([adminData.status(), adminData.logins(), adminData.proxies()])
      setStatus(s); setAccounts(l.accounts); setBrowsers(l.browsers); setProxies(p); setError('')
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

  return { status, accounts, browsers, proxies, error, loaded, refresh }
}

// ── the section ──────────────────────────────────────────────────────────────
export default function Enrichment({ tab }) {
  const { status, accounts, browsers, proxies, error, loaded, refresh } = useEnrichment()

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
      <Overview status={status} accounts={accounts} browsers={browsers} proxies={proxies} />
      {tab === 'proxies'
        ? <Proxies proxies={proxies} accounts={accounts} sealing={status?.sealing} refresh={refresh} />
        : <Logins accounts={accounts} browsers={browsers} proxies={proxies} sealing={status?.sealing} refresh={refresh} />}
      <EnrichmentStyles />
    </>
  )
}

function Overview({ status, accounts, browsers, proxies }) {
  const usable = PROVIDERS.map((p) => ({ ...p, n: accounts.filter((a) => a.provider === p.id && a.usable && a.state === 'ok').length }))
  const free = proxies.filter((p) => p.status === 'ok' && !p.browser).length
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
          <span className="en-stat-k">Browsers</span>
          <span className="en-stat-v">{browsers.length}</span>
          <span className="en-stat-s">{free} free {free === 1 ? 'proxy' : 'proxies'} of {proxies.length}</span>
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

// ── browsers and their logins ────────────────────────────────────────────────
function Logins({ accounts, browsers, proxies, sealing, refresh }) {
  const toast = useToast()
  const [adding, setAdding] = useState(null)        // { provider?, browserId? } while the Add modal is open
  const [replacing, setReplacing] = useState(null)
  const signedOut = accounts.filter((a) => a.state === 'signed_out')

  const setProxy = async (b, value) => {
    try {
      await adminData.updateBrowser(b.id, { proxyId: value === '' ? null : value })
      toast(value === '' ? `${browserName(b.id)} has no proxy now` : `${browserName(b.id)} uses another proxy`, 'ok')
      refresh()
    } catch (e) { toast(e.message, 'err') }
  }
  const toggle = async (a) => {
    try {
      await adminData.updateAccount(a.id, { enabled: !a.enabled })
      toast(a.enabled ? `${who(a)} switched off` : `${who(a)} switched on`, 'ok')
      refresh()
    } catch (e) { toast(e.message, 'err') }
  }
  const remove = async (a) => {
    if (!window.confirm(`Delete the ${providerName(a.provider)} login ${who(a)}? ${browserName(a.browserId)} keeps its proxy for the next ${providerName(a.provider)} login. Server 2 stops using it within a minute.`)) return
    try { await adminData.deleteAccount(a.id); toast('Login deleted', 'ok'); refresh() } catch (e) { toast(e.message, 'err') }
  }
  const removeBrowser = async (b) => {
    if (!window.confirm(`Remove ${browserName(b.id)}? It has no logins; its proxy becomes free.`)) return
    try { await adminData.deleteBrowser(b.id); toast(`${browserName(b.id)} removed`, 'ok'); refresh() } catch (e) { toast(e.message, 'err') }
  }

  return (
    <div className="sbox" data-testid="logins">
      <div className="sbox-h en-h">
        <div className="sbox-ic"><IconKeyOutline /></div>
        <h3>Browsers and logins <span className="en-count">({browsers.length} {browsers.length === 1 ? 'browser' : 'browsers'}, {accounts.length} {accounts.length === 1 ? 'login' : 'logins'})</span></h3>
        <button className="btn btn-p btn-sm en-h-btn" onClick={() => setAdding({})} disabled={!sealing}><IconPlus /> Add login</button>
      </div>
      <p>
        Each browser is one profile on Server 2 with its own proxy, holding one Lusha, one ContactOut and one SalesQL login.
        A new login goes into the first browser without one of its provider. Each lead's email domain is asked of Lusha first,
        then ContactOut, then SalesQL, until one knows it.
      </p>
      {signedOut.length > 0 && (
        <div className="en-alert bad" data-testid="signed-out">
          <IconWarn />
          <div>
            <b>{signedOut.length === 1 ? 'This account is signed out' : `These ${signedOut.length} accounts are signed out`}:</b> log in to it again in your own browser, export the new cookies and use Replace login.
            <ul className="en-out">
              {signedOut.map((a) => (
                <li key={a.id}>
                  <b>{providerName(a.provider)}</b> · <span className="en-email">{who(a)}</span> <span className="adm-sub">({browserName(a.browserId)})</span>
                  <button className="btn btn-g btn-sm" onClick={() => setReplacing(a)} disabled={!sealing}>Replace login</button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {browsers.length === 0 ? (
        <div className="profile-empty">No logins yet. Upload the proxies first, then add a login per provider account.</div>
      ) : browsers.map((b) => (
        <BrowserCard key={b.id} browser={b} accounts={accounts.filter((a) => a.browserId === b.id)} proxies={proxies} sealing={sealing}
          onProxy={(v) => setProxy(b, v)} onAdd={(provider) => setAdding({ provider, browserId: b.id })} onReplace={setReplacing}
          onToggle={toggle} onDelete={remove} onRemove={() => removeBrowser(b)} />
      ))}
      <LoginModal open={!!adding} preset={adding} onClose={() => setAdding(null)} accounts={accounts} browsers={browsers} proxies={proxies} onSaved={refresh} />
      <LoginModal open={!!replacing} account={replacing} onClose={() => setReplacing(null)} accounts={accounts} browsers={browsers} proxies={proxies} onSaved={refresh} />
    </div>
  )
}

function BrowserCard({ browser: b, accounts, proxies, sealing, onProxy, onAdd, onReplace, onToggle, onDelete, onRemove }) {
  const hasSalesql = accounts.some((a) => a.provider === 'salesql')
  const options = proxies.filter((p) => p.status === 'ok' && !p.browser && (!hasSalesql || httpProxy(p)))
  const proxyTone = !b.proxy ? 'warn' : b.proxy.status === 'ok' ? 'good' : 'bad'
  return (
    <div className="en-browser" data-testid={`browser-${b.id}`}>
      <div className="en-browser-h">
        <IconLayers />
        <b>{browserName(b.id)}</b>
        <span className={`en-dot ${proxyTone}`} title={!b.proxy ? 'No proxy: its logins wait' : `Proxy ${b.proxy.status}`} />
        <select className="en-select" value={b.proxy ? b.proxy.id : ''} onChange={(e) => onProxy(e.target.value)} aria-label={`Proxy for ${browserName(b.id)}`}>
          <option value="">No proxy</option>
          {b.proxy && <option value={b.proxy.id}>{b.proxy.label}{b.proxy.status !== 'ok' ? ` (${b.proxy.status})` : ''}</option>}
          {options.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
        </select>
        <span className="adm-sub">{b.profileReady ? 'Profile ready on Server 2' : b.profileId ? 'Profile moves to this proxy at its next use' : 'Profile made at its first use'}</span>
        {accounts.length === 0 && <button className="btn btn-g btn-sm en-browser-x" onClick={onRemove}>Remove browser</button>}
      </div>
      <div className="adm-table-wrap">
        <table className="adm-table en-slots">
          <thead>
            <tr><th>Provider</th><th>Account</th><th>State</th><th>Uploaded</th><th>Today</th><th className="adm-actions-h">Actions</th></tr>
          </thead>
          <tbody>
            {PROVIDERS.map((p) => {
              const a = accounts.find((x) => x.provider === p.id)
              if (!a) {
                return (
                  <tr key={p.id} className="en-empty" data-testid={`slot-${b.id}-${p.id}`}>
                    <td>{p.name}</td>
                    <td colSpan={4} className="en-free">No {p.name} login in this browser</td>
                    <td><div className="adm-actions"><button className="btn btn-g btn-sm" onClick={() => onAdd(p.id)} disabled={!sealing}><IconPlus /> Add {p.name}</button></div></td>
                  </tr>
                )
              }
              const st = stateOf(a)
              return (
                <tr key={p.id} data-testid={`login-${a.id}`}>
                  <td>{p.name}</td>
                  <td className="adm-name"><span className="en-email">{a.email || <i className="en-free">no email: add it with Replace login</i>}</span><div className="adm-sub">{a.id}</div></td>
                  <td>
                    <Badge tone={st.tone} title={st.hint}>{st.label}</Badge>
                    {st.tone === 'bad' && st.hint && <div className="adm-sub en-why">{st.hint}</div>}
                  </td>
                  <td>
                    <div>{a.login.note || '—'}</div>
                    <div className="adm-sub">
                      {ago(a.login.updatedAt)}
                      {a.provider !== 'salesql' && a.login.version > 0 && (a.login.inProfile ? ' · in the profile' : ' · not in the profile yet')}
                      {a.provider === 'salesql' && ' · called through this browser\'s proxy'}
                    </div>
                  </td>
                  <td className="en-num">{(a.callsToday ?? 0).toLocaleString()} <span className="adm-sub">/ {a.perDay.toLocaleString()}</span></td>
                  <td>
                    <div className="adm-actions">
                      <button className="btn btn-g btn-sm" onClick={() => onReplace(a)} disabled={!sealing}>Replace login</button>
                      <button className="btn btn-g btn-sm" onClick={() => onToggle(a)}>{a.enabled ? 'Switch off' : 'Switch on'}</button>
                      <button className="btn btn-d btn-sm" onClick={() => onDelete(a)} aria-label={`Delete ${who(a)}`}><IconTrash /></button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

// Add a login (preset: a provider and browser from an empty slot), or replace
// the cookies / token of one (account given).
function LoginModal({ open, onClose, preset, account, accounts, browsers, proxies, onSaved }) {
  const toast = useToast()
  const [provider, setProvider] = useState('lusha')
  const [email, setEmail] = useState('')
  const [login, setLogin] = useState('')
  const [busy, setBusy] = useState(false)
  const [grabbing, setGrabbing] = useState(false)
  const [warnings, setWarnings] = useState(null)

  // Before the form is drawn, so it never shows the last one's provider.
  useLayoutEffect(() => {
    if (!open) return
    setProvider(account ? account.provider : (preset && preset.provider) || 'lusha')
    setEmail(account ? account.email || '' : ''); setLogin(''); setWarnings(null); setBusy(false); setGrabbing(false)
  }, [open, account, preset])

  // "Grab from SalesQL": the Coldcast extension reads the login from a signed-in
  // app.salesql.com tab and fills the form. The dashboard can't read salesql.com
  // itself (different origin), and the token is sealed on Save like a paste.
  const grabSalesql = async () => {
    setGrabbing(true)
    try {
      const r = await ext.salesqlGrab()
      if (!r) return toast('Install or enable the Coldcast extension in this browser, then try again', 'err')
      if (r.needsPermission) return toast('Turn on “SalesQL capture” in the Coldcast extension: click its icon in the toolbar, Enable, then Grab again', 'err')
      if (r.needsLogin) return toast('Sign in to SalesQL in the tab that just opened, then click Grab again', 'err')
      if (!r.ok || !r.login) return toast((r.error && r.error.message) || 'Could not read the SalesQL login', 'err')
      setLogin(r.login)
      if (r.email && !email.trim()) setEmail(r.email)
      toast(r.email ? 'Grabbed the SalesQL login — check the email and Save' : 'Grabbed the SalesQL login — add the account email and Save', 'ok')
    } catch {
      toast('Could not reach the Coldcast extension', 'err')
    } finally {
      setGrabbing(false)
    }
  }

  const prov = account ? account.provider : provider
  const fixedBrowser = !account && preset && preset.browserId ? preset.browserId : null
  const place = useMemo(() => {
    if (account) return null
    if (fixedBrowser) return browsers.find((b) => b.id === fixedBrowser) || null
    return placeFor(prov, browsers, accounts)
  }, [account, fixedBrowser, prov, browsers, accounts])
  const free = proxies.filter((p) => p.status === 'ok' && !p.browser && (prov !== 'salesql' || httpProxy(p))).length
  const close = () => { setLogin(''); onClose() }

  const placeNote = () => {
    if (place) {
      const others = accounts.filter((a) => a.browserId === place.id).map((a) => providerName(a.provider))
      const next = others.length ? `, next to its ${others.join(' and ')} login${others.length > 1 ? 's' : ''}` : ''
      if (place.proxy) return `Goes into ${browserName(place.id)}${next}, and uses its proxy ${place.proxy.label}.`
      return `Goes into ${browserName(place.id)}${next}. It has no proxy yet: ${free ? 'it gets a free one now.' : 'it waits for the next one you upload.'}`
    }
    return free
      ? `Every browser has a ${providerName(prov)} login, so this starts a new browser with one of the ${free} free ${free === 1 ? 'proxy' : 'proxies'}.`
      : `Every browser has a ${providerName(prov)} login, so this starts a new browser. No free proxy yet: it waits for the next one you upload.`
  }

  const submit = async (e) => {
    e.preventDefault()
    const mail = email.trim()
    if (!mail) return toast('Enter the account email', 'err')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) return toast('The account email is not an email address', 'err')
    if (!account && !login.trim()) return toast(prov === 'salesql' ? 'Paste the SalesQL login' : 'Paste the cookies', 'err')
    if (account && !login.trim() && mail === (account.email || '')) return toast(prov === 'salesql' ? 'Paste the new SalesQL login' : 'Paste the new cookies', 'err')
    setBusy(true)
    try {
      let r = {}
      if (account) {
        if (mail !== (account.email || '')) await adminData.updateAccount(account.id, { email: mail })
        if (login.trim()) r = await adminData.replaceLogin(account.id, login)
      } else {
        // The login and its account's email: the data server picks its browser (or the one from the slot).
        r = await adminData.createAccount({ provider, email: mail, login, ...(fixedBrowser ? { browserId: fixedBrowser } : {}) })
      }
      setLogin('')   // don't keep the secret around
      onSaved()
      const w = (r && r.warnings) || []
      const where = r && r.account ? ` in ${browserName(r.account.browserId)}` : ''
      if (w.length) setWarnings({ name: `${providerName(prov)} · ${mail}${where}`, list: w })
      else { toast(account ? (login.trim() ? 'Login replaced' : 'Account email saved') : `Login added${where}`, 'ok'); onClose() }
    } catch (err) {
      toast(err.message, 'err')
    } finally {
      setBusy(false)
    }
  }

  const title = account
    ? `Replace login: ${providerName(account.provider)} · ${who(account)}`
    : fixedBrowser ? `Add a ${providerName(prov)} login to ${browserName(fixedBrowser)}` : 'Add a provider login'
  if (warnings) {
    return (
      <Modal open={open} onClose={close} title={account ? 'Login replaced' : 'Login added'} width={560}>
        <p className="en-p">Saved <b>{warnings.name}</b>. Check these before you rely on it:</p>
        <ul className="en-warnings" data-testid="login-warnings">{warnings.list.map((w, i) => <li key={i}>{w}</li>)}</ul>
        <div className="en-foot"><button className="btn btn-p" onClick={close}>Done</button></div>
      </Modal>
    )
  }
  return (
    <Modal open={open} onClose={close} title={title} width={600}>
      <form onSubmit={submit} className="en-form" autoComplete="off">
        {!account && !fixedBrowser && (
          <div>
            <label className="adm-l">Provider</label>
            <div className="en-seg" role="radiogroup" aria-label="Provider">
              {PROVIDERS.map((p) => (
                <button type="button" key={p.id} role="radio" aria-checked={provider === p.id} className={provider === p.id ? 'on' : ''} onClick={() => setProvider(p.id)}>{p.name}</button>
              ))}
            </div>
          </div>
        )}
        <div>
          <label className="adm-l" htmlFor="en-email">Account email</label>
          <input id="en-email" type="email" className="adm-inp" value={email} onChange={(e) => setEmail(e.target.value)}
            placeholder={`The email you sign in to ${providerName(prov)} with`} autoComplete="off" spellCheck={false} data-lpignore="true" />
          <div className="en-note">Shown with the login, so if it signs out you know which {providerName(prov)} account to log in to again.</div>
        </div>
        <ol className="en-steps">{HOW_TO[prov].map((s, i) => <li key={i}>{s}</li>)}</ol>
        {prov === 'salesql' && (
          <div className="en-bm-row">
            <button type="button" className="btn btn-p en-grab" data-testid="salesql-grab" onClick={grabSalesql} disabled={grabbing || busy}>
              <IconKeyOutline /> {grabbing ? 'Grabbing…' : 'Grab from SalesQL'}
            </button>
            <span className="en-note">Opens app.salesql.com and fills in the login for you. Needs the Coldcast extension with “SalesQL capture” turned on (click the extension icon in the toolbar → Enable).</span>
            <details className="en-bm-more en-bm-or">
              <summary>No extension? Copy the login by hand</summary>
              <div className="en-bm-row">
                {/* href set through the ref: React warns about javascript: URLs written in JSX */}
                <a className="en-bm" data-testid="salesql-bookmark" draggable="true" title="Drag me to the bookmarks bar"
                  ref={(el) => { if (el) el.setAttribute('href', SALESQL_BOOKMARK) }}
                  onClick={(e) => { e.preventDefault(); toast('Drag this button to the bookmarks bar, then click it on app.salesql.com', 'ok') }}>
                  <IconKeyOutline /> Copy SalesQL login
                </a>
                <span className="en-note">Drag it to the bookmarks bar. No bookmarks bar? Press Ctrl+Shift+B (Cmd+Shift+B on a Mac).</span>
                <span className="en-note en-bm-or" data-testid="salesql-headers-note">
                  Or paste request headers instead: in DevTools → Network, a request to api.salesql.com with an <code>authorization: Token …</code> header
                  (copy its request headers, or Copy as cURL). Only the token is kept; the cookies and other headers are dropped.
                </span>
              </div>
            </details>
          </div>
        )}
        <div>
          <label className="adm-l" htmlFor="en-login">{prov === 'salesql' ? 'SalesQL login' : 'Cookies'}</label>
          <textarea id="en-login" className="adm-inp en-secret" rows={prov === 'salesql' ? 3 : 6} value={login} onChange={(e) => setLogin(e.target.value)}
            placeholder={account ? `${PLACEHOLDER[prov]} (leave empty to change only the email)` : PLACEHOLDER[prov]} spellCheck={false} autoCorrect="off" autoCapitalize="off" data-lpignore="true" />
          <div className="en-note">Sent once over HTTPS and sealed for Server 2; it can't be shown again. Paste it only here, never in a chat or an email.</div>
        </div>
        {!account && <div className="en-note en-proxynote" data-testid="login-place-note">{placeNote()}</div>}
        <div className="en-foot">
          <button type="button" className="btn btn-g" onClick={close}>Cancel</button>
          <button type="submit" className="btn btn-p" disabled={busy}>{busy ? 'Saving…' : account ? 'Save' : 'Save login'}</button>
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

function Proxies({ proxies, accounts, sealing, refresh }) {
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
    const left = p.browser ? ` ${browserName(p.browser.id)} is left without a proxy, and its logins wait for another.` : ''
    if (!window.confirm(`Delete ${p.label}?${left}`)) return
    try { await adminData.deleteProxy(p.id); toast('Proxy deleted', 'ok'); refresh() } catch (e) { toast(e.message, 'err') }
  }

  return (
    <div className="sbox" data-testid="proxies">
      <div className="sbox-h en-h">
        <div className="sbox-ic"><IconGlobe /></div>
        <h3>Proxies <span className="en-count">({proxies.length})</span></h3>
      </div>
      <p>One proxy per browser, so each browser's three logins always come from the same address. Use residential or static proxies; a browser with a SalesQL login needs http or https.</p>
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
          <span className="en-note">Passwords are sealed for Server 2 and never shown again. Browsers without a proxy get one of the new ones.</span>
          <button type="submit" className="btn btn-p btn-sm" disabled={busy || !sealing}><IconPlus /> {busy ? 'Adding…' : 'Add proxies'}</button>
        </div>
        {result && (
          <div className="en-result" data-testid="proxy-result">
            {result.file && <>From <b>{result.file}</b>: </>}{result.added} added{result.duplicates ? `, ${result.duplicates} already there` : ''}{result.assigned ? `, ${result.assigned} given to browsers` : ''}.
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
                    <td>{p.browser
                      ? <>{browserName(p.browser.id)}<div className="adm-sub">{accounts.filter((a) => a.browserId === p.browser.id).map((a) => providerName(a.provider)).join(', ') || 'no logins'}</div></>
                      : <span className="en-free">free</span>}</td>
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
      .en-bm-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px}
      .en-bm-row .en-note{margin:0}
      .en-bm-row .en-bm-or{flex-basis:100%}
      .en-bm{display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border-radius:8px;border:1.5px dashed var(--accent,#5b5bd6);color:var(--accent,#5b5bd6);font-size:13px;font-weight:600;text-decoration:none;cursor:grab;user-select:none;background:transparent}
      .en-bm:active{cursor:grabbing}
      .en-bm svg{width:14px;height:14px}
      .en-grab{gap:7px}
      .en-grab svg{width:15px;height:15px}
      .en-bm-more{flex-basis:100%;font-size:12.5px;color:var(--text-muted)}
      .en-bm-more>summary{cursor:pointer;color:var(--text-muted);font-size:12.5px;width:max-content;user-select:none}
      .en-bm-more[open]>summary{margin-bottom:10px}
      .en-bm-more .en-bm-row{margin-top:2px}
      .en-proxynote{margin:-4px 0 0;padding:9px 12px;border-radius:9px;background:var(--bg-elev-2)}
      .en-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:4px}
      .en-p{font-size:13.5px;color:var(--text);margin:0 0 10px}
      .en-warnings{margin:0 0 14px;padding-left:20px;font-size:13px;line-height:1.6;color:#b45309}
      .en-browser{border:1px solid var(--border);border-radius:12px;margin-top:14px;overflow:hidden}
      .en-browser-h{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 14px;background:var(--bg-elev-1);border-bottom:1px solid var(--border)}
      .en-browser-h > svg{width:16px;height:16px;color:var(--brand)}
      .en-browser-h b{font-size:13.5px;color:var(--text)}
      .en-browser-x{margin-left:auto}
      .en-browser .adm-table-wrap{border:none;border-radius:0}
      .en-dot{width:8px;height:8px;border-radius:999px;background:var(--text-faint)}
      .en-dot.good{background:#10b981}
      .en-dot.warn{background:#f59e0b}
      .en-dot.bad{background:#e11d48}
      .en-slots{table-layout:fixed;width:100%;min-width:860px}
      .en-slots th:nth-child(1){width:11%}
      .en-slots th:nth-child(2){width:22%}
      .en-slots th:nth-child(3){width:15%}
      .en-slots th:nth-child(4){width:22%}
      .en-slots th:nth-child(5){width:9%}
      .en-slots td{overflow:hidden;text-overflow:ellipsis}
      .en-slots tr.en-empty td{color:var(--text-faint)}
      .en-email{font-weight:600;color:var(--text);word-break:break-all}
      .en-out{list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px}
      .en-out li{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
      .en-out .btn{margin-left:auto}
    `}</style>
  )
}
