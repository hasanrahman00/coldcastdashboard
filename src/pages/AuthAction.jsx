import { useState, useEffect, useRef } from 'react'
import { IconLogo } from '../lib/icons.jsx'
import {
  applyVerifyCode, checkResetCode, confirmReset, signInWithEmail,
  currentUser, reloadUser, authErrorMessage,
} from '../lib/firebase.js'
import { exchangeSession } from '../lib/authFlow.js'

// ─────────────────────────────────────────────────────────────────────────────
//  #/auth-action?mode=…&oobCode=… — where the links in our emails land.
//    verifyEmail   → confirm the address; if this browser is the one that signed
//                    up, continue straight into the dashboard
//    resetPassword → choose a new password, then sign in with it
//  Core builds these links from Firebase's one-time codes (see Core's
//  services/firebase.js), so users never leave app.coldcast.io.
// ─────────────────────────────────────────────────────────────────────────────

function Spinner({ light = true }) {
  return <span className="spin" style={{ width: 15, height: 15, ...(light ? { borderColor: 'rgba(255,255,255,.6)', borderTopColor: 'transparent' } : {}) }} />
}

function Shell({ title, sub, children }) {
  return (
    <div className="login-wrap">
      <div className="login-card auth-card">
        <div className="login-brand">
          <span className="login-logo"><IconLogo /></span>
          <h1>{title}</h1>
          {sub && <p>{sub}</p>}
        </div>
        {children}
      </div>
    </div>
  )
}

function VerifyEmailAction({ oobCode, onLogin }) {
  const [state, setState] = useState('working') // working | verified | error
  const [error, setError] = useState('')
  const ran = useRef(false) // StrictMode runs effects twice; a code works only once

  useEffect(() => {
    if (ran.current) return
    ran.current = true
    ;(async () => {
      let applied = false
      try {
        await applyVerifyCode(oobCode)
        applied = true
      } catch (e) {
        // Clicked twice? If this browser's user is already verified, that's fine.
        const u = await reloadUser().catch(() => null)
        if (!(u && u.emailVerified)) {
          setError(authErrorMessage(e))
          setState('error')
          return
        }
      }
      // Same browser that signed up → straight into the dashboard.
      const user = await currentUser().catch(() => null)
      if (user) {
        if (applied) await reloadUser().catch(() => {})
        try {
          onLogin(await exchangeSession({ force: true }))
          return
        } catch (e) {
          if (e.code !== 'EMAIL_NOT_VERIFIED') {
            setError(e.message || authErrorMessage(e))
            setState('error')
            return
          }
        }
      }
      setState('verified')
    })()
  }, [oobCode, onLogin])

  if (state === 'working') {
    return <Shell title="Verifying…" sub="Confirming your email address"><div className="auth-center"><Spinner light={false} /></div></Shell>
  }
  if (state === 'verified') {
    return (
      <Shell title="Email verified" sub="Your account is ready — sign in to continue.">
        <a href="#/login" className="btn btn-p login-btn">Sign in</a>
      </Shell>
    )
  }
  return (
    <Shell title="Link problem" sub={error}>
      <p className="auth-fine" style={{ marginTop: 0 }}>Sign in with your email and password — you'll be able to send a fresh verification link from there.</p>
      <a href="#/login" className="btn btn-p login-btn">Back to sign in</a>
    </Shell>
  )
}

function ResetPasswordAction({ oobCode, onLogin }) {
  const [state, setState] = useState('checking') // checking | form | error
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    checkResetCode(oobCode)
      .then((em) => { if (alive) { setEmail(em); setState('form') } })
      .catch((e) => { if (alive) { setError(authErrorMessage(e)); setState('error') } })
    return () => { alive = false }
  }, [oobCode])

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (pw.length < 8) return setError('Use at least 8 characters for your password.')
    if (pw !== pw2) return setError("The two passwords don't match.")
    setBusy(true)
    try {
      await confirmReset(oobCode, pw)
    } catch (e2) {
      setBusy(false)
      return setError(authErrorMessage(e2))
    }
    // Password changed — sign straight in with it.
    try {
      const user = await signInWithEmail(email, pw)
      if (!user.emailVerified) { window.location.hash = '#/verify-email'; return }
      onLogin(await exchangeSession({ force: true }))
    } catch {
      window.location.hash = '#/login'
    }
  }

  if (state === 'checking') {
    return <Shell title="Reset your password" sub="Checking your link…"><div className="auth-center"><Spinner light={false} /></div></Shell>
  }
  if (state === 'error') {
    return (
      <Shell title="Link problem" sub={error}>
        <a href="#/forgot" className="btn btn-p login-btn">Send a new reset link</a>
        <p className="login-foot"><a href="#/login" className="auth-link">Back to sign in</a></p>
      </Shell>
    )
  }
  return (
    <Shell title="Choose a new password" sub={<>for <b>{email}</b></>}>
      <form onSubmit={submit} noValidate>
        <label htmlFor="auth-pw">New password</label>
        <div className="login-field">
          <input id="auth-pw" className="auth-noicon" type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder="At least 8 characters" autoComplete="new-password" />
        </div>
        <label htmlFor="auth-pw2" style={{ marginTop: 14 }}>Confirm password</label>
        <div className="login-field">
          <input id="auth-pw2" className="auth-noicon" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder="Type it again" autoComplete="new-password" />
        </div>
        {error && <div className="auth-err" role="alert">{error}</div>}
        <button type="submit" className="btn btn-p login-btn" disabled={busy}>
          {busy && <Spinner />}
          {busy ? 'Saving…' : 'Save password & sign in'}
        </button>
      </form>
    </Shell>
  )
}

export default function AuthAction({ query, onLogin }) {
  const params = new URLSearchParams(query || '')
  const mode = params.get('mode')
  const oobCode = params.get('oobCode') || ''

  if (oobCode && mode === 'verifyEmail') return <VerifyEmailAction oobCode={oobCode} onLogin={onLogin} />
  if (oobCode && mode === 'resetPassword') return <ResetPasswordAction oobCode={oobCode} onLogin={onLogin} />
  return (
    <Shell title="Link not recognised" sub="This link is incomplete or no longer supported.">
      <a href="#/login" className="btn btn-p login-btn">Go to sign in</a>
    </Shell>
  )
}
