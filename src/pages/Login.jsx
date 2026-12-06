import { useState, useEffect, useRef } from 'react'
import { IconAtSign, IconUser, IconMailCheck } from '../lib/icons.jsx'
import { googleConfigured, preloadFirebase, googleIdToken, googleErrorMessage } from '../lib/firebase.js'
import { api, getPendingSignup, setPendingSignup, clearPendingSignup } from '../lib/api.js'
import {
  AuthLayout, AuthHeader, AuthMsg, Collapse, Field, PasswordField, Spinner,
  IcArrow, IcBack, IcKey, IcCheck, IcClock,
} from '../components/AuthUI.jsx'

// ─────────────────────────────────────────────────────────────────────────────
//  Sign-in screens (public). One component, four hash routes:
//    #/login          Google or email + password
//    #/signup         create an account (also #trial / #/trial from the marketing site)
//    #/forgot         send a password-reset link
//    #/verify-email   "check your inbox" for an email sign-up not yet verified
//
//  Email + password goes straight to Core (it stores the password and sends our
//  emails through Resend). Google runs the Firebase popup and hands Core the ID
//  token. Either way onLogin receives Core's { token, user, isNew }. An email
//  account — with its free credits — exists only once the address is verified.
//
//  #/login and #/signup are the same form: switching between them keeps what was
//  typed and animates the sign-up-only fields in and out.
// ─────────────────────────────────────────────────────────────────────────────

const go = (route) => { window.location.hash = '#/' + route }

// Google "G" mark, as Google's sign-in branding guidelines specify.
function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" width="18" height="18" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  )
}

const validEmail = (em) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)

// The server's message is already written for people; fall back to a generic one.
const say = (e, fallback = 'Something went wrong — please try again.') => (e && e.message) || fallback

// ── Sign in / Sign up ───────────────────────────────────────────────────────
function SignInOrUp({ mode, onLogin }) {
  const signup = mode === 'signup'
  const withGoogle = googleConfigured()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState('') // '' | 'google' | 'email'
  const [error, setError] = useState('')
  const [hint, setHint] = useState('')

  useEffect(() => { setError(''); setHint('') }, [mode])

  const google = async () => {
    setError('')
    setHint('')
    setBusy('google')
    try {
      let idToken
      try {
        idToken = await googleIdToken()
      } catch (e) {
        setError(googleErrorMessage(e))
        return
      }
      onLogin(await api.google(idToken))
    } catch (e) {
      setError(say(e))
    } finally {
      setBusy('')
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    setHint('')
    const em = email.trim()
    if (!em) return setError('Enter your email address.')
    if (signup && !validEmail(em)) return setError('Please enter a valid email address.')
    if (!password) return setError('Enter your password.')
    if (signup && password.length < 8) return setError('Use at least 8 characters for your password.')
    setBusy('email')
    try {
      if (signup) {
        const r = await api.signup({ name: name.trim(), email: em, password })
        setPendingSignup(r)
        go('verify-email')
        return
      }
      onLogin(await api.login(em, password))
    } catch (e2) {
      if (e2.code === 'EMAIL_NOT_VERIFIED' && e2.data && e2.data.pollToken) {
        setPendingSignup(e2.data)
        go('verify-email')
        return
      }
      setError(say(e2))
      if (e2.code === 'INVALID_CREDENTIALS' && withGoogle) {
        setHint('Signed up with Google? Use "Continue with Google" above. No password yet? Use "Forgot password?" to set one.')
      }
      if (e2.code === 'EMAIL_IN_USE') setHint('Forgot your password? You can reset it from the sign-in page.')
    } finally {
      setBusy('')
    }
  }

  const longEnough = password.length >= 8

  return (
    <>
      <div className={'au-tabs' + (signup ? ' right' : '')} role="tablist" aria-label="Sign in or create an account">
        <a href="#/login" role="tab" aria-selected={!signup} className={signup ? '' : 'on'}>Sign in</a>
        <a href="#/signup" role="tab" aria-selected={signup} className={signup ? 'on' : ''}>Sign up</a>
        <span className="au-tabs-pill" aria-hidden="true" />
      </div>

      <AuthHeader
        swap={mode}
        title={signup ? 'Create your account' : 'Welcome back'}
        sub={signup ? 'Free credits to start — no card needed.' : 'Sign in to your Coldcast dashboard.'}
      />

      {withGoogle && (
        <>
          <button type="button" className="au-btn au-btn-g" onClick={google} disabled={!!busy}>
            {busy === 'google' ? <Spinner /> : <GoogleMark />}
            Continue with Google
          </button>
          <div className="au-or"><span>or with email</span></div>
        </>
      )}

      <form onSubmit={submit} noValidate>
        <Collapse open={signup}>
          <Field id="auth-name" label={<>Name <span className="au-opt">optional</span></>} icon={<IconUser />}>
            <input id="auth-name" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" autoComplete="name" maxLength={120} />
          </Field>
        </Collapse>

        <Field id="auth-email" label="Email" icon={<IconAtSign />}>
          <input id="auth-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete={signup ? 'email' : 'username'} autoFocus={!signup} maxLength={200} />
        </Field>

        <PasswordField
          id="auth-password"
          label="Password"
          aside={<a href="#/forgot" className={'au-link au-link-sm au-fade' + (signup ? '' : ' in')} tabIndex={signup ? -1 : undefined} aria-hidden={signup}>Forgot password?</a>}
          value={password}
          onChange={setPassword}
          autoComplete={signup ? 'new-password' : 'current-password'}
          placeholder={signup ? 'Create a password' : 'Your password'}
          after={(
            <Collapse open={signup}>
              <div className={'au-req' + (longEnough ? ' ok' : '')}>
                <i>{longEnough && <IcCheck />}</i>
                At least 8 characters
              </div>
            </Collapse>
          )}
        />

        <AuthMsg>{error}</AuthMsg>
        {hint && <p className="au-hint">{hint}</p>}

        <button type="submit" className="au-btn au-btn-p" disabled={!!busy}>
          {busy === 'email' && <Spinner />}
          <span className="au-swap" key={mode + busy}>
            {busy === 'email' ? (signup ? 'Creating account…' : 'Signing in…') : (signup ? 'Create account' : 'Sign in')}
          </span>
          {busy !== 'email' && <IcArrow />}
        </button>
      </form>

      <Collapse open={signup}>
        <p className="au-fine">We'll email you a link to confirm your address. Your free credits are added once it's verified.</p>
      </Collapse>
    </>
  )
}

// ── Forgot password ─────────────────────────────────────────────────────────
function Forgot() {
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sentTo, setSentTo] = useState('')

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    const em = email.trim()
    if (!validEmail(em)) return setError('Please enter a valid email address.')
    setBusy(true)
    try {
      await api.passwordReset(em)
      setSentTo(em)
    } catch (e2) {
      setError(say(e2))
    } finally {
      setBusy(false)
    }
  }

  if (sentTo) {
    return (
      <div className="au-step" key="sent">
        <AuthHeader icon={<IcCheck />} tone="ok" title="Check your email" sub={<>If an account exists for <b className="au-strong">{sentTo}</b>, a reset link is on its way.</>} />
        <p className="au-note">The link expires in 1 hour. Nothing yet? Check your spam folder, or try again in a minute.</p>
        <a href="#/login" className="au-btn au-btn-p">Back to sign in <IcArrow /></a>
        <p className="au-foot">Wrong address? <button type="button" className="au-link" onClick={() => setSentTo('')}>Try another email</button></p>
      </div>
    )
  }

  return (
    <div className="au-step" key="form">
      <a href="#/login" className="au-back"><IcBack /> Back to sign in</a>
      <AuthHeader icon={<IcKey />} title="Reset your password" sub="Enter your account's email and we'll send you a link to choose a new one." />
      <form onSubmit={submit} noValidate>
        <Field id="auth-email" label="Email" icon={<IconAtSign />}>
          <input id="auth-email" type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete="email" />
        </Field>
        <AuthMsg>{error}</AuthMsg>
        <button type="submit" className="au-btn au-btn-p" disabled={busy}>
          {busy && <Spinner />}
          {busy ? 'Sending…' : 'Send reset link'}
          {!busy && <IcArrow />}
        </button>
      </form>
      <p className="au-foot">Remembered it? <a href="#/login" className="au-link">Sign in</a></p>
    </div>
  )
}

// ── Check your inbox ────────────────────────────────────────────────────────
// Asks Core every few seconds (while the tab is visible, and whenever it regains
// focus) whether the link was clicked — in this browser, another tab, or on a phone.
// Once it was, this tab is signed in too.
const POLL_MS = 4000
const POLL_FOR_MS = 30 * 60 * 1000

function VerifyEmail({ onLogin }) {
  const [pending] = useState(() => getPendingSignup())
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [expired, setExpired] = useState(false)
  const [busy, setBusy] = useState('') // '' | 'check' | 'resend'
  const [cooldown, setCooldown] = useState(0)
  const doneRef = useRef(false)
  const inFlight = useRef(false)

  useEffect(() => { if (!pending) go('login') }, [pending])

  // → true once signed in
  const poll = async () => {
    if (!pending || doneRef.current || inFlight.current) return false
    inFlight.current = true
    try {
      const r = await api.signupStatus(pending.pollToken)
      if (r && r.verified && r.token) {
        doneRef.current = true
        clearPendingSignup()
        onLogin(r)
        return true
      }
      if (r && r.expired) setExpired(true)
      return false
    } catch (e) {
      if (e.code === 'ACCOUNT_DISABLED') { doneRef.current = true; setError(say(e)) }
      return false
    } finally {
      inFlight.current = false
    }
  }

  useEffect(() => {
    if (!pending) return
    const started = Date.now()
    const t = setInterval(() => {
      if (document.hidden) return
      if (Date.now() - started > POLL_FOR_MS) return clearInterval(t)
      poll()
    }, POLL_MS)
    const onFocus = () => { if (!document.hidden) poll() }
    window.addEventListener('focus', onFocus)
    document.addEventListener('visibilitychange', onFocus)
    return () => {
      clearInterval(t)
      window.removeEventListener('focus', onFocus)
      document.removeEventListener('visibilitychange', onFocus)
    }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (cooldown <= 0) return
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cooldown])

  const check = async () => {
    setError('')
    setNote('')
    setBusy('check')
    try {
      if (!(await poll()) && !doneRef.current) {
        setNote("We haven't seen the click yet — open the email and use the button inside, then try again.")
      }
    } finally {
      setBusy('')
    }
  }

  const resend = async () => {
    setError('')
    setNote('')
    setBusy('resend')
    try {
      const r = await api.resendVerification(pending.pollToken)
      if (r && r.alreadyVerified) { await poll(); return }
      setNote('Sent! Check your inbox (and the spam folder).')
      setCooldown(30)
    } catch (e) {
      if (e.code === 'SIGNUP_EXPIRED') setExpired(true)
      if (e.data && e.data.retryAfterSec) setCooldown(e.data.retryAfterSec)
      setError(say(e))
    } finally {
      setBusy('')
    }
  }

  const useDifferent = () => {
    clearPendingSignup()
    go('signup')
  }

  if (!pending) return null

  if (expired) {
    return (
      <div className="au-step" key="expired">
        <AuthHeader icon={<IcClock />} tone="warn" title="Sign-up expired" sub="That verification link is no longer valid." />
        <p className="au-note">Verification links last 24 hours. Sign up again and we'll send a fresh one.</p>
        <button type="button" className="au-btn au-btn-p" onClick={useDifferent}>Sign up again <IcArrow /></button>
        <p className="au-foot">Already verified? <a href="#/login" className="au-link">Sign in</a></p>
      </div>
    )
  }

  return (
    <div className="au-step" key="waiting">
      <AuthHeader
        icon={<IconMailCheck />}
        pulse
        title="Check your inbox"
        sub={<>We sent a verification link to <b className="au-strong">{pending.email || 'your email'}</b></>}
      />

      <div className="au-wait" role="status">
        <span className="au-dot" aria-hidden="true" />
        <span>Waiting for you to click the link. This page continues by itself, even if you open the email on your phone.</span>
      </div>

      <AuthMsg>{error}</AuthMsg>
      <AuthMsg kind="ok">{note}</AuthMsg>

      <button type="button" className="au-btn au-btn-p" onClick={check} disabled={!!busy}>
        {busy === 'check' && <Spinner />}
        {busy === 'check' ? 'Checking…' : "I've verified my email"}
      </button>
      <button type="button" className="au-btn au-btn-g" onClick={resend} disabled={!!busy || cooldown > 0}>
        {busy === 'resend' && <Spinner />}
        {busy === 'resend' ? 'Sending…' : cooldown > 0 ? `Resend email (${cooldown}s)` : 'Resend email'}
      </button>

      <p className="au-foot">
        Wrong address? <button type="button" className="au-link" onClick={useDifferent}>Use a different email</button>
      </p>
    </div>
  )
}

export default function Login({ onLogin, route = 'login' }) {
  const mode = ['signup', 'forgot', 'verify-email'].includes(route) ? route : 'login'

  useEffect(() => { preloadFirebase() }, [])

  // Sign in ⇄ Sign up share one view (the form stays mounted); the others enter fresh.
  const view = mode === 'signup' ? 'login' : mode

  return (
    <AuthLayout view={view}>
      {mode === 'forgot' ? (
        <Forgot />
      ) : mode === 'verify-email' ? (
        <VerifyEmail onLogin={onLogin} />
      ) : (
        <SignInOrUp mode={mode} onLogin={onLogin} />
      )}
    </AuthLayout>
  )
}
