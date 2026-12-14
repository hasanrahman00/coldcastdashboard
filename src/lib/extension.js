// ─────────────────────────────────────────────────────────────────────────────
//  The Coldcast extension (v0.6) in THIS browser, through
//  chrome.runtime.sendMessage(EXTENSION_ID) — only this dashboard's origin may
//  talk to it (manifest externally_connectable). No tokens ever cross here.
//
//    hello                  → { installed, version, status, connected, conn, account, device, linkedin, task, … }
//    connect:start {uid}    → { challenge, method:'S256', browser } | { needsConfirm, account, device } | { alreadyConnected, device }
//    connect:finish {code}  → { ok, device, account }
//    disconnect / reconnect / open-linkedin → { ok }
//  A port (chrome.runtime.connect) receives { type:'state', state } on every change.
// ─────────────────────────────────────────────────────────────────────────────
import { EXTENSION_IDS } from './platform.js'

const runtime = () => (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage ? chrome.runtime : null)

// The id we are actually talking to. When VITE_EXTENSION_ID lists more than one
// (e.g. the store build plus a pinned test build), resolveId() probes them and
// pins this to whichever one answers, so every later message hits the same one.
let activeId = EXTENSION_IDS[0]
export const extensionId = () => activeId

export class ExtensionError extends Error {
  constructor(code, message) { super(message || code); this.code = code }
}

// → the reply, or null when that id isn't installed (or not reachable).
function sendTo(id, msg, timeoutMs) {
  const rt = runtime()
  if (!rt) return Promise.resolve(null)
  return new Promise((resolve) => {
    let done = false
    const t = setTimeout(() => { if (!done) { done = true; resolve(null) } }, timeoutMs)
    try {
      rt.sendMessage(id, msg, (reply) => {
        if (done) return
        done = true
        clearTimeout(t)
        // lastError = no extension with this id here: read it so Chrome doesn't log it.
        if (chrome.runtime.lastError || reply === undefined) return resolve(null)
        resolve(reply)
      })
    } catch {
      done = true
      clearTimeout(t)
      resolve(null)
    }
  })
}

// → the reply from the active extension, or null when none is reachable.
export function send(msg, timeoutMs = 8000) { return sendTo(activeId, msg, timeoutMs) }

// Find which configured id is installed and pin activeId to it. With one id this
// is just a hello; with several, the first to answer wins (store build listed
// first, so real users are never slowed by the test id probe).
async function resolveId() {
  if (!runtime()) return null
  for (const id of EXTENSION_IDS) {
    const r = await sendTo(id, { type: 'hello' }, EXTENSION_IDS.length > 1 ? 2500 : 4000)
    if (r && r.installed) { activeId = id; return id }
  }
  return null
}

export async function hello() {
  const id = await resolveId()
  if (!id) return null
  const r = await sendTo(id, { type: 'hello' }, 4000)
  return r && r.installed ? r : null
}

// Live state: calls cb(state) now and on every change; cb(null) while the
// extension isn't installed or its port dropped. Re-tries every 2 s, so an
// install or an extension update is picked up without a reload.
export function subscribe(cb) {
  let port = null
  let stopped = false
  let timer = null
  const retry = () => { if (!stopped && !timer) timer = setTimeout(() => { timer = null; open() }, 2000) }

  async function open() {
    if (stopped) return
    const rt = runtime()
    const first = await hello()
    if (stopped) return
    cb(first)
    if (!first || !rt || !rt.connect) return retry()
    try {
      port = rt.connect(activeId)
      port.onMessage.addListener((m) => { if (m && m.type === 'state' && m.state) cb({ installed: true, ...m.state }) })
      port.onDisconnect.addListener(() => {
        void chrome.runtime.lastError
        port = null
        if (!stopped) { cb(null); retry() }
      })
    } catch {
      port = null
      retry()
    }
  }

  open()
  // Back on the tab (e.g. after installing from the Web Store): look again right away.
  const onVisible = () => { if (!document.hidden && !port && !stopped) { clearTimeout(timer); timer = null; open() } }
  document.addEventListener('visibilitychange', onVisible)
  window.addEventListener('focus', onVisible)
  return () => {
    stopped = true
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', onVisible)
    window.removeEventListener('focus', onVisible)
    try { port && port.disconnect() } catch { /* already gone */ }
  }
}

// The whole Connect button (extension README, "Connect button flow"):
//   connect:start → (ask if it belongs to another account) → Core /api/devices/link → connect:finish.
//   uid        the signed-in Core user id
//   link       (challenge) => Promise<{ code }>   — Core, with the user's session
//   confirm    (other) => Promise<boolean>        — "this browser is connected to <other account>, move it?"
// → { ok, device, account } | { alreadyConnected, device } | { cancelled }
export async function connect({ uid, link, confirm, force = false }) {
  await resolveId() // pin to whichever configured id is installed before the handshake
  let start = await send({ type: 'connect:start', uid, force })
  if (!start) throw new ExtensionError('not_installed', 'The Coldcast extension is not installed in this browser.')
  if (start.ok === false) throw new ExtensionError(start.error?.code || 'error', start.error?.message || 'The extension could not start connecting.')
  if (start.alreadyConnected) return start
  if (start.needsConfirm) {
    const yes = await confirm(start.account || {})
    if (!yes) return { cancelled: true }
    start = await send({ type: 'connect:start', uid, force: true })
    if (!start || !start.challenge) throw new ExtensionError('error', 'The extension could not start connecting.')
  }
  if (!start.challenge) throw new ExtensionError('error', 'The extension could not start connecting.')
  const { code } = await link(start.challenge)
  const fin = await send({ type: 'connect:finish', code }, 20000)
  if (!fin) throw new ExtensionError('no_answer', 'The extension did not answer. Try again.')
  if (fin.ok === false || !fin.device) throw new ExtensionError(fin.error?.code || 'error', fin.error?.message || 'Connecting failed. Try again.')
  return fin
}

export const disconnect = () => send({ type: 'disconnect' })
export const openLinkedIn = () => send({ type: 'open-linkedin' })
export const reconnect = () => send({ type: 'reconnect' })

// The one-word status the extension computes → what the dashboard says.
export const STATUS = {
  not_connected: { tone: 'idle', label: 'Not connected', hint: 'Connect this browser to run jobs in it.' },
  connecting:    { tone: 'idle', label: 'Connecting…', hint: 'The extension is reaching the Coldcast server.' },
  offline:       { tone: 'bad',  label: 'Offline', hint: 'The extension lost the Coldcast server. It retries on its own.' },
  update:        { tone: 'warn', label: 'Update needed', hint: 'Chrome updates extensions on its own. Restart Chrome if this stays.' },
  linkedin:      { tone: 'warn', label: 'Sign in to LinkedIn', hint: 'Jobs wait until LinkedIn is signed in again in this browser.' },
  ready:         { tone: 'good', label: 'Ready', hint: 'Jobs run here in the background.' },
  working:       { tone: 'good', label: 'Working', hint: 'A job page is running in this browser.' },
}
