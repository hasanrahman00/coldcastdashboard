// ─────────────────────────────────────────────────────────────────────────────
//  The new data platform: the v0.6 extension (connected through Core, no API
//  keys), jobs and leads on the data server, and lists.
//
//  Off until release: the extension README says to switch everything over
//  together (Core's /api/ext/*, the data server and this dashboard). While off,
//  the dashboard keeps the old Sales Navigator page and the API-key extension page.
//    VITE_DATA_PLATFORM=on        turn the new pages on
//    VITE_EXTENSION_ID=<id>       the Chrome extension id (externally_connectable)
//    VITE_EXT_STORE_URL=<url>     the Chrome Web Store listing
// ─────────────────────────────────────────────────────────────────────────────

const flag = String(import.meta.env.VITE_DATA_PLATFORM || '').toLowerCase()
export const DATA_PLATFORM = flag === 'on' || flag === '1' || flag === 'true'

export const EXTENSION_ID = import.meta.env.VITE_EXTENSION_ID || 'bljolejpindiokpikdpalhofcbiphfoi'
export const EXT_STORE_URL =
  import.meta.env.VITE_EXT_STORE_URL || `https://chromewebstore.google.com/detail/${EXTENSION_ID}`
