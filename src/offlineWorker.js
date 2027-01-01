/*
 * Opens Scribe without a connection. As it is served by WorkerController, not a part of any other script.
 *
 * THE NETWORK ALWAYS COMES FIRST. With a connection everything is as if this worker did not exist, so a mistake in here, or in
 * what is kept, harms nobody who is online. Only if nobody answers, or a proxy says that there is no server behind it, it takes what the page has kept (src/utils/offlineStart.js).
 * It stores nothing itself and touches no request that changes or asks for data.
 *
 * NOTHING HERE MAY WAIT FOR EVER. As long as a single request is under way, the browser lets no other worker take over, not even
 * a right one. So whatever is waited for goes through limited(), the store and the database as well.
 */
/** The folder of this Nextcloud: another one below the same address has its own page, see webRoot.js */
const ROOT = new URL(self.registration.scope).pathname.replace(/(?:\/index\.php)?\/apps\/scribe\/?$/, '')
const STATE = `scribe-offline(${ROOT})`
const CURRENT = '/scribe-offline/current'
/** In a train a request may hang for minutes */
const PATIENCE_MS = 10_000
/** The browser's own store */
const STORE_MS = 3000
const LIMIT_MS = 60_000
/** Parts load each other. If each of them waited for ten seconds, the page would need minutes: after the first one nobody waits as long. */
const HURRY_MS = 1000
const HURRY_FOR_MS = 30_000
/** As for recordings */
const TOO_OLD_MS = 30 * 24 * 3600_000
const PART = /\.(?:m?js|css|wasm|woff2?|ttf|svg|png|jpg|webp|ico)$/

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', event => event.waitUntil(limited(self.clients.claim(), STORE_MS)))
self.addEventListener('fetch', (event) => {
    const { request } = event
    const { origin, pathname } = new URL(request.url)
    // Files of people are no part of Scribe, whatever they are called
    if (request.method !== 'GET' || origin !== self.location.origin || /\/remote\.php\//.test(pathname)) return
    const own = pathname.match(/\/part\/([^/]+)$/)
    // Only the page itself. A download that takes its time gets no page of ours.
    if (request.mode === 'navigate') { if (self.registration.scope === `${origin}${pathname}`) event.respondWith(openPage(request)) }
    else if (own) event.respondWith(loadOwn(own[1]))
    else if (PART.test(pathname)) event.respondWith(loadPart(request))
})

/** @returns {Promise<any|null>} null as well if it fails or takes too long */
function limited(work, ms) {
    let timer
    return Promise.race([Promise.resolve(work).catch(() => null), new Promise((resolve) => { timer = setTimeout(resolve, ms, null) })]).finally(() => clearTimeout(timer))
}
let hurriesUntil = 0
/** @returns {Promise<Response|null>} null without a connection, or if it takes too long */
async function askNetwork(network, isPage = false) {
    const began = Date.now()
    // Never hurry with the page: a server that needs two seconds for it would bring the old one, although there is a connection
    const patience = began < hurriesUntil && !isPage ? HURRY_MS : PATIENCE_MS
    const answer = await limited(network, patience)
    if (answer) hurriesUntil = 0
    else if (Date.now() - began >= patience) hurriesUntil = Date.now() + HURRY_FOR_MS
    return answer
}

/** A proxy says so if there is no server behind it. 503 is Nextcloud itself: during an update it has a page of its own. */
const NOBODY_BEHIND = [502, 504]

/**
 * There is no Scribe on this server any more, or not for this user. Nobody else could tell this browser: with the app, its script
 * for all pages is gone as well. Whoever went on recording without a connection would do it for nobody. If Scribe comes back, so
 * does this worker, and recordings that wait lie elsewhere.
 */
async function goAway(address) {
    // Some proxies answer with 404 as well while there is no server behind them, and just then the kept page is needed
    const nextcloud = await limited(fetch(`${ROOT}/status.php`, { cache: 'no-store' }).then(answer => answer.ok ? answer.json() : null), PATIENCE_MS)
    if (!nextcloud?.installed || nextcloud.maintenance || nextcloud.needsDbUpgrade) return
    // The server may have come back just between the two
    if ((await limited(fetch(address, { cache: 'no-store' }), PATIENCE_MS))?.status !== 404) return
    await self.registration.unregister()
    for (const name of await caches.keys()) if (name === STATE || name.startsWith(`scribe-offline-parts(${ROOT})-`)) await caches.delete(name)
}

async function openPage(request) {
    const network = fetch(request)
    const answer = await askNetwork(network, true)
    if (answer) {
        if (answer.status === 404) goAway(request.url).catch(() => {})
        const kept = NOBODY_BEHIND.includes(answer.status) ? await limited(readKept(), STORE_MS) : null
        return kept ? showKept(kept, true) : answer
    }
    // It may still come. If not, the browser says what is wrong.
    return await limited(readPage(), STORE_MS) ?? await limited(network, LIMIT_MS) ?? Response.error()
}

async function loadPart(request) {
    const network = fetch(request)
    const answer = await askNetwork(network)
    if (answer && (answer.ok || answer.type === 'opaque')) return answer
    // No connection, or a part of a version that is gone from the server: the page that is open may still need it
    return await limited(findPart(request.url), STORE_MS) ?? answer ?? await limited(network, LIMIT_MS) ?? Response.error()
}

/**
 * A worker for speech recognition is only served from here if its address lies beside the page, and with the app in custom_apps it
 * does not. So a page that was opened without a connection asks for its scripts below "…/apps/scribe/part/", see partAddress().
 */
async function loadOwn(name) {
    const find = async () => {
        const current = await readCurrent()
        return current && findPart(current.folder + name)
    }
    return await limited(find(), STORE_MS) ?? Response.error()
}

/** Everybody who uses this browser can change what lies in its store. So only what has the checksum of the page that kept it. */
async function findPart(address) {
    const kept = await readKept()
    const place = kept && await caches.open(kept.parts)
    const without = own => own.split('?')[0]
    // Behind most addresses stands the version. After an update, on a slow server, the new page must not get a script of the old one.
    const isOther = kept && !kept.sums[address] && Object.keys(kept.sums).some(own => own.includes('?') && address.includes('?') && without(own) === without(address))
    if (isOther) return null
    // Workers have the time there, and what the page has not used yet was kept without anything
    const found = place && (await place.match(address, { ignoreVary: true }) ?? await place.match(address, { ignoreVary: true, ignoreSearch: true }))
    if (!found) return null
    const bytes = await found.arrayBuffer()
    const sum = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('')
    const isOurs = Object.entries(kept.sums).some(([own, wanted]) => wanted === sum && without(own) === without(address))
    return isOurs ? new Response(bytes, { headers: found.headers, status: found.status }) : null
}

async function readCurrent() {
    // Not open(): that would create it
    const answer = await caches.match(CURRENT, { cacheName: STATE })
    return answer ? answer.json() : null
}

let last = null // what was opened last: a page asks for more than a hundred parts
/**
 * The page has the name of the user in it. So it is locked with the key of this browser, which is gone after signing out, see
 * utils/journal.js. Nobody can change it without that key either.
 *
 * @returns {Promise<{html: string, headers: object, parts: string, sums: object, keptAt: number}|null>}
 */
async function readKept() {
    const current = await readCurrent()
    const key = current && await readKey(current.key)
    if (!key) return null
    if (last?.page !== current.page) {
        const bytes = text => Uint8Array.from(atob(text), sign => sign.charCodeAt(0))
        const open = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(current.iv), additionalData: new TextEncoder().encode(`scribe-offline/page${ROOT}`) }, key, bytes(current.page))
        last = { page: current.page, kept: JSON.parse(new TextDecoder().decode(open)) }
    }
    // The clock of a computer may have been wrong
    return Math.abs(Date.now() - last.kept.keptAt) > TOO_OLD_MS ? null : last.kept
}

/** The page has to know that it is an old one. isGateway: something answers, but not the server. */
function showKept({ html, headers }, isGateway = false) {
    return new Response(html.replace('<head', `<head data-scribe-kept="true"${isGateway ? ' data-scribe-gateway="true"' : ''}`), { headers })
}

/** @returns {Promise<Response|null>} the page, or for whoever is signed out one that says so */
async function readPage() {
    const kept = await readKept().catch(() => null)
    if (kept) return showKept(kept)
    const locked = (await readCurrent())?.locked
    if (!locked) return null
    const plain = text => String(text).replace(/[&<>"']/g, sign => `&#${sign.charCodeAt(0)};`)
    return new Response(`<!doctype html><html lang="${plain(locked.language)}"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Scribe</title><style>body{font:18px/1.5 system-ui,sans-serif;max-width:34em;margin:15vh auto;padding:0 1em;color-scheme:light dark}</style><h1>${plain(locked.title)}</h1><p>${plain(locked.text)}</p>`, {
        status: 503,
        // Nothing in it runs, whatever somebody has put there
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'" },
    })
}

function readKey(name) {
    return new Promise((resolve) => {
        const opening = indexedDB.open('scribe-device')
        // There is none, and none shall be made here
        opening.onupgradeneeded = () => opening.transaction.abort()
        opening.onerror = opening.onblocked = () => resolve(null)
        opening.onsuccess = () => {
            const database = opening.result
            database.onversionchange = () => database.close()
            const asking = database.transaction('keys').objectStore('keys').get(name)
            asking.onsuccess = () => { database.close(); resolve(asking.result ?? null) }
            asking.onerror = () => { database.close(); resolve(null) }
        }
    })
}
