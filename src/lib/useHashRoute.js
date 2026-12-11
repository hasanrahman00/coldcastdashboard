import { useState, useEffect, useCallback } from 'react'

// Tiny hash router — no dependency. Routes look like #/salesnav, #/settings.
// Bookmarkable + refresh-safe, and matches the original tabbed dashboard UX.
// A route may carry a query (#/salesnav?url=…, #/connect?from=install): the
// route is the part before '?', the query comes back as URLSearchParams.
const parse = (defaultId) => {
  const h = window.location.hash.replace(/^#\/?/, '')
  const i = h.indexOf('?')
  return { route: (i >= 0 ? h.slice(0, i) : h) || defaultId, query: i >= 0 ? h.slice(i + 1) : '' }
}

export function useHashRoute(defaultId) {
  const [state, setState] = useState(() => parse(defaultId))

  useEffect(() => {
    const onChange = () => setState(parse(defaultId))
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [defaultId])

  const nav = useCallback((id) => {
    window.location.hash = '#/' + id
  }, [])

  return [state.route, nav, new URLSearchParams(state.query)]
}
