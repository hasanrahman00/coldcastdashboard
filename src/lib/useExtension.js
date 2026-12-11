import { useEffect, useState } from 'react'
import { subscribe } from './extension.js'

// The extension in THIS browser, live. undefined = still asking, null = not
// installed (or not reachable), otherwise its state snapshot.
// enabled=false: don't talk to the extension at all (stays undefined).
export function useExtension(enabled = true) {
  const [ext, setExt] = useState(undefined)
  useEffect(() => (enabled ? subscribe(setExt) : undefined), [enabled])
  return ext
}
