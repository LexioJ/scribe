import { ref } from 'vue'
import axios from '@nextcloud/axios'
import { getCurrentUser } from '@nextcloud/auth'
import { emit } from '@nextcloud/event-bus'
import { generateUrl } from '@nextcloud/router'

export const SignedIn = Object.freeze({ SAME: 'same', OTHER: 'other', NOBODY: 'nobody' })

/**
 * This page belongs to somebody who is not signed in any more, or somebody else is. As long as this is true, NOTHING of Scribe
 * goes to the server, whatever wants to send it: what was said would land in the account of the next one.
 */
export const isHeld = ref(false)
/** … and somebody else is signed in */
export const isOther = ref(false)

export function hold(other = false) {
    isHeld.value = true
    isOther.value = other
}
export function letPass() {
    isHeld.value = isOther.value = false
}

const signedOut = () => Object.assign(new Error('Nobody or somebody else is signed in, so nothing is sent'), { code: 'ERR_SIGNED_OUT' })
/** @returns {Promise<string|null>} who is signed in by now; rejects without a connection, or during an update */
async function askWho() {
    const { user } = await (await fetch(generateUrl('/apps/scribe/api/session'), { cache: 'no-store' })).json()
    if (user === undefined) throw new Error('Nobody knows who is signed in')
    return user
}
const isMe = (user) => user === getCurrentUser()?.uid

/** Browsers read a header letter by letter, and "jörg" arrives as "jÃ¶rg" */
function readName(header) {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(header, sign => sign.charCodeAt(0)))
    } catch {
        return header
    }
}
const known = new Set()
/** Nextcloud names the user in most of its answers. Only a hint: if it looks like somebody else, Scribe asks. */
async function isForeign(headers) {
    const name = headers?.['x-user-id']
    if (!name || !getCurrentUser() || isMe(name) || isMe(readName(name)) || known.has(name)) return false
    const user = await askWho()
    if (isMe(user)) {
        known.add(name)
        return false
    }
    hold(user !== null)
    return true
}

/**
 * The request token that belongs to the user of this page for certain. It belongs to a session: the server refuses it for
 * everybody else, except where it does not look at it, see makeSure().
 */
let trusted = axios.defaults?.headers?.requesttoken
const asks = new Map()
/** A new token says nothing about whose it is */
function trust(token) {
    if (!asks.has(token)) {
        asks.set(token, askWho().then((user) => {
            if (isMe(user)) trusted = token
            else hold(user !== null)
        }).finally(() => asks.delete(token)))
    }
    return asks.get(token)
}
/** Before a request for which the server does not look at the token (OCS-APIRequest): it would count for whoever is signed in. */
export async function makeSure() {
    if (!getCurrentUser()) return
    await mayGoOn()
    const user = await askWho()
    if (isMe(user)) return
    hold(user !== null)
    throw signedOut()
}

/** Where nobody looks whether the user is back, the next request does it, but not each of many */
const AGAIN_MS = 5000
let lookedAt = 0
async function mayGoOn() {
    if (!isHeld.value) return
    if (Date.now() - lookedAt > AGAIN_MS) {
        lookedAt = Date.now()
        await renewToken().catch(() => {})
    }
    if (isHeld.value) throw signedOut()
}

/*
 * All requests of Scribe go through this one object, and its token changes without anybody asking: Nextcloud hands a new one to
 * every part of the page now and then, and as soon as there is a connection again. The library fetches one by itself if the old
 * one is refused, and repeats the request with it. Both take that of whoever is signed in by now. So the page may never notice
 * that its session has ended, for example if that happened without a connection.
 */
axios.interceptors?.request.use(async (config) => {
    await mayGoOn()
    const token = config.headers?.requesttoken
    if (!token || token === trusted || !getCurrentUser() || config.url?.endsWith('/csrftoken')) return config
    await trust(token)
    if (isHeld.value) throw signedOut()
    return config
})
axios.interceptors?.response.use(async (response) => {
    if (!await isForeign(response.headers)) return response
    // Also the token of somebody else: with this error the library does not repeat anything
    throw signedOut()
}, async (error) => {
    await isForeign(error?.response?.headers).catch(() => {})
    throw error
})

/**
 * Whether the user of this page is signed in again. If so, every part of it that sends something gets a new request token, the
 * old one no longer counts.
 *
 * @returns {Promise<string>} one of SignedIn; rejects without a connection
 */
export async function renewToken() {
    // The token first: if somebody else signs in between the two, it is worth nothing in their session
    const { token } = await (await fetch(generateUrl('/csrftoken'), { cache: 'no-store' })).json()
    const user = await askWho()
    if (user === null) return SignedIn.NOBODY
    if (!isMe(user)) return SignedIn.OTHER
    trusted = token
    document.head.dataset.requesttoken = token
    emit('csrf-token-update', { token })
    letPass()
    return SignedIn.SAME
}

const RELOAD_KEY = 'scribe-reloaded'
const RELOAD_MS = 10 * 60_000
/**
 * This page shows what belongs to somebody else, so a new one takes its place. Never twice in a row: whatever is wrong then, it
 * would go on for ever.
 *
 * @returns {boolean} false if that did not help just now
 */
export function reloadOnce() {
    try {
        if (Date.now() - Number(sessionStorage.getItem(RELOAD_KEY)) < RELOAD_MS) return false
        sessionStorage.setItem(RELOAD_KEY, String(Date.now()))
    } catch {
        return false // Without a memory nobody knows
    }
    window.location.reload()
    return true
}
