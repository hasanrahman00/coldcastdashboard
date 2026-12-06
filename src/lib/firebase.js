// ─────────────────────────────────────────────────────────────────────────────
//  firebase.js — used ONLY for "Continue with Google".
//
//  The Google popup runs through Firebase Authentication; the resulting Firebase ID
//  token goes to Core (api.google), which verifies it and issues the dashboard's own
//  session token. Email + password sign-in does not touch Firebase at all — Core
//  handles it (api.signup / api.login / …).
//
//  Firebase keeps no session of its own here (in-memory persistence, and we sign out
//  of it right after reading the ID token): the Core token is the only session.
//
//  The SDK is imported lazily, so it is only downloaded on the sign-in screens.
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

// Without these the Google button is hidden; email + password still works.
export const googleConfigured = () => Boolean(CONFIG.apiKey && CONFIG.authDomain && CONFIG.projectId)

let ready = null // Promise<{ auth, m }> — m is the firebase/auth module
let loaded = null // the same { auth, m } once resolved (lets the Google popup open synchronously)
function load() {
  if (!googleConfigured()) {
    return Promise.reject(Object.assign(new Error('Google sign-in is not configured for this site yet.'), { code: 'app/not-configured' }))
  }
  if (!ready) {
    ready = Promise.all([import('firebase/app'), import('firebase/auth')]).then(async ([appMod, m]) => {
      const app = appMod.getApps().length ? appMod.getApp() : appMod.initializeApp(CONFIG)
      const auth = m.getAuth(app)
      auth.useDeviceLanguage()
      // Local development / tests only: talk to the Firebase Auth emulator.
      if (env.VITE_FIREBASE_AUTH_EMULATOR_HOST) {
        m.connectAuthEmulator(auth, 'http://' + env.VITE_FIREBASE_AUTH_EMULATOR_HOST, { disableWarnings: true })
      }
      await m.setPersistence(auth, m.inMemoryPersistence)
      loaded = { auth, m }
      return loaded
    })
    ready.catch(() => { ready = null }) // a failed chunk download can be retried
  }
  return ready
}

// Start downloading the SDK early (sign-in screens call this on mount).
export function preloadFirebase() {
  if (googleConfigured()) load().catch(() => {})
}

// Google popup → Firebase ID token (string) for Core.
// Browsers only allow a popup opened directly from the click, so when the SDK is already
// loaded (preloadFirebase) the popup opens synchronously — no await before signInWithPopup.
export function googleIdToken() {
  const open = ({ auth, m }) => {
    const provider = new m.GoogleAuthProvider()
    provider.setCustomParameters({ prompt: 'select_account' })
    return m.signInWithPopup(auth, provider).then(async (cred) => {
      const token = await cred.user.getIdToken()
      m.signOut(auth).catch(() => {})
      return token
    })
  }
  return loaded ? open(loaded) : load().then(open)
}

// Human-friendly message for a Firebase (Google popup) error. '' = say nothing
// (the user closed the popup themselves).
export function googleErrorMessage(e) {
  const code = (e && e.code) || ''
  const map = {
    'app/not-configured': 'Google sign-in is not configured for this site yet.',
    'auth/popup-blocked': 'Your browser blocked the Google sign-in window — allow pop-ups for this site and try again.',
    'auth/popup-closed-by-user': '',
    'auth/cancelled-popup-request': '',
    'auth/user-cancelled': '',
    'auth/too-many-requests': 'Too many attempts — please wait a few minutes and try again.',
    'auth/user-disabled': 'This account has been disabled.',
    'auth/network-request-failed': 'Network error — check your connection and try again.',
    // Typically the Google sign-in helper script was blocked (ad/privacy blocker) or failed to load.
    'auth/internal-error': "Google sign-in couldn't start — if you use an ad or privacy blocker, allow this site and try again.",
    'auth/unauthorized-domain': 'Google sign-in is not enabled for this domain yet.',
    'auth/operation-not-allowed': 'Google sign-in is not enabled yet.',
  }
  if (code in map) return map[code]
  return (e && e.message) || 'Google sign-in failed — please try again.'
}
