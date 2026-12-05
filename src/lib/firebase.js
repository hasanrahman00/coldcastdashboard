// ─────────────────────────────────────────────────────────────────────────────
//  firebase.js — the only place the dashboard talks to Firebase Authentication.
//
//  Firebase proves WHO the user is (Google, or email + password with a verified
//  address). Core then turns the Firebase ID token into the dashboard's own session
//  token (api.session) — everything after sign-in keeps using that Core token.
//
//  The SDK is imported lazily, so it is only downloaded on the sign-in screens (and
//  at sign-out), not on every dashboard page load.
//
//  Config comes from VITE_FIREBASE_* (Firebase console → Project settings → Your
//  apps → Web app). These values are PUBLIC by design; access is controlled by the
//  "Authorized domains" list in Firebase Authentication settings.
// ─────────────────────────────────────────────────────────────────────────────

const env = import.meta.env
const CONFIG = {
  apiKey: env.VITE_FIREBASE_API_KEY || '',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || '',
  projectId: env.VITE_FIREBASE_PROJECT_ID || '',
  appId: env.VITE_FIREBASE_APP_ID || '',
}

export const firebaseConfigured = () => Boolean(CONFIG.apiKey && CONFIG.authDomain && CONFIG.projectId)

let ready = null // Promise<{ auth, m }> — m is the firebase/auth module
let loaded = null // the same { auth, m } once resolved (lets the Google popup open synchronously)
function load() {
  if (!firebaseConfigured()) {
    return Promise.reject(Object.assign(new Error('Sign-in is not configured for this site yet.'), { code: 'app/not-configured' }))
  }
  if (!ready) {
    ready = Promise.all([import('firebase/app'), import('firebase/auth')]).then(([appMod, m]) => {
      const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(CONFIG)
      const auth = m.getAuth(app)
      auth.useDeviceLanguage()
      // Local development / tests only: talk to the Firebase Auth emulator.
      if (env.VITE_FIREBASE_AUTH_EMULATOR_HOST) {
        m.connectAuthEmulator(auth, 'http://' + env.VITE_FIREBASE_AUTH_EMULATOR_HOST, { disableWarnings: true })
      }
      loaded = { auth, m }
      return loaded
    })
    ready.catch(() => { ready = null }) // a failed chunk download can be retried
  }
  return ready
}

// Resolves with the signed-in Firebase user (or null) once Firebase has restored
// any persisted session.
export async function currentUser() {
  const { auth } = await load()
  await auth.authStateReady()
  return auth.currentUser
}

// Start downloading the SDK early (sign-in screens call this on mount).
export function preloadFirebase() {
  if (firebaseConfigured()) load().catch(() => {})
}

// Browsers only allow a popup opened directly from the click, so when the SDK is already
// loaded (preloadFirebase) the popup opens synchronously — no await before signInWithPopup.
export function signInWithGoogle() {
  const open = ({ auth, m }) => {
    const provider = new m.GoogleAuthProvider()
    provider.setCustomParameters({ prompt: 'select_account' })
    return m.signInWithPopup(auth, provider).then((cred) => cred.user)
  }
  return loaded ? open(loaded) : load().then(open)
}

export async function signInWithEmail(email, password) {
  const { auth, m } = await load()
  const cred = await m.signInWithEmailAndPassword(auth, email, password)
  return cred.user
}

export async function signUpWithEmail(email, password, name) {
  const { auth, m } = await load()
  const cred = await m.createUserWithEmailAndPassword(auth, email, password)
  if (name) {
    try { await m.updateProfile(cred.user, { displayName: name }) } catch { /* cosmetic */ }
  }
  return cred.user
}

// Fresh ID token for the signed-in user. `force` refreshes the claims — needed right
// after the email gets verified, or Core would still see email_verified=false.
export async function idToken(force = false) {
  const user = await currentUser()
  if (!user) throw Object.assign(new Error('Not signed in'), { code: 'auth/no-current-user' })
  return user.getIdToken(force)
}

// Re-read the user from Firebase (picks up a verification done in another tab).
export async function reloadUser() {
  const user = await currentUser()
  if (!user) return null
  await user.reload()
  return user
}

export async function signOutFirebase() {
  if (!firebaseConfigured()) return
  try {
    const { auth, m } = await load()
    await m.signOut(auth)
  } catch { /* nothing to sign out of */ }
}

// ── Fallbacks: Firebase's own emails (used when Core has no Resend key) ─────────
export async function sendVerificationViaFirebase() {
  const { m } = await load()
  const user = await currentUser()
  if (!user) throw new Error('Not signed in')
  await m.sendEmailVerification(user)
}

export async function sendResetViaFirebase(email) {
  const { auth, m } = await load()
  try {
    await m.sendPasswordResetEmail(auth, email)
  } catch (e) {
    // Don't reveal whether the address has an account.
    if (e && (e.code === 'auth/user-not-found' || e.code === 'auth/invalid-email')) return
    throw e
  }
}

// ── Email action links (#/auth-action?mode=…&oobCode=…) ─────────────────────────
export async function applyVerifyCode(oobCode) {
  const { auth, m } = await load()
  await m.applyActionCode(auth, oobCode)
}

// → the account's email if the reset code is valid
export async function checkResetCode(oobCode) {
  const { auth, m } = await load()
  return m.verifyPasswordResetCode(auth, oobCode)
}

export async function confirmReset(oobCode, newPassword) {
  const { auth, m } = await load()
  await m.confirmPasswordReset(auth, oobCode, newPassword)
}

// Human-friendly message for a Firebase Auth error code.
export function authErrorMessage(e) {
  const code = (e && e.code) || ''
  const map = {
    'app/not-configured': 'Sign-in is not configured for this site yet.',
    'auth/invalid-credential': 'Wrong email or password.',
    'auth/invalid-login-credentials': 'Wrong email or password.',
    'auth/wrong-password': 'Wrong email or password.',
    'auth/user-not-found': 'Wrong email or password.',
    'auth/invalid-email': 'Please enter a valid email address.',
    'auth/missing-password': 'Please enter your password.',
    'auth/email-already-in-use': 'An account with this email already exists — sign in instead.',
    'auth/weak-password': 'Please choose a stronger password (at least 8 characters).',
    'auth/password-does-not-meet-requirements': 'Please choose a stronger password.',
    'auth/too-many-requests': 'Too many attempts — please wait a few minutes and try again.',
    'auth/user-disabled': 'This account has been disabled.',
    'auth/popup-blocked': 'Your browser blocked the Google sign-in window — allow pop-ups for this site and try again.',
    'auth/popup-closed-by-user': '',
    'auth/cancelled-popup-request': '',
    'auth/account-exists-with-different-credential': 'This email is already registered with a different sign-in method — use that method instead.',
    'auth/network-request-failed': 'Network error — check your connection and try again.',
    // Typically the Google sign-in helper script was blocked (ad/privacy blocker) or failed to load.
    'auth/internal-error': "Google sign-in couldn't start — if you use an ad or privacy blocker, allow this site and try again.",
    'auth/unauthorized-domain': 'Google sign-in is not enabled for this domain yet.',
    'auth/operation-not-allowed': 'This sign-in method is not enabled yet.',
    'auth/expired-action-code': 'This link has expired. Please request a new one.',
    'auth/invalid-action-code': 'This link is invalid or has already been used.',
  }
  if (code in map) return map[code]
  return (e && e.message) || 'Something went wrong — please try again.'
}
