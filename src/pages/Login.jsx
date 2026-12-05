import { useState, useEffect, useRef } from 'react'
import { IconLogo, IconAtSign, IconUser, IconMailCheck } from '../lib/icons.jsx'
import {
  firebaseConfigured, preloadFirebase, signInWithGoogle, signInWithEmail, signUpWithEmail,
  currentUser, reloadUser, signOutFirebase, authErrorMessage,
} from '../lib/firebase.js'
import { exchangeSession, sendVerificationEmail, requestPasswordReset } from '../lib/authFlow.js'

// ─────────────────────────────────────────────────────────────────────────────
//  Sign-in screens (public). One component, four hash routes:
//    #/login          Google or email + password
//    #/signup         create an account (also #trial / #/trial from the marketing site)
//    #/forgot         send a password-reset link
//    #/verify-email   "check your inbox" for email/password accounts not yet verified
//
//  Firebase authenticates; Core turns the Firebase ID token into the dashboard
//  session (onLogin receives Core's { token, user, isNew }). Core creates the
//  account — with its free credits — the first time a VERIFIED identity signs in.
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

// What the session exchange's failure means for the screen.
function useFinish(onLogin, setError) {
  return async (opts) => {
    try {
      const resp = await exchangeSession(opts)
      onLogin(resp)
      return true
    } catch (e) {
      if (e.code === 'EMAIL_NOT_VERIFIED') { go('verify-email'); return false }
      setError(e.message || authErrorMessage(e))
      return false
    }
  }
}

// ── Sign in / Sign up ───────────────────────────────────────────────────────
function SignInOrUp({ mode, onLogin }) {
  const signup = mode === 'signup'
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState('') // '' | 'google' | 'email'
  const [error, setError] = useState('')
  const finish = useFinish(onLogin, setError)

  useEffect(() => { setError('') }, [mode])

  const google = async () => {
    setError('')
    setBusy('google')
    try {
      await signInWithGoogle()
      await finish()
    } catch (e) {
      setError(authErrorMessage(e))
    } finally {
      setBusy('')
    }
  }

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    const em = email.trim()
    if (!em) return setError('Enter your email address.')
    if (!password) return setError('Enter your password.')
    if (signup && password.length < 8) return setError('Use at least 8 characters for your password.')
    setBusy('email')
    try {
      if (signup) {
        await signUpWithEmail(em, password, name.trim())
        try { await sendVerificationEmail() } catch { /* the inbox screen has "Resend" */ }
        go('verify-email')
        return
      }
      const user = await signInWithEmail(em, password)
      if (!user.emailVerified) { go('verify-email'); return }
      await finish()
    } catch (e2) {
      setError(authErrorMessage(e2))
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

      <button type="button" className="btn auth-google" onClick={google} disabled={!!busy}>
        {busy === 'google' ? <span className="spin" style={{ width: 15, height: 15 }} /> : <GoogleMark />}
        {signup ? 'Sign up with Google' : 'Continue with Google'}
      </button>

      <div className="auth-divider"><span>or</span></div>

      <form onSubmit={submit} noValidate>
        {signup && (
          <>
            <label htmlFor="auth-name">Name</label>
            <div className="login-field">
              <IconUser />
              <input id="auth-name" type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name (optional)" autoComplete="name" />
            </div>
          </>
        )}

        <label htmlFor="auth-email" style={signup ? { marginTop: 14 } : undefined}>Email</label>
        <div className="login-field">
          <IconAtSign />
          <input id="auth-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@company.com" autoComplete="email" autoFocus={!signup} />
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
      await requestPasswordReset(em)
      setSentTo(em)
    } catch (e2) {
      setError(e2.message || authErrorMessage(e2))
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
// Polls Firebase while the tab is visible, so clicking the link (in another tab
// or on the phone) signs this tab in automatically.
const POLL_MS = 4000
const POLL_FOR_MS = 20 * 60 * 1000

function VerifyEmail({ onLogin }) {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('') // '' | 'check' | 'resend'
  const [cooldown, setCooldown] = useState(0)
  const doneRef = useRef(false)
  const finish = useFinish(onLogin, setError)

  // Who is waiting? No Firebase user here → back to sign in.
  useEffect(() => {
    let alive = true
    currentUser()
      .then((u) => {
        if (!alive) return
        if (!u) return go('login')
        setEmail(u.email || '')
        if (u.emailVerified) { doneRef.current = true; finish({ force: true }) }
      })
      .catch((e) => alive && setError(authErrorMessage(e)))
    return () => { alive = false }
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Background check for the verification click.
  useEffect(() => {
    const started = Date.now()
    const t = setInterval(async () => {
      if (doneRef.current || document.hidden) return
      if (Date.now() - started > POLL_FOR_MS) return clearInterval(t)
      try {
        const u = await reloadUser()
        if (u && u.emailVerified && !doneRef.current) {
          doneRef.current = true
          const ok = await finish({ force: true })
          if (!ok) doneRef.current = false
        }
      } catch { /* transient — next tick retries */ }
    }, POLL_MS)
    return () => clearInterval(t)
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
      const u = await reloadUser()
      if (!u) return go('login')
      if (!u.emailVerified) {
        setNote("We haven't seen the click yet — open the email and use the button inside, then try again.")
        return
      }
      doneRef.current = true
      if (!(await finish({ force: true }))) doneRef.current = false
    } catch (e) {
      setError(authErrorMessage(e))
    } finally {
      setBusy('')
    }
  }

  const resend = async () => {
    setError('')
    setNote('')
    setBusy('resend')
    try {
      const r = await sendVerificationEmail()
      if (r && r.alreadyVerified) return check()
      setNote('Sent! Check your inbox (and the spam folder).')
      setCooldown(60)
    } catch (e) {
      if (e.data && e.data.retryAfterSec) setCooldown(e.data.retryAfterSec)
      setError(e.message || authErrorMessage(e))
    } finally {
      setBusy('')
    }
  }

  const useDifferent = async () => {
    await signOutFirebase()
    go('signup')
  }

  return (
    <>
      <div className="login-brand">
        <span className="login-logo auth-mail-ic"><IconMailCheck /></span>
        <h1>Check your inbox</h1>
        <p>
          We sent a verification link to<br />
          <b className="auth-email-b">{email || '…'}</b>
        </p>
      </div>

      <p className="auth-fine" style={{ marginTop: 0 }}>
        Click the link in that email to activate your account. This page continues automatically once you have.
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
        {!firebaseConfigured() ? (
          <>
            <Brand title="Coldcast" sub="Sign in to your dashboard" />
            <Msg>Sign-in isn't configured for this site yet (missing VITE_FIREBASE_* settings).</Msg>
          </>
        ) : mode === 'forgot' ? (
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
