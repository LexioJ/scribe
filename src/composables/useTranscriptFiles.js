import { ref, shallowRef } from 'vue'
import axios from '@nextcloud/axios'
import { generateOcsUrl, generateRemoteUrl, generateUrl } from '@nextcloud/router'
import { toFileName } from '../utils/fileName.js'
import { limited } from '../utils/limited.js'
import { error, warn } from '../utils/logger.js'
import { findSoundOf } from '../utils/soundOf.js'
import { isInConversation, shareWithConversation } from '../utils/shareWithConversation.js'
import { isUnclear, isWithoutServer } from '../utils/unclear.js'

const PROPERTIES = `<?xml version="1.0"?>
<d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">
    <d:prop><oc:fileid /><d:getlastmodified /><d:resourcetype /></d:prop>
</d:propfind>`

export { toFileName }

function encodePath(path) {
    return path.split('/').filter(Boolean).map(encodeURIComponent).join('/')
}

// Failed attempts before a leftover lock is released
const RELEASE_AFTER = 3

/** Nobody waits longer for a new title because of the sound */
const SOUNDS_MS = 5000

const folderOf = (path) => path.split('/').slice(0, -1).join('/')
/** "Budget (2)" → "Budget": text and sound get their numbers one by one */
const withoutNumber = (title) => title.replace(/ \(\d+\)$/, '')

/**
 * The user's transcripts: Markdown files in the configured Scribe folder.
 * Paths are relative to the user's home, e.g. 'Scribe/Budgetrunde.md'.
 *
 * @param {{userId: string, folder: string}} options
 */
export function useTranscriptFiles({ userId, folder }) {
    const files = shallowRef([])
    const isLoading = ref(false)
    const folderPath = folder.replace(/^\/+|\/+$/g, '')
    const root = `${generateRemoteUrl('dav')}/files/${encodeURIComponent(userId)}`
    const url = (path) => `${root}/${encodePath(path)}`

    async function propfind(path, depth) {
        const { data } = await axios({
            method: 'PROPFIND',
            url: url(path),
            headers: { Depth: String(depth), 'Content-Type': 'application/xml' },
            data: PROPERTIES,
        })
        const xml = new DOMParser().parseFromString(data, 'text/xml')
        return [...xml.getElementsByTagNameNS('DAV:', 'response')].map((node) => {
            const text = (ns, name) => node.getElementsByTagNameNS(ns, name)[0]?.textContent ?? ''
            const name = decodeURIComponent(text('DAV:', 'href').replace(/\/+$/, '').split('/').pop())
            return {
                name,
                // Older transcripts carry a time stamp in their name
                title: name.replace(/\.md$/i, '').replace(/-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d$/, ''),
                path: folderPath ? `${folderPath}/${name}` : name,
                fileId: Number(text('http://owncloud.org/ns', 'fileid')),
                modified: new Date(text('DAV:', 'getlastmodified')),
                isFolder: node.getElementsByTagNameNS('DAV:', 'collection').length > 0,
            }
        })
    }

    async function load() {
        isLoading.value = true
        try {
            const entries = await propfind(folderPath, 1)
            const names = new Set(entries.map(({ name }) => name))
            files.value = entries
                .filter(entry => !entry.isFolder && /\.md$/i.test(entry.name))
                .map(entry => ({ ...entry, hasSound: names.has(entry.name.replace(/\.md$/i, '.webm')) }))
                .sort((a, b) => b.modified - a.modified)
        } catch (err) {
            // 404: nothing has been recorded yet
            if (err.response?.status !== 404) {
                error('Failed to list transcripts', err)
                throw err
            }
            files.value = []
        } finally {
            isLoading.value = false
        }
    }

    async function ensureFolder() {
        let path = ''
        for (const part of folderPath.split('/').filter(Boolean)) {
            path += `/${part}`
            try {
                await axios({ method: 'MKCOL', url: url(path) })
            } catch (err) {
                if (err.response?.status !== 405) throw err // 405: exists already
            }
        }
    }

    /**
     * Run a request for '<title>.md', then '<title> (2).md', … until a name is
     * free. The server refuses existing names with 412.
     *
     * @param {string|string[]} titles with several of them, the others come before the numbers
     * @param {string} parent where the file belongs
     */
    async function withFreeName(titles, request, extension = 'md', parent = folderPath) {
        const bases = [...new Set([titles].flat().map(title => toFileName(title) || 'Transcript'))]
        const numbered = Array.from({ length: 49 }, (_, i) => `${bases.at(-1)} (${i + 2})`)
        for (const base of [...bases, ...numbered]) {
            const name = `${base}.${extension}`
            const path = parent ? `${parent}/${name}` : name
            try {
                await request(path)
                return { name, title: name.slice(0, -extension.length - 1), path }
            } catch (err) {
                // 412: name is taken; 423: also taken, and that file is open
                const isTaken = err.response?.status === 412 && !isLock(err)
                if (!isTaken && !isLocked(err, path)) throw err
            }
        }
        throw new Error('No free file name found')
    }

    /** What the server tells about a refusal, by the name of the element */
    function readRefusal(err, name) {
        if (typeof err.response?.data !== 'string') return []
        const answer = new DOMParser().parseFromString(err.response.data, 'text/xml')
        return [...answer.getElementsByTagNameNS('*', name)].map(({ textContent }) => textContent)
    }

    /**
     * Whether a file is locked. While Text gives its lock back, Nextcloud answers 412 as well, and names the condition that has
     * failed: "If" is the lock, "Overwrite" and "If-None-Match" a name that is taken, "If-Match" another content. While Text
     * stores the file, a MOVE gets 500, and only the name of the exception tells it from any other fault.
     */
    const isLock = (err) => err.response?.status === 423 || (err.response?.status === 500 && readRefusal(err, 'exception').some(name => name.endsWith('LockedException'))) || (err.response?.status === 412 && readRefusal(err, 'header').includes('If'))

    /** … because of this file, not another one */
    function isLocked(err, path) {
        const place = `files/${userId}/${path}`
        return isLock(err) && (readRefusal(err, 'href').includes(place) || readRefusal(err, 'message').some(text => text.endsWith(` ${place}`)))
    }

    /**
     * An editor that was just closed releases its lock with a short delay. Text
     * keeps the lock for good if a crashed or reloaded tab of the same user is
     * still registered. With a fileId, we then release it ourselves. Waiting is
     * pointless if not this file is locked but the target of the move.
     */
    async function whenUnlocked(request, { fileId = null, target = null, attempts = 8 } = {}) {
        for (let n = 1; ; n++) {
            try {
                return await request()
            } catch (err) {
                if (!isLock(err) || n === attempts || isLocked(err, target)) throw err
                if (fileId && n === RELEASE_AFTER) {
                    await axios.post(generateUrl('/apps/scribe/api/transcripts/{fileId}/release', { fileId })).catch(() => {})
                }
                await new Promise(resolve => setTimeout(resolve, 400))
            }
        }
    }

    /** Files whose answer got lost, and what should stand in them. Whoever tries it again gets that one, for example the same import. */
    const lost = new Map()
    const describe = (path) => { const name = path.split('/').pop(); return { name, title: name.replace(/\.md$/i, ''), path } }
    /** For a look that decides whether another name is needed: without an answer nobody knows, and the next try has to look again */
    const unlessAway = (otherwise) => (err) => {
        if (isWithoutServer(err)) throw err
        return otherwise
    }
    /** It is there, says this very text, and was not in the list before. Rejects if nobody answers. */
    async function isOurs(path, content) {
        try {
            const [entry] = await propfind(path, 0)
            return !files.value.some(({ fileId }) => fileId === entry.fileId) && (await look(entry))?.content === content
        } catch (err) {
            return unlessAway(false)(err)
        }
    }

    /**
     * @param {boolean} options.isUnique nobody else writes this very text. Two imports with the same name begin with the same one.
     *   An empty file with this name is used as well: a recording begins with one, and the answer about it may have been lost.
     */
    async function create(title, content = '', { isUnique = false } = {}) {
        await ensureFolder()
        const key = JSON.stringify([title, content])
        const before = lost.get(key)
        const isBack = before !== undefined && await isOurs(before, content)
        lost.delete(key)
        const file = isBack ? describe(before) : await withFreeName(title, async (path) => {
            try {
                await axios.put(url(path), content, { headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'If-None-Match': '*' } })
            } catch (err) {
                // An answer may get lost or come too late. With this very text it is the file of the try before.
                if (!isUnique && content !== '' && isUnclear(err) && !isLock(err)) {
                    if (await isOurs(path, content).catch(() => false)) return
                    lost.set(key, path)
                    throw err
                }
                const now = isUnique ? await propfind(path, 0).then(([entry]) => look(entry)).catch(unlessAway(null)) : null
                if (now?.content === content) return
                // The first request of the recording was carried out as well, and only its answer was lost: an empty file with this day and minute
                if (now?.content !== '') throw err
                // Whoever has written something there in the meantime keeps it, and the file has got its name from somebody else then
                await axios.put(url(path), content, { headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'If-Match': `"${now.etag}"` } }).catch((late) => {
                    // Without an answer it may stand there by now. Another name would make two of it; the next try finds it.
                    throw (isUnclear(late) || isWithoutServer(late)) && !isLock(late) ? late : err
                })
            }
        })
        const [entry] = await propfind(file.path, 0)
        return { ...file, fileId: entry.fileId }
    }

    /**
     * The file as it is stored right now, wherever it was moved to. Not over DAV: a browser may answer that itself, with
     * what stood there before.
     *
     * @returns {Promise<{path: string, etag: string, mtime: number, content: string|null}|null>} null if it is gone, or if this user may not
     *   change it. Without content if nobody can look, for example because the share does not allow a download
     */
    async function look({ fileId }) {
        try {
            return (await axios.get(generateUrl('/apps/scribe/api/transcripts/{fileId}', { fileId }))).data
        } catch (err) {
            if (err.response?.status === 404) return null
            throw err
        }
    }

    /**
     * Text could not write a transcript. Put it into its file, but only if nothing stands there, otherwise into a second one.
     * It may be called again after any problem: whatever has arrived already is found again.
     *
     * @param {{fileId: number|undefined, title: string|string[]}} file without an ID if there is none yet, see withFreeName() for several titles
     * @param {(content: string) => boolean} mayReplace what else than nothing may stand there, see bringText()
     * @param {() => boolean} isThere asked after that: the file says the same, in other words of Markdown
     * @param {() => void} guard asked right before anything is written into this file, and throws if it must not be
     * @returns {Promise<object>} the file with this content
     */
    async function keep(file, content, mayReplace = () => false, isThere = () => false, guard = () => {}) {
        for (let isLast = false; ; isLast = true) {
            const now = file.fileId ? await look(file) : null
            if (now?.content === content) return { ...file, path: now.path }
            const isFree = Boolean(now) && now.content !== null && (!now.content.trim() || mayReplace(now.content))
            if (now && isThere()) return { ...file, path: now.path }
            if (!isFree) return create(file.title, content, { isUnique: true })
            guard()
            try {
                // The server refuses it if somebody has written something since
                await whenUnlocked(() => {
                    // It waits for some seconds, and somebody may open it in between
                    guard()
                    return axios.put(url(now.path), content, {
                        headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'If-Match': `"${now.etag}"` },
                    })
                }, { fileId: file.fileId })
                return { ...file, path: now.path }
            } catch (err) {
                warn('Could not write into the empty transcript', err)
                // It may be this page that has it open by now
                guard()
                // Somebody else keeps it open, or it must not be changed any more
                if (isLast && (err.response?.status === 403 || isLock(err))) return create(file.title, content, { isUnique: true })
                if (isLast) throw err
            }
        }
    }

    /** Delete a file nobody needed, unless somebody has written something into it */
    async function discard(file) {
        const now = await look(file)
        if (now?.content === '') await whenUnlocked(() => axios({ method: 'DELETE', url: url(now.path), headers: { 'If-Match': `"${now.etag}"` } }), { fileId: file.fileId })
    }

    /**
     * @param {() => void} onProgress whenever a part has been sent
     * @param {{extension?: string, type?: string, signal?: AbortSignal, isUnique?: boolean}} options the first three only for a file
     *   somebody has brought along. isUnique: it may be the second try, and the answer of the first one was lost. Then a file with
     *   this name and size is ours.
     */
    async function createAudio(title, blob, onProgress, { extension = 'webm', type = 'audio/webm', signal, isUnique = false } = {}) {
        await ensureFolder()
        const file = await withFreeName(title, async (path) => {
            try {
                await axios.put(url(path), blob, {
                    headers: { 'Content-Type': type, 'If-None-Match': '*' },
                    onUploadProgress: onProgress,
                    signal,
                })
            } catch (err) {
                const isOwn = isUnique && err.response?.status === 412 && await axios.head(url(path)).then(({ headers }) => Number(headers['content-length']) === blob.size, unlessAway(false))
                if (!isOwn) throw err
            }
        }, extension)
        const [entry] = await propfind(file.path, 0)
        return { ...file, fileId: entry.fileId }
    }

    /** @returns {Promise<Uint8Array>} what is in a file of this user, wherever it lies. Not what the browser remembers of it. */
    async function download(path) {
        const { data } = await axios.get(url(path), { responseType: 'arraybuffer', headers: { 'Cache-Control': 'no-cache' } })
        return new Uint8Array(data)
    }

    /** Its sound gets the same name, without anybody waiting for that */
    async function rename({ path, fileId }, title) {
        const name = path.split('/').pop()
        if (`${toFileName(title)}.md` === name) {
            return { path, title }
        }
        // Before the file has another name: with transcripts from before Scribe 1.5, only that leads to the sound
        const sounds = await limited(findSounds({ fileId }), SOUNDS_MS).catch((err) => {
            warn('Could not look for the sound of a transcript', err)
            return []
        })
        const renamed = await withFreeName(title, async (target) => {
            try {
                await whenUnlocked(() => axios({
                    method: 'MOVE',
                    url: url(path),
                    headers: { Destination: url(target), Overwrite: 'F' },
                }), { fileId, target })
            } catch (err) {
                // It may have the new name although the server had a fault behind that
                const isUnclear = !err.response || err.response.status === 404 || err.response.status >= 500
                if (!isUnclear || !await look({ fileId }).then(now => now?.path === target, () => false)) throw err
            }
        }, 'md', folderOf(path))
        following = renameSounds(sounds, name.replace(/\.md$/i, ''), renamed.title)
        return renamed
    }

    const soundsUrl = (fileId) => generateUrl('/apps/scribe/api/transcripts/{fileId}/sounds', { fileId })
    /** The sounds are still getting the last title */
    let following = Promise.resolve()

    /**
     * The server remembers that this sound belongs to this transcript, whatever both are called later
     *
     * @param {'recorded'|'import'|'guess'} kind only what Scribe itself has recorded is ever renamed or deleted
     */
    const linkSound = (fileId, soundId, kind = 'recorded') => axios.post(soundsUrl(fileId), { soundId, kind })

    /**
     * The sound recordings of a transcript this user can read, in the order in which they were made
     *
     * @returns {Promise<{sounds: {fileId: number, path: string, isImport: boolean, mayRename: boolean, mayDelete: boolean}[], hasNone: boolean}>}
     *   hasNone: there is certainly none, and nothing this user is just not told about
     */
    async function lookForSounds({ fileId }) {
        await following
        const { data: { sounds = [], guesses = [], hasNone = false } } = await axios.get(soundsUrl(fileId))
        if (sounds.length || !guesses.length) return { sounds, hasNone }
        const now = await look({ fileId })
        const found = now?.content ? findSoundOf(now.content, guesses) : null
        if (!found) return { sounds: [], hasNone: false }
        await linkSound(fileId, found.fileId, 'guess')
        return { sounds: [found], hasNone: false }
    }
    const findSounds = async (file) => (await lookForSounds(file)).sounds

    /** Nextcloud locks a file as long as somebody listens to it. Whoever plays it lets go here, see usePlayback(). */
    let letGo = () => {}
    const beforeSoundMoves = (work) => { letGo = work }

    /** Only those that were called like the transcript: another name was somebody's own choice. Never fails. */
    async function renameSounds(sounds, before, title) {
        for (const { fileId, path, mayRename } of sounds) {
            const [, own, extension] = path.split('/').pop().match(/^(.*)\.([^.]+)$/) ?? []
            if (!mayRename || own === undefined || withoutNumber(own) !== withoutNumber(before)) continue
            letGo(fileId)
            await limited(withFreeName(title, target => whenUnlocked(() => axios({
                method: 'MOVE',
                url: url(path),
                headers: { Destination: url(target), Overwrite: 'F' },
            }), { target }), extension, folderOf(path))).catch(err => warn('The sound keeps its old name', err))
        }
    }

    /** Moves these sounds of a transcript to the user's trash bin, wherever they are by now */
    async function removeSounds(sounds) {
        for (const { path } of sounds) await whenUnlocked(() => axios({ method: 'DELETE', url: url(path) }))
    }

    /** Moves the file to the user's trash bin. */
    async function remove({ path, fileId }) {
        await whenUnlocked(() => axios({ method: 'DELETE', url: url(path) }), { fileId })
        // The list may still have its name of before
        files.value = files.value.filter(file => file.path !== path && file.fileId !== fileId)
    }

    /** Share a transcript in a conversation; the message appears with it in the chat. */
    const share = ({ path }, options) => shareWithConversation(path, options)

    /** Whether a transcript is shared in this conversation */
    const isShared = ({ path }, token) => isInConversation(path, token)

    /** With anybody. Not known counts as no: it is only for a hint. */
    async function hasShares({ path }) {
        try {
            const { data } = await axios.get(generateOcsUrl('/apps/files_sharing/api/v1/shares'), { params: { path: `/${path}` }, timeout: 10_000 })
            return data.ocs.data.length > 0
        } catch {
            return false
        }
    }

    return { files, isLoading, load, hasShares, create, look, keep, discard, createAudio, download, share, isShared, rename, remove, linkSound, findSounds, lookForSounds, removeSounds, beforeSoundMoves, whenUnlocked, url }
}
