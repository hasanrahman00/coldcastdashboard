import { useLayoutEffect, useRef, useState } from 'react'
import { IconLogo, IconLayers, IconZap, IconMailCheck } from '../lib/icons.jsx'

// ─────────────────────────────────────────────────────────────────────────────
//  Shared look for the public sign-in screens (pages/Login.jsx, pages/AuthAction.jsx).
//
//  <AuthLayout view="…">  split screen: brand panel on the left (desktop only),
//                         the form on the right. Changing `view` plays the enter
//                         animation; the form's height animates between views.
//  Everything animated honours prefers-reduced-motion (see .au in index.css).
// ─────────────────────────────────────────────────────────────────────────────

// The dashboard's own product descriptions, condensed for the brand panel.
const FEATURES = [
  { Icon: IconLayers, title: 'Lead lists from Sales Navigator, Apollo & ZoomInfo', sub: 'Scraped in your own browser through the extension, out as a clean CSV.' },
  { Icon: IconZap, title: 'Waterfall enrichment', sub: 'Lusha, ContactOut and SalesQL chained for the most verified work emails.' },
  { Icon: IconMailCheck, title: 'Built-in email verification', sub: 'Syntax, MX, SMTP and catch-all checks before you hit send.' },
]

function Wordmark({ className = '' }) {
  return (
    <div className={'au-wordmark ' + className}>
      <span className="au-mark"><IconLogo /></span>
      <span>Coldcast</span>
    </div>
  )
}

// Keeps a smooth height transition while the content inside changes size.
function AutoHeight({ children }) {
  const inner = useRef(null)
  const [height, setHeight] = useState(null)
  const [animate, setAnimate] = useState(false)

  useLayoutEffect(() => {
    const el = inner.current
    if (!el) return undefined
    setHeight(el.offsetHeight)
    let raf = requestAnimationFrame(() => { raf = requestAnimationFrame(() => setAnimate(true)) })
    if (typeof ResizeObserver === 'undefined') return () => cancelAnimationFrame(raf)
    const ro = new ResizeObserver(() => setHeight(el.offsetHeight))
    ro.observe(el)
    return () => { ro.disconnect(); cancelAnimationFrame(raf) }
  }, [])

  return (
    <div className={'au-auto' + (animate ? ' on' : '')} style={height == null ? undefined : { height }}>
      <div ref={inner}>{children}</div>
    </div>
  )
}

export function AuthLayout({ view, children }) {
  return (
    <div className="au">
      <aside className="au-side">
        <div className="au-orbs" aria-hidden="true"><i /><i /><i /></div>
        <div className="au-gridbg" aria-hidden="true" />
        <Wordmark />
        <div className="au-pitch">
          <span className="au-kicker">B2B lead data, end to end</span>
          <h2>Build lists. Find emails.<br />Send with confidence.</h2>
          <ul className="au-feats">
            {FEATURES.map(({ Icon, title, sub }, i) => (
              <li key={title} style={{ '--i': i }}>
                <span className="au-feat-ic"><Icon /></span>
                <span><b>{title}</b><small>{sub}</small></span>
              </li>
            ))}
          </ul>
        </div>
        <p className="au-side-foot">© {new Date().getFullYear()} Coldcast</p>
      </aside>

      <main className="au-main">
        <div className="au-box">
          <Wordmark className="au-wordmark-m" />
          <AutoHeight>
            <div className="au-view" key={view}>{children}</div>
          </AutoHeight>
        </div>
      </main>
    </div>
  )
}

// Title block. Give `swap` a value that changes with the text to cross-fade it
// without remounting the form underneath (Sign in ⇄ Sign up).
export function AuthHeader({ icon, tone = '', pulse = false, title, sub, swap }) {
  return (
    <div className="au-head">
      {icon && <span className={['au-head-ic', tone && 'au-' + tone, pulse && 'au-pulse'].filter(Boolean).join(' ')}>{icon}</span>}
      <div className={swap !== undefined ? 'au-swap' : undefined} key={swap}>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
    </div>
  )
}

export function Spinner() {
  return <span className="spin au-spin" />
}

export function AuthMsg({ kind = 'err', children }) {
  if (!children) return null
  return (
    <div className={'au-msg ' + (kind === 'ok' ? 'ok' : 'err')} role={kind === 'ok' ? 'status' : 'alert'} key={typeof children === 'string' ? children : undefined}>
      {kind === 'ok' ? <IcCheckCircle /> : <IcAlert />}
      <span>{children}</span>
    </div>
  )
}

// Shows/hides its content with a height + fade transition. Hidden content is
// inert, so it can't be tabbed into.
export function Collapse({ open, children }) {
  return (
    <div className={'au-collapse' + (open ? ' open' : '')} aria-hidden={!open} {...(open ? {} : { inert: '' })}>
      <div>{children}</div>
    </div>
  )
}

export function Field({ id, label, aside, icon, children }) {
  return (
    <div className="au-field">
      <div className="au-label">
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      <div className={'au-input' + (icon ? '' : ' noic')}>
        {icon}
        {children}
      </div>
    </div>
  )
}

export function PasswordField({ id, label, aside, value, onChange, autoComplete, placeholder, autoFocus, after }) {
  const [show, setShow] = useState(false)
  return (
    <div className="au-field">
      <div className="au-label">
        <label htmlFor={id}>{label}</label>
        {aside}
      </div>
      <div className="au-input pw">
        <IcLock />
        <input
          id={id}
          type={show ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          autoComplete={autoComplete}
          placeholder={placeholder}
          autoFocus={autoFocus}
        />
        <button type="button" className="au-eye" onClick={() => setShow((v) => !v)} aria-label={show ? 'Hide password' : 'Show password'} aria-pressed={show}>
          {show ? <IcEyeOff /> : <IcEye />}
        </button>
      </div>
      {after}
    </div>
  )
}

// ── small icons used only by the sign-in screens ────────────────────────────
const svg = (children, props = {}) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...props}>{children}</svg>
)
export const IcLock = () => svg(<><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>)
export const IcEye = () => svg(<><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>)
export const IcEyeOff = () => svg(<><path d="M10.6 5.1A10.6 10.6 0 0 1 12 5c6.4 0 10 7 10 7a17.6 17.6 0 0 1-3.2 4.2M6.6 6.6C3.9 8.4 2 12 2 12s3.6 7 10 7a9.9 9.9 0 0 0 5.4-1.6" /><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2" /><path d="M3 3l18 18" /></>)
export const IcArrow = () => svg(<><path d="M5 12h14" /><path d="M13 6l6 6-6 6" /></>, { className: 'au-arrow' })
export const IcBack = () => svg(<path d="M15 18l-6-6 6-6" />)
export const IcKey = () => svg(<><circle cx="7.5" cy="15.5" r="4.5" /><path d="M10.7 12.3L20 3" /><path d="M16 7l3 3" /><path d="M14 9l2 2" /></>)
export const IcAlert = () => svg(<><circle cx="12" cy="12" r="10" /><path d="M12 8v4" /><path d="M12 16h.01" /></>)
export const IcCheckCircle = () => svg(<><circle cx="12" cy="12" r="10" /><path d="M8 12.5l2.5 2.5L16 9.5" /></>)
export const IcCheck = () => svg(<path d="M5 12.5l4.5 4.5L19 7.5" className="au-draw" />)
export const IcClock = () => svg(<><circle cx="12" cy="12" r="10" /><path d="M12 6v6l4 2" /></>)
export const IcShield = () => svg(<><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" /><path d="M9 12l2 2 4-4" /></>)
