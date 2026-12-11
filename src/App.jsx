import { useState, useEffect, useCallback } from 'react'
import { api, AuthError, getToken, setToken, clearAuth, getCachedMe, setCachedMe } from './lib/api.js'
import { ToastProvider } from './store/ToastProvider.jsx'
import { AppProvider } from './store/AppStore.jsx'
import Login from './pages/Login.jsx'
import Dashboard from './components/Dashboard.jsx'
import Admin from './pages/Admin.jsx'
import AuthAction from './pages/AuthAction.jsx'
import { DATA_PLATFORM } from './lib/platform.js'
import { Crisp } from 'crisp-sdk-web'

// Crisp live chat — same website ID (shared inbox) as the marketing site. This is a
// PUBLIC client key (it ships in every Crisp embed), so it's safe in the bundle.
const CRISP_WEBSITE_ID = '71962233-1845-425d-b872-a0d6ec4c4658'

// Public sign-in screens (see pages/Login.jsx).
const AUTH_ROUTES = ['login', 'signup', 'forgot', 'verify-email']
const AFTER_LOGIN = 'cc_after_login'

// Boot splash while we validate a stored token.
function BootSplash() {
  return (
    <div className="boot">
      <span className="spin" />
      <span>Loading…</span>
    </div>
  )
}

export default function App() {
  const [booted, setBooted] = useState(false)
  const [me, setMe] = useState(null)

  // Top-level route check: #/admin is a SEPARATE app (own X-Admin-Password gate),
  // independent of user login — so it's handled before the login flow and exempt
  // from the logged-out → /#/login redirect below. #/auth-action is where the links
  // in our verify / reset emails land (works signed in or out).
  const [hashRoute, setHashRoute] = useState(() => window.location.hash.replace(/^#\/?/, ''))
  useEffect(() => {
    const onHash = () => setHashRoute(window.location.hash.replace(/^#\/?/, ''))
    window.addEventListener('hashchange', onHash)
    return () => window.removeEventListener('hashchange', onHash)
  }, [])
  const [routeName, routeQuery = ''] = hashRoute.split('?')
  const isAdmin = routeName === 'admin'
  const isAuthAction = routeName === 'auth-action'
  const isAuthScreen = AUTH_ROUTES.includes(routeName)

  // Live chat (Crisp) — load the chatbox once, colored to the dashboard's indigo accent.
  useEffect(() => {
    Crisp.configure(CRISP_WEBSITE_ID)
    Crisp.setColorTheme('indigo')
  }, [])

  // Identify the signed-in user to Crisp so support knows who's chatting.
  useEffect(() => {
    if (!me?.user) return
    try {
      const nick = me.user.name || me.user.username
      if (nick) Crisp.user.setNickname(nick)
      if (me.user.email) Crisp.user.setEmail(me.user.email)
    } catch {}
  }, [me])

  // On load: if a token exists, restore the cached session immediately (so a
  // refresh doesn't flash login), then validate via /api/auth/me in the
  // background. ONLY a genuine 401 ends the session — a network/CORS/backend
  // hiccup keeps the user logged in instead of bouncing them to /#/login.
  useEffect(() => {
    const token = getToken()
    if (!token) {
      setBooted(true)
      return
    }
    const cached = getCachedMe()
    // Restore whenever a cached user exists (even expired → secondsLeft 0) so an expired
    // account's dashboard paints instantly instead of flashing /#/login before api.me().
    if (cached && cached.user) {
      setMe(cached) // optimistic restore
      setBooted(true) // render the dashboard instantly; validate in the background
    }
    api
      .me()
      .then((d) => {
        if (d && d.user) {
          setMe(d)
          setCachedMe(d)
        }
        // a non-401 that returns no user (e.g. misconfigured API URL) is ignored
        // here — we keep the cached session rather than nuking it.
      })
      .catch((e) => {
        if (e instanceof AuthError) {
          clearAuth()
          setMe(null)
        }
        // network / transient error → keep the (cached) session as-is
      })
      .finally(() => setBooted(true))
  }, [])

  // Called by <Login> / <AuthAction> with a Core sign-in answer ({ token, user, isNew }).
  const handleLogin = useCallback((resp) => {
    setToken(resp.token)
    const meObj = {
      user: resp.user,
      expiresAt: resp.expiresAt,
      secondsLeft: resp.secondsLeft,
    }
    setCachedMe(meObj) // so a later refresh restores instantly without a server round-trip
    setMe(meObj)
    // Fresh login → clear any prior "I'll finish later" so the setup guide greets
    // new (not-yet-connected) users again. Already-connected browsers self-suppress.
    sessionStorage.removeItem('cc_guide_dismissed')
    // Back to the page that sent them to sign in (the extension's Save button and
    // its after-install page link straight into the app).
    const next = (DATA_PLATFORM && sessionStorage.getItem(AFTER_LOGIN)) || 'salesnav'
    sessionStorage.removeItem(AFTER_LOGIN)
    window.location.hash = '#/' + next
    setHashRoute(next) // now, not on 'hashchange': else the signed-in render still sees #/login and bounces
  }, [])

  const handleLogout = useCallback(() => {
    api.logout()
    clearAuth()
    setMe(null)
  }, [])

  // Logged out (and done booting) → force the login URL no matter what path was
  // requested. So /#/salesnav, /#/anything, or a bare URL all land on /#/login
  // when there's no valid session. The marketing site's "free trial" link (#trial)
  // now means "create an account". Signed in → the sign-in screens bounce to the app.
  useEffect(() => {
    if (!booted || isAdmin || isAuthAction) return
    if (routeName === 'trial') {
      window.location.hash = me ? '#/salesnav' : '#/signup'
    } else if (!me && !isAuthScreen) {
      if (DATA_PLATFORM && routeName) sessionStorage.setItem(AFTER_LOGIN, hashRoute)
      window.location.hash = '#/login'
    } else if (me && isAuthScreen) {
      window.location.hash = '#/salesnav'
    }
  }, [booted, me, isAdmin, isAuthAction, isAuthScreen, routeName]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <ToastProvider>
      {isAdmin ? (
        <Admin />
      ) : isAuthAction ? (
        <AuthAction query={routeQuery} onLogin={handleLogin} />
      ) : !booted ? (
        <BootSplash />
      ) : me ? (
        <AppProvider initialMe={me} onLogout={handleLogout}>
          <Dashboard onLogout={handleLogout} />
        </AppProvider>
      ) : (
        <Login onLogin={handleLogin} route={routeName} />
      )}
    </ToastProvider>
  )
}
