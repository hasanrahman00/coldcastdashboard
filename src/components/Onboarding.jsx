import { useState } from 'react'
import { useApp } from '../store/AppStore.jsx'
import { useToast } from '../store/ToastProvider.jsx'
import { copyText, autoCopyNewKey } from '../pages/ApiKey.jsx'
import { waLink } from '../lib/whatsapp.js'
import Modal from './Modal.jsx'
import {
  IconDownload, IconKeyOutline, IconChain,
  IconWhatsApp, IconPlay, IconGlobe,
} from '../lib/icons.jsx'

// Chrome Web Store listing — same link as the Extension page. Auto-updates, no
// unpacking. Overridable per-env via VITE_EXT_STORE_URL.
const EXT_URL = import.meta.env.VITE_EXT_STORE_URL || 'https://chromewebstore.google.com/detail/bljolejpindiokpikdpalhofcbiphfoi'

// A little green check for completed steps (no IconCheck in the set).
function Check() {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M20 6 9 17l-5-5" stroke="currentColor" strokeWidth="3"
        strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

// One row of the vertical stepper. `state` = 'done' | 'active' | 'todo'.
function Step({ n, state, emoji, title, last, children }) {
  return (
    <li className={`onb-step is-${state}`}>
      <div className="onb-rail">
        <span className="onb-num">{state === 'done' ? <Check /> : n}</span>
        {!last && <span className="onb-line" />}
      </div>
      <div className="onb-body">
        <h4><span className="onb-emoji">{emoji}</span>{title}</h4>
        {children}
      </div>
    </li>
  )
}

// Full guided setup — everything a new user needs, in order, in one place.
// Auto-opens (from Dashboard) until the extension in THIS browser is connected;
// re-openable anytime from the account menu → "Setup guide".
export default function Onboarding({ open, onClose, nav }) {
  const { localExt, apiKeys, freshKey, createKey } = useApp()
  const toast = useToast()
  const [creating, setCreating] = useState(false)
  // Keys are shown once: the guide can copy only a key created in this page view.
  const key = freshKey ? freshKey.key : ''
  const hasKey = !!key || (apiKeys || []).length > 0

  const makeKey = async () => {
    setCreating(true)
    try {
      const d = await createKey('Chrome extension')
      if (d && d.key) autoCopyNewKey(d.key, toast)
    } catch (e) {
      toast(e.message || 'Could not create a key', 'err')
    } finally {
      setCreating(false)
    }
  }

  const installed = !!localExt.installed
  const connected = !!localExt.connected

  // Which step is the user on? Drives the accent highlight. Steps we can't
  // detect (platform login, enrichment) inherit "done" once connected.
  const activeId = !hasKey ? 'account' : !installed ? 'install' : !connected ? 'connect' : 'done'
  const st = (id, done) => (done ? 'done' : activeId === id ? 'active' : 'todo')

  const copyKey = () => copyText(key, toast)

  const go = (route) => { onClose(); nav(route) }

  const statusPill = connected
    ? <span className="onb-pill ok"><span className="onb-dot" />Connected in this browser</span>
    : <span className="onb-pill bad"><span className="onb-dot" />Not connected yet</span>

  return (
    <Modal open={open} onClose={onClose} title="Set up Coldcast" width={660} headerExtra={statusPill}>
      <div className="onb">
        <p className="onb-sub">
          Five minutes, start to finish. Follow the steps in order — this guide stays open until your
          extension is connected, and you can reopen it anytime from the account menu.
        </p>

        <ol className="onb-steps">
          {/* 1 — Account & API key */}
          <Step n={1} state={st('account', hasKey)} emoji="🔑" title="Create your API key">
            <p>
              The extension connects to your account with an API key. Create one and copy it — it’s
              shown only once, so keep it handy for step 4 (and keep it private).
            </p>
            <div className="onb-key">
              {key ? (
                <>
                  <code className="onb-key-val">{key}</code>
                  <button className="btn btn-p" onClick={copyKey}>Copy</button>
                </>
              ) : (
                <>
                  <code className="onb-key-val">
                    {(apiKeys || []).length
                      ? `You have ${apiKeys.length} key${apiKeys.length === 1 ? '' : 's'} — create a new one to copy it here.`
                      : 'No API key yet'}
                  </code>
                  <button className="btn btn-p" onClick={makeKey} disabled={creating}>
                    {creating ? 'Creating…' : 'Create key'}
                  </button>
                </>
              )}
            </div>
            <p className="onb-muted">
              Want to upgrade to a paid plan? There’s no automated checkout —{' '}
              <a href={waLink('Hi! I’d like to upgrade my Coldcast account.')} target="_blank" rel="noopener noreferrer">
                message me on WhatsApp
              </a>{' '}and I’ll activate the best plan for you.
            </p>
          </Step>

          {/* 2 — Install the extension from the Chrome Web Store */}
          <Step n={2} state={st('install', installed)} emoji="🧩" title="Install the extension">
            <p>Add the Coldcast extension to Chrome from the Web Store — one click, and it auto-updates.</p>
            <a
              className="btn btn-p onb-dl"
              href={EXT_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              <IconDownload /> Add to Chrome
            </a>
            <ol className="onb-mini">
              <li>On the store page, click <b>Add to Chrome</b> → <b>Add extension</b>.</li>
              <li>Pin the Coldcast icon to your toolbar from the puzzle-piece menu.</li>
            </ol>
            {installed && <p className="onb-ok">✓ Extension detected in this browser.</p>}
          </Step>

          {/* 3 — Log into the platform */}
          <Step n={3} state={st('login', connected)} emoji="🌐" title="Log in to the platform you’ll scrape">
            <p>
              In <b>this same browser</b>, open and sign in to whatever you’ll scrape —{' '}
              <IconGlobe /> Sales Navigator, Apollo, or ZoomInfo. The extension scrapes through your own
              logged-in session, so the tab has to be signed in and ready.
            </p>
          </Step>

          {/* 4 — Connect the extension */}
          <Step n={4} state={st('connect', connected)} emoji="🔌" title="Connect the extension">
            <p>
              Click the Coldcast icon, paste your API key (from step 1) into the box, and hit{' '}
              <b>Connect</b>. Your profile is auto-detected once it’s linked.
            </p>
            <div className="onb-actions">
              <button className="btn btn-g" onClick={copyKey} disabled={!key}>
                <IconKeyOutline /> Copy key again
              </button>
              <button className="btn btn-g" onClick={() => go('api')}>Manage API keys</button>
            </div>
            {connected
              ? <p className="onb-ok">✓ Connected — jobs will run in this browser.</p>
              : <p className="onb-muted">This box turns green automatically the moment the extension connects.</p>}
          </Step>

          {/* 5 — Enrichment providers */}
          <Step n={5} state={st('enrich', connected)} emoji="📇" title="Turn on free contact data (Lusha · SalesQL · ContactOut)">
            <p>
              Coldcast pulls emails and phones for free through three providers. Log in to all three in{' '}
              <b>this browser</b> — Lusha (grab a free account on the Setup page), plus SalesQL and
              ContactOut with any free Gmail.
            </p>
            <div className="onb-actions">
              <button className="btn btn-p" onClick={() => go('setup')}>
                <IconChain /> Open Setup & connect providers
              </button>
            </div>
          </Step>

          {/* 6 — First job */}
          <Step n={6} state={st('launch', false)} emoji="🚀" title="Launch your first job" last>
            <p>
              Pick a scraper, click <b>New Job</b>, name your list, and paste a search URL. Choose{' '}
              <b>Fast</b> mode for speed (up to ~10k rows/hr) or <b>Normal</b> for deep buying-signal data.
              Pause anytime — it resumes exactly where it left off, no duplicates.
            </p>
            <div className="onb-actions">
              <button className="btn btn-p" onClick={() => go('salesnav')} disabled={!connected}>
                <IconPlay /> Go to Sales Navigator
              </button>
            </div>
            {!connected && <p className="onb-muted">Connect the extension first (step 4) to start a job.</p>}
          </Step>
        </ol>

        <div className="onb-foot">
          <a className="onb-help" href={waLink('Hi! I need help setting up Coldcast.')} target="_blank" rel="noopener noreferrer">
            <IconWhatsApp /> Stuck? Message me on WhatsApp
          </a>
          <button className="btn btn-g" onClick={onClose}>
            {connected ? 'Done' : 'I’ll finish later'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
