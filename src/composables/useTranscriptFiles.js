import { ref, shallowRef } from 'vue'
import axios from '@nextcloud/axios'
import { generateOcsUrl, generateRemoteUrl, generateUrl } from '@nextcloud/router'
import { cutToBytes } from '../utils/cutToBytes.js'
import { error, warn } from '../utils/logger.js'
import { SHARE_WITH_CONVERSATION, shareWithConversation } from '../utils/shareWithConversation.js'

const PROPERTIES = `<?xml version="1.0"?>
<d:propfind xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns">
    <d:prop><oc:fileid /><d:getlastmodified /><d:resourcetype /></d:prop>
</d:propfind>`

/** Nextcloud allows 250 bytes, together with a number and the extension */
const MAX_NAME_BYTES = 230

/** Remove what file systems and Nextcloud do not allow in a name. */
export function toFileName(title) {
    return cutToBytes(title.replace(/[/\\?%*:|"<>\u0000-\u001f]/g, '-').replace(/^[.\s]+|[.\s]+$/g, '').slice(0, 180), MAX_NAME_BYTES)
}

function encodePath(path) {
    return path.split('/').filter(Boolean).map(encodeURIComponent).join('/')
}

// Failed attempts before a leftover lock is released
const RELEASE_AFTER = 3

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

    /** @param {boolean} options.isUnique nobody else writes this very text. Two imports with the same name begin with the same one. */
    async function create(title, content = '', { isUnique = false } = {}) {
        await ensureFolder()
        const file = await withFreeName(title, async (path) => {
            try {
                await axios.put(url(path), content, { headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'If-None-Match': '*' } })
            } catch (err) {
                // An answer may get lost or come too late. With this very text it is the file of the try before.
                const isOwn = isUnique && await propfind(path, 0).then(([entry]) => look(entry)).then(now => now?.content === content, () => false)
                if (!isOwn) throw err
            }
        })
        const [entry] = await propfind(file.path, 0)
        return { ...file, fileId: entry.fileId }
    }

    /**
     * The file as it is stored right now, wherever it was moved to. Not over DAV: a browser may answer that itself, with
     * what stood there before.
     *
     * @returns {Promise<{path: string, etag: string, content: string|null}|null>} null if it is gone, or if this user may not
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
     * @returns {Promise<object>} the file with this content
     */
    async function keep(file, content) {
        for (let isLast = false; ; isLast = true) {
            const now = file.fileId ? await look(file) : null
            if (now?.content === content) return { ...file, path: now.path }
            if (!now || now.content === null || now.content.trim()) return create(file.title, content, { isUnique: true })
            try {
                // The server refuses it if somebody has written something since
                await whenUnlocked(() => axios.put(url(now.path), content, {
                    headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'If-Match': `"${now.etag}"` },
                }), { fileId: file.fileId })
                return { ...file, path: now.path }
            } catch (err) {
                warn('Could not write into the empty transcript', err)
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

    /** @param {() => void} onProgress whenever a part has been sent */
    async function createAudio(title, blob, onProgress) {
        await ensureFolder()
        const file = await withFreeName(title, path => axios.put(url(path), blob, {
            headers: { 'Content-Type': 'audio/webm', 'If-None-Match': '*' },
            onUploadProgress: onProgress,
        }), 'webm')
        const [entry] = await propfind(file.path, 0)
        return { ...file, fileId: entry.fileId }
    }

    async function rename({ path, fileId }, title) {
        if (`${toFileName(title)}.md` === path.split('/').pop()) {
            return { path, title }
        }
        return withFreeName(title, async (target) => {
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
        }, 'md', path.split('/').slice(0, -1).join('/'))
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
    async function isShared({ path }, token) {
        const { data } = await axios.get(generateOcsUrl('/apps/files_sharing/api/v1/shares'), { params: { path: `/${path}` } })
        return data.ocs.data.some(share => share.share_type === SHARE_WITH_CONVERSATION && share.share_with === token)
    }

    return { files, isLoading, load, create, look, keep, discard, createAudio, share, isShared, rename, remove, whenUnlocked, url }
}
