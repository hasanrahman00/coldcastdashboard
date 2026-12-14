// ─────────────────────────────────────────────────────────────────────────────
//  The data platform: the v0.6 extension (connected through Core, no API keys),
//  jobs and leads on the data server, lists, and the Admin provider logins and
//  proxies. This is the dashboard now, in every deployment, with no setting.
//    VITE_DATA_PLATFORM=off       emergency only: bring back the old Sales
//                                 Navigator page and the API-key extension page
//    VITE_EXTENSION_ID=<id>       the Chrome extension id (default: the Web Store id,
//                                 the same for everyone who installs from the store).
//                                 May be a comma-separated list — the dashboard talks
//                                 to whichever one is actually installed, so a pinned
//                                 TEST build can be probed alongside the store build:
//                                 VITE_EXTENSION_ID=<store id>,<test id>
//    VITE_EXT_STORE_URL=<url>     the Chrome Web Store listing
// ─────────────────────────────────────────────────────────────────────────────

const flag = String(import.meta.env.VITE_DATA_PLATFORM || 'on').trim().toLowerCase()
export const DATA_PLATFORM = !['off', '0', 'false'].includes(flag)

// A list: the first is the primary (store build, used for the store link); any
// others are extra ids to probe, e.g. a pinned test build. See extension.js.
const idList = String(import.meta.env.VITE_EXTENSION_ID || 'bljolejpindiokpikdpalhofcbiphfoi')
  .split(',').map((s) => s.trim()).filter(Boolean)
export const EXTENSION_IDS = idList.length ? idList : ['bljolejpindiokpikdpalhofcbiphfoi']
export const EXTENSION_ID = EXTENSION_IDS[0]
export const EXT_STORE_URL =
  import.meta.env.VITE_EXT_STORE_URL || `https://chromewebstore.google.com/detail/${EXTENSION_ID}`
