import { useState } from 'react'
import { useApp } from '../store/AppStore.jsx'
import { useToast } from '../store/ToastProvider.jsx'
import { IconKeyOutline, IconPlus, IconTrash, IconCopy } from '../lib/icons.jsx'

// ─────────────────────────────────────────────────────────────────────────────
//  API keys — the keys that connect the Coldcast Chrome extension to this account.
//  Create one per browser / machine, name it, revoke it when you no longer need it.
//  Core stores only a hash: a new key is shown ONCE, right after it's created.
// ─────────────────────────────────────────────────────────────────────────────

function when(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '—'
  const mins = Math.round((Date.now() - d.getTime()) / 60000)
  if (mins < 1) return 'just now'
  if (mins < 60) return `${mins} min ago`
  if (mins < 24 * 60) return `${Math.round(mins / 60)} h ago`
  return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}

export function copyText(text, toast, label = 'API key copied') {
  if (!text) return
  navigator.clipboard
    ?.writeText(text)
    .then(() => toast(label, 'ok'))
    .catch(() => toast('Copy failed — select it and copy manually', 'err'))
}

// Right after creating a key, try to put it on the clipboard too. Browsers may refuse a copy
// that isn't directly triggered by a click (it follows a network round-trip), so a refusal is
// not an error — the key is on screen with its own Copy button.
export function autoCopyNewKey(text, toast) {
  const ok = () => toast('Key created and copied', 'ok')
  const shown = () => toast('Key created — copy it below', 'ok')
  if (!text || !navigator.clipboard) return shown()
  navigator.clipboard.writeText(text).then(ok, shown)
}

// The just-created key, shown once. Shared with the setup guide.
export function FreshKeyBox({ freshKey, onDone }) {
  const toast = useToast()
  if (!freshKey) return null
  return (
    <div className="apik-fresh">
      <div className="apik-fresh-h">
        <b>Copy your new key now</b>
        <span>For security it won't be shown again — if you lose it, just create another.</span>
      </div>
      <div className="key-box">
        <div className="key-val" data-testid="fresh-key">{freshKey.key}</div>
        <button className="btn btn-p" onClick={() => copyText(freshKey.key, toast)}>
          <IconCopy /> Copy
        </button>
      </div>
      {onDone && (
        <button className="btn btn-g btn-sm" onClick={onDone} style={{ marginTop: 10 }}>
          I've saved it
        </button>
      )}
    </div>
  )
}

export default function ApiKey() {
  const { apiKeys, apiKeysMax, freshKey, createKey, revokeKey, localExt } = useApp()
  const toast = useToast()
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState('')
  const [hideFresh, setHideFresh] = useState(false)

  const loading = apiKeys === null
  const keys = apiKeys || []
  const atMax = keys.length >= apiKeysMax

  const create = async (e) => {
    e.preventDefault()
    if (atMax) return toast(`You can have up to ${apiKeysMax} keys — revoke one first`, 'err')
    setCreating(true)
    try {
      const d = await createKey(name.trim() || 'Chrome extension')
      if (d && d.key) {
        setName('')
        setHideFresh(false)
        autoCopyNewKey(d.key, toast)
      }
    } catch (err) {
      toast(err.message || 'Could not create the key', 'err')
    } finally {
      setCreating(false)
    }
  }

  const revoke = async (k) => {
    const inUse = localExt.keyHash && localExt.keyHash === k.keyHash
    const msg = inUse
      ? `Revoke "${k.name}"? The extension in THIS browser uses it and will be disconnected.`
      : `Revoke "${k.name}"? Any extension using it will be disconnected.`
    if (!window.confirm(msg)) return
    setRevoking(k.id)
    try {
      await revokeKey(k.id)
      toast('Key revoked', 'ok')
    } catch (err) {
      toast(err.message || 'Could not revoke the key', 'err')
    } finally {
      setRevoking('')
    }
  }

  return (
    <div className="sbox">
      <div className="sbox-h">
        <div className="sbox-ic">
          <IconKeyOutline />
        </div>
        <h3>API keys</h3>
      </div>
      <p>
        An API key connects the Coldcast browser extension to your account. Create a key, open the
        extension (popup or sidebar), paste it, and click <b>Connect</b>. Use a separate key for each
        browser or computer so you can revoke one without affecting the others.
      </p>

      <form className="apik-new" onSubmit={create}>
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Key name, e.g. Work laptop"
          maxLength={60}
          autoComplete="off"
          spellCheck="false"
          disabled={creating || atMax}
        />
        <button type="submit" className="btn btn-p" disabled={creating || atMax || loading}>
          <IconPlus /> {creating ? 'Creating…' : 'Create key'}
        </button>
      </form>
      {atMax && <p className="setup-note" style={{ marginTop: 8 }}>You've reached the limit of {apiKeysMax} keys. Revoke one you no longer use to create another.</p>}

      {!hideFresh && <FreshKeyBox freshKey={freshKey} onDone={() => setHideFresh(true)} />}

      <div className="apik-list">
        {loading ? (
          <div className="apik-empty">Loading your keys…</div>
        ) : keys.length === 0 ? (
          <div className="apik-empty">No API keys yet — create one above to connect the extension.</div>
        ) : (
          <table className="apik-tbl">
            <thead>
              <tr>
                <th>Name</th>
                <th>Key</th>
                <th>Created</th>
                <th>Last used</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {keys.map((k) => (
                <tr key={k.id}>
                  <td className="apik-name">
                    {k.name}
                    {localExt.keyHash && localExt.keyHash === k.keyHash && <span className="apik-badge">This browser</span>}
                  </td>
                  <td><code className="apik-hint">{k.hint}</code></td>
                  <td>{when(k.createdAt)}</td>
                  <td>{k.lastUsedAt ? when(k.lastUsedAt) : 'Never'}</td>
                  <td className="apik-act">
                    <button className="btn btn-d btn-sm" onClick={() => revoke(k)} disabled={revoking === k.id}>
                      <IconTrash /> {revoking === k.id ? 'Revoking…' : 'Revoke'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="help-cta" style={{ marginTop: 16 }}>
        <div className="help-ic">!</div>
        <div>
          Keep your keys private — anyone who has one can run jobs on your account and spend your credits.
          New to the extension? Use the <b>Get extension</b> button at the top to install it.
        </div>
      </div>
    </div>
  )
}
