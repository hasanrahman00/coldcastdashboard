// ─────────────────────────────────────────────────────────────────────────────
//  The data platform: the v0.6 extension (connected through Core, no API keys),
//  jobs and leads on the data server, lists, and the Admin provider logins and
//  proxies. This is the dashboard now, in every deployment, with no setting.
//    VITE_DATA_PLATFORM=off       emergency only: bring back the old Sales
//                                 Navigator page and the API-key extension page
//    VITE_EXTENSION_ID=<id>       the Chrome extension id (default: the Web Store id,
//                                 the same for everyone who installs from the store)
//    VITE_EXT_STORE_URL=<url>     the Chrome Web Store listing
// ─────────────────────────────────────────────────────────────────────────────

const flag = String(import.meta.env.VITE_DATA_PLATFORM || 'on').trim().toLowerCase()
export const DATA_PLATFORM = !['off', '0', 'false'].includes(flag)

export const EXTENSION_ID = import.meta.env.VITE_EXTENSION_ID || 'bljolejpindiokpikdpalhofcbiphfoi'
export const EXT_STORE_URL =
  import.meta.env.VITE_EXT_STORE_URL || `https://chromewebstore.google.com/detail/${EXTENSION_ID}`
