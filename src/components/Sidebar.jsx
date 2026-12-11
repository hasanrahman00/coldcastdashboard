import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../store/AppStore.jsx'
import { IconLogo, IconSearch, IconChevronDown } from '../lib/icons.jsx'
import { NavIcon } from '../lib/navicons.jsx'
import { DATA_PLATFORM } from '../lib/platform.js'

// Nav model. `route` is the real Dashboard.jsx route; a `placeholder` item has no page yet
// (it parks on 'home' and shows a "Soon" badge).
const PRIMARY = [
  { key: 'dashboard', route: 'home', label: 'Dashboard' },
  { key: 'workbench', route: 'home', label: 'Workbench', placeholder: true },
  DATA_PLATFORM
    ? { key: 'leads', route: 'leads', label: 'Lists' }
    : { key: 'leads', route: 'home', label: 'Leads', placeholder: true },
]
const GROUPS = [
  {
    id: 'scrapers',
    label: 'Scrapers',
    items: [
      { key: 'salesnav', route: 'salesnav', label: 'Sales Navigator' },
      { key: 'company', route: 'company', label: 'Sales Nav Accounts' },
      { key: 'lisearch', route: 'lisearch', label: 'LinkedIn Search' },
      { key: 'post', route: 'post', label: 'Post Engagers' },
    ],
  },
  {
    id: 'enrichment',
    label: 'Enrichment',
    items: [
      { key: 'linkedin', route: 'linkedin', label: 'LinkedIn URL Enrich' },
      { key: 'waterfall', route: 'waterfall', label: 'Waterfall Enrich' },
      { key: 'verify', route: 'verify', label: 'Email Verify' },
      { key: 'domain', route: 'domain', label: 'AI SDR · Domain', tag: 'AI' },
    ],
  },
  {
    id: 'services',
    label: 'Services',
    items: [{ key: 'doneforyou', route: 'services', label: 'Done-for-you' }],
  },
]
// "Done-for-you" lights up on the services hub AND any individual service page it links to.
const SVC_FAMILY = new Set(['services', 'sndeal', 'prospectteam', 'coldinfra', 'requestfeature', 'playbook'])
const FOOTER = [
  { key: 'ext', route: 'ext', label: DATA_PLATFORM ? 'Browsers' : 'Extension' },
  { key: 'billing', route: 'billing', label: 'Billing' },
  { key: 'settings', route: 'set', label: 'Settings' },
]
const ALL_ITEMS = [...PRIMARY, ...GROUPS.flatMap((g) => g.items), ...FOOTER]

// Which groups the user folded away — remembered in this browser only.
const FOLD_KEY = 'cc_nav_folded'
const readFolded = () => {
  try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) || '[]')) } catch { return new Set() }
}
const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent || '')

export default function Sidebar({ route, nav }) {
  const { me, jobs, companyJobs, lisearchJobs, postJobs, enricherJobs, domainJobs } = useApp()
  const username = me?.user?.name || me?.user?.email || me?.user?.username || 'Account'
  // secondsLeft === null → time-expiry disabled (pay-as-you-go); show just the plan, no countdown.
  const noExpiry = me?.secondsLeft == null
  const secondsLeft = me?.secondsLeft ?? 0
  const daysLeft = secondsLeft > 0 ? Math.ceil(secondsLeft / 86400) : 0
  const planLine = noExpiry
    ? 'Pay as you go'
    : (me?.user?.expired || daysLeft <= 0)
      ? 'Access expired'
      : `Pay as you go · ${daysLeft} day${daysLeft === 1 ? '' : 's'} left`

  const counts = {
    salesnav: DATA_PLATFORM ? 0 : (jobs || []).length, company: (companyJobs || []).length,
    lisearch: (lisearchJobs || []).length, post: (postJobs || []).length,
    linkedin: (enricherJobs || []).length, domain: (domainJobs || []).length,
  }

  const [folded, setFolded] = useState(readFolded)
  const toggleGroup = (id) => setFolded((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    try { localStorage.setItem(FOLD_KEY, JSON.stringify([...next])) } catch { /* private mode */ }
    return next
  })

  // ── Quick find: filters the nav; Enter opens the first match; ⌘K / Ctrl+K focuses it ──
  const [query, setQuery] = useState('')
  const findRef = useRef(null)
  useEffect(() => {
    const onKey = (e) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && (e.key || '').toLowerCase() === 'k') {
        e.preventDefault()
        findRef.current?.focus()
        findRef.current?.select()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
  const q = query.trim().toLowerCase()
  const matches = useMemo(
    () => (q ? ALL_ITEMS.filter((it) => !it.placeholder && it.label.toLowerCase().includes(q)) : []),
    [q],
  )
  const go = (r) => { setQuery(''); nav(r) }
  const onFindKey = (e) => {
    if (e.key === 'Enter' && matches[0]) { go(matches[0].route); e.currentTarget.blur() }
    else if (e.key === 'Escape') { setQuery(''); e.currentTarget.blur() }
  }

  const isOn = (it) => (it.key === 'doneforyou'
    ? SVC_FAMILY.has(route)
    : (route === it.route || (it.key === 'ext' && route === 'connect')) && !it.placeholder)

  const item = (it) => {
    const on = isOn(it)
    const n = counts[it.key] || 0
    return (
      <button
        key={it.key}
        type="button"
        className={'snav-item' + (on ? ' on' : '') + (it.placeholder ? ' soon' : '')}
        aria-current={on ? 'page' : undefined}
        aria-label={it.label}
        title={it.label}
        onClick={() => go(it.route)}
      >
        <span className="snav-ic"><NavIcon k={it.key} /></span>
        <span className="snav-label">{it.label}</span>
        {it.placeholder && <span className="snav-soon">Soon</span>}
        {it.tag && <span className="snav-tag">{it.tag}</span>}
        {!it.tag && !it.placeholder && n > 0 && <span className="snav-cnt">{n > 999 ? (n / 1000).toFixed(1) + 'k' : n}</span>}
      </button>
    )
  }

  return (
    <aside className="side">
      <button type="button" className="side-brand" onClick={() => go('home')} title="Home">
        <span className="side-logo"><IconLogo /></span>
        <span className="side-name">Coldcast</span>
      </button>

      <div className="side-find">
        <IconSearch className="sf-ic" />
        <input
          ref={findRef}
          id="side-find"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onFindKey}
          placeholder="Jump to…"
          aria-label="Jump to a page"
          autoComplete="off"
          spellCheck={false}
        />
        {!query && <kbd className="sf-kbd">{IS_MAC ? '⌘K' : 'Ctrl K'}</kbd>}
      </div>

      <nav className="side-nav" aria-label="Navigation">
        {q ? (
          matches.length ? matches.map(item) : <p className="side-empty">No page matches “{query.trim()}”</p>
        ) : (
          <>
            <div className="side-group">{PRIMARY.map(item)}</div>
            {GROUPS.map((g) => {
              const open = !folded.has(g.id)
              // A folded group still shows the page you are on, so you never lose your place.
              const shown = open ? g.items : g.items.filter(isOn)
              return (
                <div className="side-group" key={g.id}>
                  <button
                    type="button"
                    className={'side-cap' + (open ? '' : ' folded')}
                    onClick={() => toggleGroup(g.id)}
                    aria-expanded={open}
                  >
                    <span>{g.label}</span>
                    <IconChevronDown className="sc-cx" />
                  </button>
                  {shown.map(item)}
                </div>
              )
            })}
          </>
        )}
      </nav>

      <div className="side-foot">
        {FOOTER.map(item)}
        <button type="button" className="side-acct" onClick={() => go('set')} title="Account & settings">
          <span className="sa-ava">{(username[0] || '?').toUpperCase()}</span>
          <span className="sa-who">
            <b>{username}</b>
            <span>{planLine}</span>
          </span>
          <IconChevronDown className="sa-cx" />
        </button>
      </div>
    </aside>
  )
}
