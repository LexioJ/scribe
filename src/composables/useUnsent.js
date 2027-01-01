import { onScopeDispose, ref } from 'vue'
import { expire, forgetOtherKeys, listUnsent, LOCKED, takeExpired, takeUp } from '../utils/journal.js'
import { limited } from '../utils/limited.js'
import { warn } from '../utils/logger.js'
import { readMarkdown } from '../utils/transcriptText.js'
import { bringRecording, bringSound } from '../utils/unsentSound.js'
import { bringText, completeText, fingerprint, InUse, isSameText, STATE_VERSION } from '../utils/unsentText.js'
import { isWithoutServer } from '../utils/unclear.js'
import { LOOK_RARELY_MS, useLookAgain } from './useLookAgain.js'

/** Nobody can open it at the moment. Without a connection this happens after signing out. */
const LATER = 'later'
/** With a slow connection, the sound of a long meeting takes its time */
const SOUND_MS = 15 * 60_000

/**
 * Recordings that were interrupted, and still wait in this browser. Whenever Scribe opens, it brings them to their files.
 *
 * @param {object} options
 * @param {ReturnType<import('./useTranscriptFiles.js').useTranscriptFiles>} options.files
 * @param {() => Promise<{transcriptionMode?: string}|null>} options.readChoice where speech may go, as it is chosen now; null if the server does not say
 * @param {(file: {fileId: number, title: string, besides?: string, isShared?: boolean}) => void} options.onStored besides: the transcript somebody has changed, so that this is a second one. isShared: that one
 * @param {(beganAt: number) => void} options.onExpired it was here for too long, and is deleted
 * @param {(fileId: number) => boolean} options.isOpen it stands on this page, and Text keeps its file. It comes as soon as that is closed.
 */
export function useUnsent({ files, readChoice = async () => ({}), onStored, onExpired = () => {}, isOpen = () => false }) {
    /** Those that could not be sent yet: { id, beganAt, isLocked: the server cannot open it, e.g. because its secret has changed } */
    const waiting = ref([])
    let work = null

    /**
     * The sound for the more accurate text only leaves this browser once the server has said what is chosen now. With “Only on this device”
     * it stays, as on the server (ReworkService): unless somebody had agreed to it, and without it there would be no text at all.
     */
    async function maySend({ sound, isSoundAgreed }) {
        const now = await readChoice()
        if (!now) throw Object.assign(new Error('The server does not say what is chosen'), { code: 'ERR_NETWORK' })
        const hasText = (sound.live ?? []).some(({ text }) => /[\p{L}\p{N}]/u.test(text))
        return now.transcriptionMode !== 'offline' || (isSoundAgreed !== false && !hasText)
    }

    /** Step by step, and each one is remembered: the connection may break off again, or somebody closes the page */
    async function bring({ id }) {
        const found = await takeUp(id)
        // Another tab still records it, or sends it
        if (found === undefined) return null
        if (!found) return LATER
        if (found === LOCKED) return LOCKED
        const { journal } = found
        try {
            let { state } = found
            // Without its text nobody knows what the sound belongs to
            if (!state && found.sounds.length) return LOCKED
            // From a newer Scribe: this page was opened before its update
            if (state?.version > STATE_VERSION) return LATER
            const remember = (change) => {
                state = { ...state, ...change }
                journal.save(state)
            }
            if (state && !state.isTextStored && state.fileId && isOpen(state.fileId)) return LATER
            let file = null
            if (state?.hasText && !state.isTextStored) {
                const before = state
                file = await limited(bringText(state, files, remember, isOpen))
                // Not a word was recognized. Whoever wanted the recording gets it all the same, as at a normal end.
                if (!file) state = state.keepsSound ? { ...state, hasText: false, fileId: null, sound: null } : null
                else remember({ isTextStored: true, fileId: file.fileId, title: file.title })
                // Only for the message, so it comes after that: whatever happens meanwhile, the text is not written once more
                const first = file && before.fileId && file.fileId !== before.fileId && await files.look(before).catch(() => null)
                if (first) Object.assign(file, { besides: [before.title].flat()[0], isShared: await files.hasShares(first) })
            }
            if (state?.keepsSound) {
                const sound = await limited(bringRecording(state.title, found, files), SOUND_MS)
                remember({ keepsSound: false })
                if (sound && state.fileId) await files.linkSound(state.fileId, sound.fileId).catch(err => warn('Could not remember which sound belongs to a transcript', err))
                file ??= sound && { fileId: state.fileId, title: sound.title }
            }
            if (state?.sound && state.fileId) {
                const now = await files.look(state)
                // What somebody has written since then must not be replaced
                const isEdited = state.sound.isEdited || !now?.content || !(isSameText(now.content, completeText(state)) || fingerprint(now.content) === state.storedAs)
                if (now && await maySend(state)) await limited(bringSound({ ...state.sound, fileId: state.fileId, isEdited }, { ...found, key: id, isAgreed: state.isSoundAgreed !== false }, state.begun, begun => remember({ begun })), SOUND_MS)
                file ??= { fileId: state.fileId, title: state.title }
            }
            await journal.forget()
            return file
        } catch (err) {
            if (err instanceof InUse) return LATER
            throw err
        } finally {
            // Nothing to give back if it is gone
            await journal.settle()
            await journal.close()
        }
    }
    async function sendAll() {
        const left = []
        await forgetOtherKeys()
        for (const { id, beganAt, isOld } of await listUnsent()) {
            let isLocked = false
            // Whether the server had its chance. Nothing is deleted without a connection, nor if only a proxy answers or an update is running.
            let wasAsked = true
            try {
                const file = await bring({ id })
                isLocked = file === LOCKED
                if (file && file !== LATER && !isLocked) onStored(file)
                if (file !== LATER && !isLocked) continue
                wasAsked = isLocked
            } catch (err) {
                warn('A recording from this browser could not be stored yet', err)
                // OperationError: what lies here is damaged, and no server can help
                wasAsked = err?.name === 'OperationError' || (Boolean(err?.response) && !isWithoutServer(err))
            }
            if (isOld && wasAsked) await expire(id)
            else left.push({ id, beganAt, isLocked })
        }
        for (const beganAt of await takeExpired()) onExpired(beganAt)
        waiting.value = left
    }
    /** One at a time, whoever asks */
    function send() {
        work ??= sendAll().catch(err => warn('Could not look for recordings in this browser', err)).finally(() => { work = null })
        return work
    }

    /** One of them to read, as it lies here. @returns {Promise<{title: string, text: string}|null>} null if nobody can open it now */
    async function read(id) {
        const found = await takeUp(id).catch(() => null)
        if (!found || found === LOCKED) return null
        await found.journal.close()
        const { state } = found
        return state && { title: [state.title].flat()[0], text: readMarkdown(completeText(state)) }
    }

    // Another one that comes to wait begins from the start, and not with the hour of an old one
    useLookAgain(() => waiting.value.map(({ id }) => id).join(), send, { seldomMs: LOOK_RARELY_MS })
    const sendNow = () => { if (waiting.value.length) send() }
    window.addEventListener('online', sendNow)
    onScopeDispose(() => window.removeEventListener('online', sendNow))
    return { waiting, read, send, whenSent: () => work ?? Promise.resolve() }
}
