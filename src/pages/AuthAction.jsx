import { useState, useEffect, useRef } from 'react'
import { IconLogo } from '../lib/icons.jsx'
import { api, getPendingSignup, clearPendingSignup } from '../lib/api.js'

// ─────────────────────────────────────────────────────────────────────────────
//  #/auth-action?mode=…&token=… — where the links in our emails land.
//    verifyEmail   → Core creates the account (free credits) and signs this
//                    browser in, straight into the dashboard
//    resetPassword → choose a new password; saving it signs in (and signs out
//                    every other session)
//  Core sends these links itself (Resend), so users never leave app.coldcast.io.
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

function VerifyEmailAction({ token, onLogin }) {
  const [error, setError] = useState('')
  const ran = useRef(false) // StrictMode runs effects twice; a link works only once

  useEffect(() => {
    if (ran.current) return
    ran.current = true
    api.verifyEmail(token)
      .then((resp) => {
        const p = getPendingSignup()
        if (p && resp.user && p.email === resp.user.email) clearPendingSignup()
        onLogin(resp)
      })
      .catch((e) => setError((e && e.message) || 'This link could not be used.'))
  }, [token, onLogin])

  if (!error) {
    return <Shell title="Verifying…" sub="Confirming your email address"><div className="auth-center"><Spinner light={false} /></div></Shell>
  }
  return (
    <Shell title="Link problem" sub={error}>
      <p className="auth-fine" style={{ marginTop: 0 }}>
        Already verified? Just sign in. Otherwise sign in with your email and password to get a fresh verification link.
      </p>
      <a href="#/login" className="btn btn-p login-btn">Sign in</a>
      <p className="login-foot">No account yet? <a href="#/signup" className="auth-link">Sign up</a></p>
    </Shell>
  )
}

function ResetPasswordAction({ token, onLogin }) {
  const [state, setState] = useState('checking') // checking | form | error
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    api.checkReset(token)
      .then((r) => { if (alive) { setEmail(r.email || ''); setState('form') } })
      .catch((e) => { if (alive) { setError((e && e.message) || 'This link could not be used.'); setState('error') } })
    return () => { alive = false }
  }, [token])

  const submit = async (e) => {
    e.preventDefault()
    setError('')
    if (pw.length < 8) return setError('Use at least 8 characters for your password.')
    if (pw !== pw2) return setError("The two passwords don't match.")
    setBusy(true)
    try {
      onLogin(await api.confirmReset(token, pw))
    } catch (e2) {
      setBusy(false)
      if (e2.code === 'INVALID_LINK') { setError(e2.message); setState('error'); return }
      setError((e2 && e2.message) || 'Could not save the password — please try again.')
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
        <input type="email" value={email} readOnly hidden autoComplete="username" />
        <label htmlFor="auth-pw">New password</label>
        <div className="login-field">
          <input id="auth-pw" className="auth-noicon" type="password" autoFocus value={pw} onChange={(e) => setPw(e.target.value)} placeholder="At least 8 characters" autoComplete="new-password" />
        </div>
        <label htmlFor="auth-pw2" style={{ marginTop: 14 }}>Confirm password</label>
        <div className="login-field">
          <input id="auth-pw2" className="auth-noicon" type="password" value={pw2} onChange={(e) => setPw2(e.target.value)} placeholder="Type it again" autoComplete="new-password" />
        </div>
        {error && <div className="auth-err" role="alert">{error}</div>}
        <p className="auth-fine" style={{ marginTop: 8 }}>Saving signs you in here and signs you out everywhere else.</p>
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
  const token = params.get('token') || ''

  if (token && mode === 'verifyEmail') return <VerifyEmailAction token={token} onLogin={onLogin} />
  if (token && mode === 'resetPassword') return <ResetPasswordAction token={token} onLogin={onLogin} />
  return (
    <Shell title="Link not recognised" sub="This link is incomplete or no longer supported.">
      <a href="#/login" className="btn btn-p login-btn">Go to sign in</a>
    </Shell>
  )
}
