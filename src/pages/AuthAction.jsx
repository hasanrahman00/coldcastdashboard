import { useState, useEffect, useRef } from 'react'
import { api, getPendingSignup, clearPendingSignup } from '../lib/api.js'
import { AuthLayout, AuthHeader, AuthMsg, PasswordField, Spinner, IcArrow, IcAlert, IcShield, IcKey } from '../components/AuthUI.jsx'

// ─────────────────────────────────────────────────────────────────────────────
//  #/auth-action?mode=…&token=… — where the links in our emails land.
//    verifyEmail   → Core creates the account (free credits) and signs this
//                    browser in, straight into the dashboard
//    resetPassword → choose a new password; saving it signs in (and signs out
//                    every other session)
//  Core sends these links itself (Resend), so users never leave app.coldcast.io.
// ─────────────────────────────────────────────────────────────────────────────

function Working({ title, sub }) {
  return (
    <AuthHeader icon={<span className="spin au-spin-lg" />} title={title} sub={sub} />
  )
}

function LinkProblem({ message, children }) {
  return (
    <>
      <AuthHeader icon={<IcAlert />} tone="warn" title="Link problem" sub={message} />
      {children}
    </>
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
    return <AuthLayout view="verifying"><Working title="Verifying your email…" sub="Confirming your address and setting up your account." /></AuthLayout>
  }
  return (
    <AuthLayout view="verify-error">
      <LinkProblem message={error}>
        <p className="au-note">Already verified? Just sign in. Otherwise sign in with your email and password to get a fresh verification link.</p>
        <a href="#/login" className="au-btn au-btn-p">Sign in <IcArrow /></a>
        <p className="au-foot">No account yet? <a href="#/signup" className="au-link">Sign up</a></p>
      </LinkProblem>
    </AuthLayout>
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

  return (
    <AuthLayout view={'reset-' + state}>
      {state === 'checking' ? (
        <Working title="Reset your password" sub="Checking your link…" />
      ) : state === 'error' ? (
        <LinkProblem message={error}>
          <a href="#/forgot" className="au-btn au-btn-p">Send a new reset link <IcArrow /></a>
          <p className="au-foot"><a href="#/login" className="au-link">Back to sign in</a></p>
        </LinkProblem>
      ) : (
        <>
          <AuthHeader icon={<IcKey />} title="Choose a new password" sub={<>for <b className="au-strong">{email}</b></>} />
          <form onSubmit={submit} noValidate>
            <input type="email" value={email} readOnly hidden autoComplete="username" />
            <PasswordField id="auth-pw" label="New password" autoFocus value={pw} onChange={setPw} placeholder="At least 8 characters" autoComplete="new-password" />
            <PasswordField id="auth-pw2" label="Confirm password" value={pw2} onChange={setPw2} placeholder="Type it again" autoComplete="new-password" />
            <AuthMsg>{error}</AuthMsg>
            <p className="au-note au-note-ic"><IcShield /> Saving signs you in here and signs you out everywhere else.</p>
            <button type="submit" className="au-btn au-btn-p" disabled={busy}>
              {busy && <Spinner />}
              {busy ? 'Saving…' : 'Save password & sign in'}
              {!busy && <IcArrow />}
            </button>
          </form>
        </>
      )}
    </AuthLayout>
  )
}

export default function AuthAction({ query, onLogin }) {
  const params = new URLSearchParams(query || '')
  const mode = params.get('mode')
  const token = params.get('token') || ''

  if (token && mode === 'verifyEmail') return <VerifyEmailAction token={token} onLogin={onLogin} />
  if (token && mode === 'resetPassword') return <ResetPasswordAction token={token} onLogin={onLogin} />
  return (
    <AuthLayout view="unknown">
      <AuthHeader icon={<IcAlert />} tone="warn" title="Link not recognised" sub="This link is incomplete or no longer supported." />
      <a href="#/login" className="au-btn au-btn-p">Go to sign in <IcArrow /></a>
    </AuthLayout>
  )
}
