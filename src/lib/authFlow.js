// ─────────────────────────────────────────────────────────────────────────────
//  authFlow.js — glue between Firebase (who you are) and Core (your session).
// ─────────────────────────────────────────────────────────────────────────────
import { api } from './api.js'
import { idToken, signOutFirebase, sendVerificationViaFirebase, sendResetViaFirebase } from './firebase.js'

// Core answers these when the Firebase identity can't become a session at all —
// sign out of Firebase so the next attempt starts clean.
const TERMINAL = new Set(['EMAIL_IN_USE', 'SIGNUP_DISABLED', 'TOO_MANY_SIGNUPS', 'ACCOUNT_DISABLED', 'EMAIL_REQUIRED'])

// Exchange the signed-in Firebase user for a Core session → { token, user, isNew }.
// `force` refreshes the ID token first (needed right after the email was verified).
// Throws with e.code === 'EMAIL_NOT_VERIFIED' when the address still needs verifying.
export async function exchangeSession({ force = false } = {}) {
  const tok = await idToken(force)
  try {
    return await api.session(tok)
  } catch (e) {
    if (TERMINAL.has(e.code)) signOutFirebase()
    throw e
  }
}

// Core sends our branded email via Resend; without Resend on the server, fall back to
// Firebase's built-in email (same link semantics, Firebase's template).
const NO_SERVER_EMAIL = new Set(['EMAIL_UNAVAILABLE', 'FIREBASE_NOT_CONFIGURED'])

export async function sendVerificationEmail() {
  try {
    return await api.sendVerification(await idToken())
  } catch (e) {
    if (!NO_SERVER_EMAIL.has(e.code)) throw e
    await sendVerificationViaFirebase()
    return { ok: true, sent: true }
  }
}

export async function requestPasswordReset(email) {
  try {
    return await api.passwordReset(email)
  } catch (e) {
    if (!NO_SERVER_EMAIL.has(e.code)) throw e
    await sendResetViaFirebase(email)
    return { ok: true }
  }
}
