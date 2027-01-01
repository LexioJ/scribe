import axios from '@nextcloud/axios'
import { getCurrentUser } from '@nextcloud/auth'
import { loadState } from '@nextcloud/initial-state'
import { generateUrl } from '@nextcloud/router'
import { warn } from './logger.js'
import { rootOf } from './webRoot.js'

/**
 * What a recording has so far, in the browser's own files (OPFS), until all of it is stored on the server.
 *
 * Not in the database of the browser or in localStorage: when a session has ended, a script of Nextcloud on every page
 * empties both, in the very moment they are needed.
 *
 * Every recording has a folder and a key of its own. That key lies beside it twice:
 * - "server": locked with the public key of the user. Only the server opens it, for whoever is signed in (JournalKeys).
 * - "device": locked with a key of this browser. That one cannot be exported, but whoever uses this browser can use it, also
 *   somebody else if the user has not signed out. So it only exists while there is no connection (setOffline()): without it,
 *   nobody could read a recording on the way after a crash. With a connection the server opens it, and asks who is there.
 *
 * All accounts of a browser share these files. So "owner" says whose they are, with a random number from the server.
 */
const FOLDER = 'scribe-unsent'
const DATABASE = 'scribe-device'
/** takeUp(): the server was asked, and cannot open it either */
export const LOCKED = 'locked'
export const KEEP_MS = 30 * 24 * 3600_000
/** A clock may be wrong once. So something has to be too old for a day before it goes. */
const REALLY_OLD_MS = 24 * 3600_000
/** So long the browser remembers that something was deleted, to tell it */
const TELL_MS = 90 * 24 * 3600_000
/** A folder without a readable "owner": somebody has just begun it, or the browser broke off there */
const UNFINISHED_MS = 24 * 3600_000

const AES = { name: 'AES-GCM', length: 256 }
/** SHA-1, because PHP knows no other one here before 8.5. For this purpose it is as good. */
const OAEP = { name: 'RSA-OAEP', hash: 'SHA-1' }
const IV_LENGTH = 12

const toBytes = (text) => Uint8Array.from(atob(text), sign => sign.charCodeAt(0))
const toBase64 = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)))
const soundName = (part, number) => `sound-${part}-${number}`

/** @returns {{key: string|null, owner: string|null, keeps: boolean}} what the server says, see PageController */
const fromServer = () => loadState('scribe', 'journal', { key: null, owner: null, keeps: false })

/** Whether new recordings are kept. If the administrators have switched it off, what is there already is still sent. */
export function keepsUnsent() {
    const { key, owner, keeps } = fromServer()
    return Boolean(key && owner && keeps && navigator.storage?.getDirectory && globalThis.crypto?.subtle)
}

async function openFolder(create = false) {
    const root = await navigator.storage.getDirectory()
    return root.getDirectoryHandle(FOLDER, { create })
}

/** Either all of it is there afterwards or what was there before, also if the browser crashes meanwhile */
async function write(folder, name, content) {
    const file = await folder.getFileHandle(name, { create: true })
    const stream = await file.createWritable()
    try {
        await stream.write(content)
        await stream.close()
    } catch (err) {
        await stream.abort().catch(() => {})
        throw err
    }
}
const readFile = async (folder, name) => (await (await folder.getFileHandle(name)).getFile()).arrayBuffer()

/** Each piece only fits into its own place: with its name, it cannot be put somewhere else */
const place = (id, name) => new TextEncoder().encode(`${id}/${name}`)
async function lock(key, id, name, content) {
    const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH))
    return new Blob([iv, await crypto.subtle.encrypt({ name: AES.name, iv, additionalData: place(id, name) }, key, content)])
}
async function unlock(key, id, name, content) {
    return crypto.subtle.decrypt({ name: AES.name, iv: content.slice(0, IV_LENGTH), additionalData: place(id, name) }, key, content.slice(IV_LENGTH))
}

const asPromise = (request) => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    // Another tab is just deleting it
    request.onblocked = () => reject(new Error('blocked'))
})
/** The keys of this browser. Nextcloud deletes all of them when somebody signs out. */
async function withKeys(mode, work) {
    const opening = indexedDB.open(DATABASE, 1)
    opening.onupgradeneeded = () => opening.result.createObjectStore('keys')
    const database = await asPromise(opening)
    // Otherwise signing out in another tab could not delete it
    database.onversionchange = () => database.close()
    try {
        return await work(database.transaction('keys', mode).objectStore('keys'))
    } finally {
        database.close()
    }
}
/** With the folder of this Nextcloud, see webRoot.js. src/offlineKey.js reads these names as well. */
const keyName = (owner, id) => [owner, id, rootOf()].filter(Boolean).join('/')
const markName = () => `scribe_keys_of(${rootOf()})`
/** Whose keys lie here. It comes before every key, so there is none without it: src/offlineKey.js deletes those of anybody else. */
function markKeys() {
    isOver = false
    try {
        localStorage.setItem(markName(), getCurrentUser()?.uid ?? '')
    } catch {
        // Then the next page of the platform deletes them. Better too soon than never.
    }
}
/** Beside those of recordings: the one for the page that opens without a connection, see offlineStart.js. It opens no recording. */
const PAGE = 'page('
/** The account beside its keys, in the same step: after a crash, the mark in localStorage may never have reached the disk */
const WHOSE = 'whose('
const putKey = (put) => withKeys('readwrite', (keys) => {
    keys.put(getCurrentUser()?.uid ?? '', `${WHOSE}${rootOf()})`)
    return asPromise(put(keys))
})
export const pageKeyName = (owner = fromServer().owner, root = rootOf()) => `${PAGE}${root})/${owner}`
export const hasKey = async (name) => Boolean(await findKey(name))
/**
 * Somebody has signed out in another tab. A recording goes on here, and may lose its connection later: then no new key must come for
 * whoever uses this browser next. The server opens it all the same.
 */
let isOver = false
globalThis.window?.addEventListener('storage', ({ key, newValue }) => { if (key === null || (key === markName() && !newValue)) isOver = true })
/** @returns {Promise<CryptoKey|undefined>} makes none */
export const knownPageKey = () => findKey(pageKeyName())
/** Only for whoever is certainly signed in: the server has just handed out their page */
export async function pageKey() {
    markKeys()
    const known = await knownPageKey()
    if (known) return known
    const fresh = await crypto.subtle.generateKey(AES, false, ['encrypt', 'decrypt'])
    // Another tab may have been faster: add() refuses then, and its key counts
    await putKey(keys => keys.add(fresh, pageKeyName())).catch(() => {})
    return findKey(pageKeyName())
}
const findKey = (name) => withKeys('readonly', keys => asPromise(keys.get(name)))
const forgetKey = (name) => withKeys('readwrite', keys => asPromise(keys.delete(name)))

/**
 * Whenever Scribe opens: the keys of everybody else go, they have not signed out. So do those whose recording is gone.
 * What they were for is not lost, the server opens it for whoever has recorded it.
 */
export async function forgetOtherKeys() {
    if (!globalThis.indexedDB) return
    try {
        const { owner } = fromServer()
        const ids = new Set()
        const all = await openFolder().catch(() => null)
        if (all) for await (const id of all.keys()) ids.add(id)
        for (const name of await withKeys('readonly', keys => asPromise(keys.getAllKeys()))) {
            if (name === pageKeyName() || String(name).startsWith(WHOSE)) continue
            // Of another Nextcloud below the same address: somebody else there does not matter here
            if (String(name).startsWith(PAGE) && !String(name).startsWith(`${PAGE}${rootOf()})/`)) continue
            const [whose, id, ...folder] = String(name).split('/')
            if (!String(name).startsWith(PAGE) && folder.join('/') !== rootOf()) continue
            if (whose !== owner || !ids.has(id)) await forgetKey(name)
        }
    } catch (err) {
        warn('Could not look through the keys of this browser', err?.name)
    }
}

/**
 * Keep a new recording. Whatever goes wrong here never disturbs it; then `isSafe()` is false.
 *
 * @returns {Promise<Journal|null>} null if this browser cannot keep anything
 */
export async function beginJournal() {
    if (!keepsUnsent()) return null
    try {
        const { owner } = fromServer()
        const id = crypto.randomUUID()
        const release = await hold(id)
        const raw = crypto.getRandomValues(new Uint8Array(32))
        // It can be read out by this page, see setOffline()
        const key = await crypto.subtle.importKey('raw', raw, AES, true, ['encrypt', 'decrypt'])
        const folder = await (await openFolder(true)).getDirectoryHandle(id, { create: true })
        const forServer = await crypto.subtle.importKey('spki', toBytes(fromServer().key), OAEP, false, ['encrypt'])
        await write(folder, 'server', await crypto.subtle.encrypt(OAEP, forServer, raw))
        raw.fill(0)
        await write(folder, 'owner', JSON.stringify({ owner, beganAt: Date.now() }))
        return createJournal({ id, owner, key, folder, release })
    } catch (err) {
        warn('This recording is not kept in the browser', err?.name)
        return null
    }
}

/**
 * As long as a tab works on a recording, no other one sends it.
 *
 * @returns {Promise<(() => Promise<void>)|null>} gives it back; null if another tab has it. The browser also gives it back if the tab is gone.
 */
export function hold(id) {
    if (!navigator.locks) return Promise.resolve(async () => {})
    return new Promise((resolve, reject) => {
        const isBack = navigator.locks.request(`scribe-unsent-${id}`, { ifAvailable: true }, (own) => {
            if (!own) return resolve(null)
            return new Promise(giveBack => resolve(() => { giveBack(); return isBack }))
        })
        isBack.catch(reject)
    })
}

/**
 * @typedef {object} Journal
 * @property {string} id the same for the server, so nothing is created twice
 * @property {(state: object) => void} save all that is not sound: text, entries, names. The newest one counts.
 * @property {(part: number, number: number, sound: Blob) => Promise<boolean>} addSound
 * @property {(isOffline: boolean) => Promise<void>} setOffline without a connection it can also be opened here, by whoever uses this browser
 * @property {() => Promise<void>} settle once everything is written
 * @property {() => boolean} isSafe whether all of it could be written so far
 * @property {() => Promise<void>} forget as soon as everything is on the server
 * @property {() => Promise<void>} close leave it for later
 */
function createJournal({ id, owner, key, folder, release }) {
    let waiting = null
    let writing = null
    let isForgotten = false
    let hasFailed = false
    /** One that failed is not the end: the next state has all of it again. A missing piece of sound stays missing. */
    let lacksSound = false
    const sounds = new Set()
    let opensHere = false
    let changing = Promise.resolve()

    async function writeStates() {
        while (waiting !== null && !isForgotten) {
            const state = waiting
            waiting = null
            try {
                await write(folder, 'state', await lock(key, id, 'state', new TextEncoder().encode(state)))
                hasFailed = false
            } catch (err) {
                hasFailed = true
                warn('Could not keep the text in the browser', err?.name)
            }
        }
    }

    const settle = async () => {
        while (writing || sounds.size) await Promise.all([writing, ...sounds])
        await changing
    }

    async function changeKey(isOffline) {
        const name = keyName(owner, id)
        try {
            if (!isOffline) {
                await forgetKey(name)
                await folder.removeEntry('device').catch(() => {})
                return
            }
            if (isOver) return
            const own = await crypto.subtle.generateKey(AES, false, ['encrypt', 'decrypt'])
            const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key))
            await write(folder, 'device', await lock(own, id, 'device', raw))
            raw.fill(0)
            markKeys()
            await putKey(keys => keys.put(own, name))
        } catch (err) {
            // Then it can only be opened with a connection
            warn('Could not change the key of this browser', err?.name)
        }
    }

    return {
        id,
        setOffline(isOffline) {
            if (isOffline === opensHere || isForgotten) return changing
            opensHere = isOffline
            changing = changing.then(() => isForgotten ? undefined : changeKey(isOffline))
            return changing
        },
        save(state) {
            if (isForgotten) return
            // At once, because the object may change before it is its turn
            waiting = JSON.stringify(state)
            writing ??= writeStates().finally(() => { writing = null })
        },
        addSound(part, number, sound) {
            if (isForgotten) return Promise.resolve(false)
            const name = soundName(part, number)
            const work = (async () => {
                await write(folder, name, await lock(key, id, name, await sound.arrayBuffer()))
                return true
            })().catch((err) => {
                lacksSound = true
                warn('Could not keep the sound in the browser', err?.name)
                return false
            }).finally(() => sounds.delete(work))
            sounds.add(work)
            return work
        },
        settle,
        isSafe: () => !hasFailed && !lacksSound,
        async forget() {
            isForgotten = true
            waiting = null
            await settle()
            await forgetKey(keyName(owner, id)).catch(err => warn('Could not delete a key of this browser', err?.name))
            await remove(id)
            await release()
        },
        close: () => release(),
    }
}

async function remove(id) {
    try {
        await (await openFolder()).removeEntry(id, { recursive: true })
    } catch (err) {
        if (err?.name !== 'NotFoundError') warn('Could not delete a recording from the browser', err?.name)
    }
}

/**
 * The recordings of this user that still wait here. What is too old goes, whoever it belongs to: its owner may never come back
 * to this browser. Those of this user are only marked, because somebody has to try to send them first, see expire().
 *
 * @returns {Promise<Array<{id: string, beganAt: number, isOld: boolean}>>} the oldest first
 */
export async function listUnsent() {
    const found = []
    let all
    try {
        all = await openFolder()
    } catch {
        return found // Nothing was ever kept, or the browser cannot do it
    }
    const own = fromServer().owner
    const entries = []
    for await (const entry of all.entries()) entries.push(entry)
    for (const [id, folder] of entries) {
        try {
            const { owner, beganAt, deletedAt } = await readOwner(folder)
            if (deletedAt) {
                if (Math.abs(Date.now() - deletedAt) > TELL_MS) await removeUnused(id)
                continue
            }
            if (owner === null) {
                // Begun a day ago and never finished: there is nothing in it
                if (!beganAt) await removeUnused(id)
                continue
            }
            const isOld = await isTooOld(folder, beganAt)
            if (owner === own) found.push({ id, beganAt, isOld })
            else if (isOld) await expire(id)
        } catch (err) {
            warn('Could not look at a recording in the browser', err?.name)
        }
    }
    return found.sort((a, b) => a.beganAt - b.beganAt)
}

async function isTooOld(folder, beganAt) {
    if (Math.abs(Date.now() - beganAt) <= KEEP_MS) {
        await folder.removeEntry('old').catch(() => {})
        return false
    }
    const since = Number(new TextDecoder().decode(await readFile(folder, 'old').catch(() => new ArrayBuffer(0))))
    if (since) return Math.abs(Date.now() - since) > REALLY_OLD_MS
    await write(folder, 'old', String(Date.now()))
    return false
}

/** Too old, and nobody could store it. Only that it was there stays for a while, so that its owner gets to know. Not while a tab works on it. */
export async function expire(id) {
    const release = await hold(id)
    if (!release) return
    try {
        const all = await openFolder()
        const folder = await all.getDirectoryHandle(id)
        const { owner, beganAt } = await readOwner(folder)
        await remove(id)
        if (owner === null) return
        await forgetKey(keyName(owner, id)).catch(() => {})
        await write(await all.getDirectoryHandle(id, { create: true }), 'owner', JSON.stringify({ owner, beganAt, deletedAt: Date.now() }))
    } finally {
        await release()
    }
}

/** @returns {Promise<number[]>} when those recordings of this user began that were deleted since they were here. Told once. */
export async function takeExpired() {
    const told = []
    try {
        const all = await openFolder()
        const entries = []
        for await (const entry of all.entries()) entries.push(entry)
        for (const [id, folder] of entries) {
            const { owner, beganAt, deletedAt } = await readOwner(folder)
            if (!deletedAt || owner !== fromServer().owner) continue
            await removeUnused(id)
            told.push(beganAt)
        }
    } catch {
        // Nothing was ever kept
    }
    return told
}

async function readOwner(folder) {
    try {
        const { owner, beganAt, deletedAt = null } = JSON.parse(new TextDecoder().decode(await readFile(folder, 'owner')))
        if (typeof owner === 'string' && Number.isFinite(beganAt)) return { owner, beganAt, deletedAt }
    } catch {
        // Begun and never finished
    }
    let changedAt = 0
    for await (const file of folder.values()) if (file.kind === 'file') changedAt = Math.max(changedAt, (await file.getFile()).lastModified)
    return { owner: null, deletedAt: null, beganAt: Date.now() - changedAt > UNFINISHED_MS ? 0 : Date.now() }
}

/** Not while a tab still records into it */
async function removeUnused(id) {
    const release = await hold(id)
    if (!release) return
    await remove(id)
    await release()
}

/**
 * Take over a recording that waits here.
 *
 * @returns {Promise<{journal: Journal, state: object|null, sounds: Array<{part: number, number: number}>, readSound: Function}|null|undefined|'locked'>}
 *   undefined if another tab has it, null if nobody can open it without a connection, LOCKED if the server cannot do it either
 */
export async function takeUp(id) {
    const release = await hold(id)
    if (!release) return undefined
    try {
        const folder = await (await openFolder()).getDirectoryHandle(id)
        const { owner } = await readOwner(folder)
        const key = await openKey(id, owner, folder)
        if (!key || key === LOCKED) {
            await release()
            return key
        }
        const sounds = []
        let state = null
        for await (const [name, file] of folder.entries()) {
            const [, part, number] = name.match(/^sound-(\d+)-(\d+)$/) ?? []
            // An empty one: the browser broke off before anything was in it
            if (part && (await file.getFile()).size) sounds.push({ part: Number(part), number: Number(number) })
        }
        const content = await readFile(folder, 'state').catch(() => null)
        if (content?.byteLength) state = JSON.parse(new TextDecoder().decode(await unlock(key, id, 'state', content)))
        sounds.sort((a, b) => a.part - b.part || a.number - b.number)
        const readSound = async ({ part, number }) => {
            const name = soundName(part, number)
            return new Blob([await unlock(key, id, name, await readFile(folder, name))])
        }
        return { journal: createJournal({ id, owner, key, folder, release }), state, sounds, readSound }
    } catch (err) {
        await release()
        throw err
    }
}

async function openKey(id, owner, folder) {
    const toKey = (raw) => crypto.subtle.importKey('raw', raw, AES, true, ['encrypt', 'decrypt'])
    // With the owner that stands there, never for anybody else
    if (owner === null || owner !== fromServer().owner) return LOCKED
    try {
        const own = await findKey(keyName(owner, id))
        if (own) return await toKey(await unlock(own, id, 'device', await readFile(folder, 'device')))
    } catch {
        // Signed out meanwhile, then only the server can open it
    }
    try {
        const { data } = await axios.post(generateUrl('/apps/scribe/api/journal/open'), { locked: toBase64(await readFile(folder, 'server')) })
        return await toKey(toBytes(data.key))
    } catch (err) {
        warn('A recording in the browser cannot be opened now', err?.response?.status ?? err?.name)
        return err?.response?.status === 404 ? LOCKED : null
    }
}
