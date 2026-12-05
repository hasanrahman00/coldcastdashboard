import { useState, useEffect, useRef } from 'react'
import { IconLogo, IconAtSign, IconUser, IconMailCheck } from '../lib/icons.jsx'
import { googleConfigured, preloadFirebase, googleIdToken, googleErrorMessage } from '../lib/firebase.js'
import { api, getPendingSignup, setPendingSignup, clearPendingSignup } from '../lib/api.js'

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
// ─────────────────────────────────────────────────────────────────────────────

const go = (route) => { window.location.hash = '#/' + route }

function Spinner() {
  return <span className="spin" style={{ width: 15, height: 15, borderColor: 'rgba(255,255,255,.6)', borderTopColor: 'transparent' }} />
}

function IconLock({ className }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  )
}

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

function Brand({ title, sub }) {
  return (
    <div className="login-brand">
      <span className="login-logo"><IconLogo /></span>
      <h1>{title}</h1>
      {sub && <p>{sub}</p>}
    </div>
  )
}

function Msg({ kind = 'err', children }) {
  if (!children) return null
  return <div className={kind === 'ok' ? 'auth-ok' : 'auth-err'} role={kind === 'ok' ? 'status' : 'alert'}>{children}</div>
}

function PasswordField({ value, onChange, autoComplete, placeholder, autoFocus }) {
  const [show, setShow] = useState(false)
  return (
    <div className="login-field auth-pw">
      <IconLock />
      <input
        type={show ? 'text' : 'password'}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        autoComplete={autoComplete}
        placeholder={placeholder}
        autoFocus={autoFocus}
      />
      <button type="button" className="auth-pw-toggle" onClick={() => setShow((v) => !v)} tabIndex={-1}>
        {show ? 'Hide' : 'Show'}
      </button>
    </div>
  )
}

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
    if (signup && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return setError('Please enter a valid email address.')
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

  return (
    <>
      <Brand
        title={signup ? 'Create your account' : 'Coldcast'}
        sub={signup ? 'Free credits to start · no card needed' : 'Sign in to your dashboard'}
      />

      {withGoogle && (
        <>
          <button type="button" className="btn auth-google" onClick={google} disabled={!!busy}>
            {busy === 'google' ? <span className="spin" style={{ width: 15, height: 15 }} /> : <GoogleMark />}
            {signup ? 'Sign up with Google' : 'Continue with Google'}
          </button>
          <div className="auth-divider"><span>or</span></div>
        </>
      )}

      <form onSubmit={submit} noValidate>
        {signup && (
          <>
            <label htmlFor="auth-name">Name</label>
            <div className="login-field">
              <IconUser />
              <input id="auth-name" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name (optional)" autoComplete="name" maxLength={120} />
            </div>
          </>
        )}

        <label htmlFor="auth-email" style={signup ? { marginTop: 14 } : undefined}>Email</label>
        <div className="login-field">
          <IconAtSign />
          <input id="auth-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete={signup ? 'email' : 'username'} autoFocus={!signup} maxLength={200} />
        </div>

        <div className="auth-label-row">
          <label>Password</label>
          {!signup && <a href="#/forgot" className="auth-link-sm">Forgot password?</a>}
        </div>
        <PasswordField
          value={password}
          onChange={setPassword}
          autoComplete={signup ? 'new-password' : 'current-password'}
          placeholder={signup ? 'At least 8 characters' : 'Your password'}
        />

        <Msg>{error}</Msg>
        {hint && <p className="auth-fine" style={{ marginTop: 8 }}>{hint}</p>}

        <button type="submit" className="btn btn-p login-btn" disabled={!!busy}>
          {busy === 'email' && <Spinner />}
          {busy === 'email' ? (signup ? 'Creating account…' : 'Signing in…') : (signup ? 'Create account' : 'Sign in')}
        </button>
      </form>

      <p className="login-foot">
        {signup
          ? <>Already have an account? <a href="#/login" className="auth-link">Sign in</a></>
          : <>New to Coldcast? <a href="#/signup" className="auth-link">Create an account</a></>}
      </p>
      {signup && (
        <p className="auth-fine">We'll email you a link to confirm your address. Your free credits are added once it's verified.</p>
      )}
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
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(em)) return setError('Please enter a valid email address.')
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

  return (
    <>
      <Brand title="Reset your password" sub="We'll email you a link to choose a new one" />
      {sentTo ? (
        <>
          <Msg kind="ok">
            If an account exists for <b>{sentTo}</b>, a reset link is on its way. It expires in 1 hour — check your spam folder if it doesn't arrive.
          </Msg>
          <a href="#/login" className="btn btn-p login-btn">Back to sign in</a>
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <label htmlFor="auth-email">Email</label>
          <div className="login-field">
            <IconAtSign />
            <input id="auth-email" type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete="email" />
          </div>
          <Msg>{error}</Msg>
          <button type="submit" className="btn btn-p login-btn" disabled={busy}>
            {busy && <Spinner />}
            {busy ? 'Sending…' : 'Send reset link'}
          </button>
        </form>
      )}
      <p className="login-foot">Remembered it? <a href="#/login" className="auth-link">Sign in</a></p>
    </>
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
      <>
        <Brand title="Sign-up expired" sub="That verification link is no longer valid." />
        <p className="auth-fine" style={{ marginTop: 0 }}>Verification links last 24 hours. Sign up again and we'll send a fresh one.</p>
        <button type="button" className="btn btn-p login-btn" onClick={useDifferent}>Sign up again</button>
        <p className="login-foot">Already verified? <a href="#/login" className="auth-link">Sign in</a></p>
      </>
    )
  }

  return (
    <>
      <div className="login-brand">
        <span className="login-logo auth-mail-ic"><IconMailCheck /></span>
        <h1>Check your inbox</h1>
        <p>
          We sent a verification link to<br />
          <b className="auth-email-b">{pending.email || 'your email'}</b>
        </p>
      </div>

      <p className="auth-fine" style={{ marginTop: 0 }}>
        Click the link in that email to activate your account. This page continues automatically once you have — even if you open the link on your phone.
      </p>

      <Msg>{error}</Msg>
      <Msg kind="ok">{note}</Msg>

      <button type="button" className="btn btn-p login-btn" onClick={check} disabled={!!busy}>
        {busy === 'check' && <Spinner />}
        {busy === 'check' ? 'Checking…' : "I've verified my email"}
      </button>
      <button type="button" className="btn btn-g login-btn" onClick={resend} disabled={!!busy || cooldown > 0} style={{ marginTop: 10 }}>
        {busy === 'resend' ? 'Sending…' : cooldown > 0 ? `Resend email (${cooldown}s)` : 'Resend email'}
      </button>

      <p className="login-foot">
        Wrong address? <button type="button" className="auth-link auth-linkbtn" onClick={useDifferent}>Use a different email</button>
      </p>
    </>
  )
}

export default function Login({ onLogin, route = 'login' }) {
  const mode = ['signup', 'forgot', 'verify-email'].includes(route) ? route : 'login'

  useEffect(() => { preloadFirebase() }, [])

  return (
    <div className="login-wrap">
      <div className="login-card auth-card">
        {mode === 'forgot' ? (
          <Forgot />
        ) : mode === 'verify-email' ? (
          <VerifyEmail onLogin={onLogin} />
        ) : (
          <SignInOrUp mode={mode} onLogin={onLogin} />
        )}
      </div>
    </div>
  )
}
