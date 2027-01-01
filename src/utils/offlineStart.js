import { getCurrentUser } from '@nextcloud/auth'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import { debug, warn } from './logger.js'
import { hasKey, keepsUnsent, knownPageKey, pageKey, pageKeyName } from './journal.js'
import { isModelCached } from './modelCache.js'
import { isOwnWindow } from './ownWindow.js'
import { platformName } from './platform.js'
import { rootOf } from './webRoot.js'

/**
 * Keeps in this browser what Scribe needs to open without a connection. offlineWorker.js only reads it, and only if nobody
 * answers. Everything that can go wrong happens here, on a page that is open and works.
 */
// The brackets: "/cloud" is not "/cloud1"
const stateName = (root) => `scribe-offline(${root})`
const partsName = (root) => `scribe-offline-parts(${root})-`
const CURRENT = '/scribe-offline/current'
const PART = /\.(?:m?js|css|wasm|woff2?|ttf|svg|png|jpg|webp|ico)$/
const AT_ONCE = 6
/** "words-CHAqKOZT.js": another content has another name. All others, such as the worker for Whisper, keep their name, and browsers keep them for half a year. */
const HAS_HASH = /-[\w-]{8}\.(?:js|css)$/
/** Workers have the time behind their address, so each recording would add one more of the same. They are kept without it. */
const IS_TIMED = /\?v=\d{10,}$/

const toBase64 = (bytes) => {
    let text = ''
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
    return btoa(text)
}

/** This page was opened without a connection. What the server has told it may be old, also its request token. */
export const isKeptPage = () => document.head.dataset.scribeKept === 'true'

/** The address of a script for a worker, on a page that was opened without a connection. Only offlineWorker.js knows it, the server does not. */
export const partAddress = (name) => `${window.location.origin}${window.location.pathname.replace(/\/*$/, '')}/part/${name}`

/** @returns {{isOn: boolean, parts: {all: string[], whisper: string[]}}} parts: from the folder of Scribe, see OfflineParts.php */
const fromServer = () => loadState('scribe', 'offline', { isOn: false, parts: { all: [], whisper: [] } })

/** Without the copy of a recording, something recorded offline would only stand on the page */
export const startsOffline = () => Boolean(fromServer().isOn && keepsUnsent() && navigator.serviceWorker && globalThis.caches)

/** As the manifest: beside the page, whatever its address. It reaches this address and nothing else. */
const workerUrl = () => `${window.location.origin}${window.location.pathname.replace(/\/*$/, '')}/worker`

// Whether it is worth 15 MB
const wantedName = (root = rootOf()) => `scribe_offline(${root})`
/** Somebody has recorded something here, or has asked for it */
export function wantOffline() {
    try {
        localStorage.setItem(wantedName(), 'true')
    } catch {
        // A private window: with the next visit nothing would be left anyway
    }
}
/** Whoever only looks at Scribe once loads nothing. What is there already is kept up to date. */
async function isWanted() {
    try {
        if (localStorage.getItem(wantedName()) === 'true') return true
    } catch {
        // see above
    }
    return isOwnWindow() || await readCurrent(rootOf()) !== null
}
/** The browser says so itself. Most of them say nothing, then it is not known. */
const costsMoney = () => Boolean(navigator.connection?.saveData || navigator.connection?.type === 'cellular')

async function readCurrent(root) {
    const answer = await globalThis.caches?.match(CURRENT, { cacheName: stateName(root) })
    return answer ? answer.json() : null
}

/**
 * For the settings, which are another page.
 *
 * @param {string} address of the page of Scribe
 * @param {string} owner whose page it has to be, see pageKeyName()
 */
export async function isReadyOffline(address, owner) {
    try {
        const root = rootOf(new URL(address, window.location.href).pathname)
        const current = await readCurrent(root)
        return current?.key === pageKeyName(owner, root) && (await caches.keys()).includes(current.parts) && await hasKey(current.key)
    } catch {
        return false
    }
}

/**
 * @param {{isAsked?: boolean}} options isAsked: somebody waits for it, whatever it costs
 * @returns {Promise<boolean>} whether Scribe can be opened without a connection now
 */
export async function keepForOffline({ isAsked = false } = {}) {
    if (isKeptPage()) return true
    if (!startsOffline()) {
        await forgetOffline()
        return false
    }
    if (isAsked) wantOffline()
    try {
        if (!isAsked && !await isWanted()) return false
        await navigator.serviceWorker.register(workerUrl(), { updateViaCache: 'none' })
        // One tab at a time: another one deletes the parts of all other versions
        const keep = async () => {
            const found = await keepParts(isAsked || !costsMoney())
            if (found) await keepPage(found)
            return found !== null
        }
        return await (navigator.locks ? navigator.locks.request(stateName(rootOf()), keep) : keep())
    } catch (err) {
        // As before: Scribe needs a connection to open
        warn('Scribe cannot be opened without a connection', err?.name, err?.message)
        return false
    }
}

function mainScript() {
    const own = document.querySelector('script[src*="/scribe-main."]')?.src
    if (!own) throw new Error('Where the scripts of Scribe lie is not known')
    return own
}

const sumOf = async bytes => [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(byte => byte.toString(16).padStart(2, '0')).join('')
const boundTo = () => ({ name: 'AES-GCM', additionalData: new TextEncoder().encode(`scribe-offline/page${rootOf()}`) })
/** @returns {Promise<object>} the checksums of what lies there already, which only this browser and this user can have written */
async function readSums() {
    try {
        const current = await readCurrent(rootOf())
        const bytes = text => Uint8Array.from(atob(text), sign => sign.charCodeAt(0))
        return JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ ...boundTo(), iv: bytes(current.iv) }, await knownPageKey(), bytes(current.page)))).sums
    } catch {
        return {} // nothing yet, or somebody else's
    }
}

/** The page has used them, or may need them later: dialogs are loaded when they open */
function listParts(hasWhisper) {
    const used = [
        ...[...document.querySelectorAll('script[src], link[rel="stylesheet"][href]')].map(({ src, href }) => src || href),
        ...performance.getEntriesByType('resource').map(({ name }) => name),
    ].filter(address => { const { origin, pathname } = new URL(address, window.location.href); return origin === window.location.origin && PART.test(pathname) && !/\/remote\.php\/|\/core\/preview/.test(pathname) && !IS_TIMED.test(address) })
    const own = mainScript()
    const { all, whisper } = fromServer().parts
    const more = [...all, ...(hasWhisper ? whisper : [])].map(name => new URL(`../${name}`, own).href)
    // The script of the page itself has "?v=" behind it, and the others load it without
    return { needed: more, used: [...new Set(used)].filter(address => !more.includes(address)) }
}

/**
 * All of one version in a place of its own, and only used when everything is there. Never one part from here and one from there.
 *
 * @param {boolean} mayLoad otherwise only if there is nothing to load
 * @returns {Promise<{parts: string, sums: object}|null>} the name of that place and the checksum of everything in it, null if something is missing
 */
async function keepParts(mayLoad) {
    const before = await readSums()
    const { needed, used } = listParts(await isModelCached().catch(() => false))
    const own = [...needed, ...used.filter(address => /\/scribe[-/]/.test(address))].sort()
    const name = partsName(rootOf()) + (await sumOf(new TextEncoder().encode(own.join('\n')))).slice(0, 16)
    const place = await caches.open(name)
    const isNew = !(await place.keys()).length
    // Whoever uses this browser can put something there. Only what an earlier page has loaded itself counts.
    const sums = {}
    for (const { url } of await place.keys()) {
        if (before[url]) sums[url] = before[url]
        else await place.delete(url)
    }
    const queue = [...needed.map(address => ({ address, isNeeded: true })), ...used.map(address => ({ address, isNeeded: false }))].filter(({ address }) => !sums[address])
    if (!mayLoad && queue.some(({ isNeeded }) => isNeeded)) {
        if (isNew) await caches.delete(name)
        return null
    }
    try {
        await Promise.all(Array.from({ length: AT_ONCE }, async () => {
            for (let next = queue.shift(); next; next = queue.shift()) {
                const { pathname, search } = new URL(next.address)
                const answer = await fetch(next.address, { cache: search || HAS_HASH.test(pathname) ? 'force-cache' : 'no-cache' })
                if (answer.ok) {
                    const bytes = await answer.arrayBuffer()
                    // Unpacked by now
                    await place.put(next.address, new Response(bytes, { headers: { 'Content-Type': answer.headers.get('Content-Type') ?? '' } }))
                    sums[next.address] = await sumOf(bytes)
                } else if (next.isNeeded) throw new Error(`${answer.status} for a part of Scribe`)
            }
        }))
    } catch (err) {
        // Recordings need the room more than this does
        if (isNew && err?.name === 'QuotaExceededError') await caches.delete(name)
        throw err
    }
    return { parts: name, sums }
}

/** Whether the page wants a script or style of another version than the one that is kept: the same address, and something else behind it */
function hasOtherParts(html, sums) {
    const without = address => address.split('?')[0]
    const kept = new Set(Object.keys(sums).filter(address => address.includes('?')).map(without))
    return [...new DOMParser().parseFromString(html, 'text/html').querySelectorAll('script[src], link[rel="stylesheet"][href]')]
        .map(element => new URL(element.getAttribute('src') ?? element.getAttribute('href'), window.location.href).href)
        .some(address => kept.has(without(address)) && !sums[address])
}

async function keepPage({ parts, sums }) {
    // With the style of the own window, which does nothing in a tab
    const answer = await fetch(`${window.location.pathname}?window=own`, { cache: 'no-store' })
    const html = await answer.text()
    // Signed out meanwhile, or the page of an update
    if (!answer.ok || answer.redirected || !html.includes('id="initial-state-scribe-journal"')) throw new Error('This is not the page of Scribe')
    // This page may be an old one, and somebody else has signed in since
    if (new DOMParser().parseFromString(html, 'text/html').head.dataset.user !== getCurrentUser()?.uid) throw new Error('This is the page of somebody else')
    // An update while this page was open: its parts are the old ones, and this is the new page. The next visit keeps both.
    if (hasOtherParts(html, sums)) throw new Error('There was an update meanwhile')
    // Not before: signed out meanwhile, nobody shall make a new one
    const key = await pageKey()
    const headers = Object.fromEntries(['content-type', 'content-security-policy', 'feature-policy', 'permissions-policy', 'referrer-policy', 'x-content-type-options', 'x-frame-options'].map(name => [name, answer.headers.get(name)]).filter(([, value]) => value))
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const page = await crypto.subtle.encrypt({ ...boundTo(), iv }, key, new TextEncoder().encode(JSON.stringify({ html, headers, parts, sums, keptAt: Date.now() })))
    const current = { parts, folder: new URL('.', mainScript()).href, key: pageKeyName(), iv: toBase64(iv), page: toBase64(new Uint8Array(page)), locked: lockedPage() }
    // One step: from now on this page and its parts, before that the ones of before
    await (await caches.open(stateName(rootOf()))).put(CURRENT, new Response(JSON.stringify(current), { headers: { 'Content-Type': 'application/json' } }))
    for (const name of await caches.keys()) if (name.startsWith(partsName(rootOf())) && name !== parts) await caches.delete(name)
    debug('Scribe can be opened without a connection')
}

/** For whoever comes after signing out: nothing about anybody. Only texts, offlineWorker.js makes a page of them. */
const lockedPage = () => ({
    language: document.documentElement.lang || 'en',
    title: t('scribe', 'There is no connection'),
    text: t('scribe', 'Without a connection, Scribe only opens for whoever is signed in. Please connect and sign in to {platform} once.', { platform: platformName() }, undefined, { escape: false, sanitize: false }),
})

/** Switched off: nothing is left of it, and the browser goes back to how it was */
export async function forgetOffline() {
    try {
        for (const registration of await navigator.serviceWorker?.getRegistrations() ?? []) {
            const worker = registration.active ?? registration.waiting ?? registration.installing
            if (worker?.scriptURL === workerUrl()) await registration.unregister()
        }
        for (const name of await globalThis.caches?.keys() ?? []) if (name === stateName(rootOf()) || name.startsWith(partsName(rootOf()))) await caches.delete(name)
    } catch (err) {
        warn('Could not delete what was kept for opening without a connection', err?.name)
    }
}
