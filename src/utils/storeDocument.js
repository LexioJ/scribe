import { ANSWER_MS, limited } from './limited.js'
import { warn } from './logger.js'
import { isOlderState } from './olderState.js'
import { askForNews, isShared } from './othersWriting.js'
import { isStored } from './transcriptText.js'

/** Text may be connecting again when the recording ends */
const SAVE_AGAIN_MS = [0, 1000, 2000]
/** With others, and if nobody waits for it: Text stores once in ten seconds then */
const CALM_MS = [0, 11_000, 3000]
/** Two pages must not do the same at the same moment */
const chance = (ms) => Math.random() * ms
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Let Text store the document, and look into the file whether everything is there: that alone counts, because without a
 * connection, or if somebody else has changed the file, Text says nothing. For recordings and for calls.
 *
 * @param {object} options
 * @param {ReturnType<import('../composables/useTextEditor.js').useTextEditor>} options.editor
 * @param {ReturnType<import('../composables/useTranscriptFiles.js').useTranscriptFiles>} options.files
 * @param {() => {fileId: number}} options.getFile
 * @param {() => boolean} options.isShown false: it was closed meanwhile, and nobody asks any more
 * @param {() => string|undefined} options.getBefore the text when it was stored last
 * @param {boolean} options.isForeign the file of somebody else, who may have taken it back. Then nobody can look.
 * @param {number[]} options.pauses before each try
 * @param {boolean} options.isCalm nobody waits for it, so it can go by the rules of Text if others have the document open as well
 * @returns {Promise<{isThere: boolean, isCollision?: boolean, found?: {path: string, content: string|null}, now?: {doc: object|null, text: string}}>}
 *   found and now only if something was looked at, and everything is there. isCollision: somebody else has changed the file, and Text
 *   stores nothing until somebody has decided which one counts
 */
export async function storeDocument({ editor, files, getFile, isShown = () => true, getBefore = () => undefined, isForeign = false, isCalm = false, pauses = SAVE_AGAIN_MS }) {
    const until = Date.now() + ANSWER_MS
    const isGentle = isCalm && editor.inDocument(isShared) === true
    if (isGentle) pauses = CALM_MS.map((ms, i) => ms + chance(i ? 2000 : 1000))
    let isCollision = false
    const read = () => ({ doc: editor.inDocument(({ state }) => state.doc) ?? null, text: editor.getWords() })
    const isIn = (found, now) => Boolean(found) && (found.content === null || isStored(found.content, now.text, getBefore()))
    for (const [i, pause] of pauses.entries()) {
        if (Date.now() >= until) break
        if (pause) await sleep(pause)
        if (!isShown()) return { isThere: true }
        try {
            const now = read()
            // The page of somebody else may have stored it meanwhile
            if (isGentle && i) {
                const found = await limited(files.look(getFile()))
                if (isShown() && isIn(found, now)) return { isThere: true, found, now }
            }
            const collided = editor.collisions?.value
            let hasRefused = false
            const isLastTry = i === pauses.length - 1
            const found = await limited(editor.save({ isLastTry, isGentle: isGentle && !isLastTry }).catch((err) => {
                warn('Text could not store the transcript', err)
                hasRefused = true
            }).then(() => files.look(getFile())))
            if (!isShown()) return { isThere: true }
            // If nobody can look, say nothing about it
            if (isIn(found, now)) return { isThere: true, found, now }
            if (found && editor.collisions?.value !== collided) {
                const mended = await mend(found)
                if (!isShown()) return { isThere: true }
                if (mended) return { isThere: true, ...mended }
            }
            if (!found && isForeign && !hasRefused) return { isThere: true }
        } catch (err) {
            warn('Could not look whether the transcript is stored', err)
        }
    }
    return { isThere: false, isCollision }

    /** Text refuses it. If the file only has an older state of this document, this page puts it right, see isOlderState(). */
    async function mend(first) {
        const isOlder = found => Boolean(found) && isOlderState(found, { text: editor.getWords(), before: getBefore(), savedAt: editor.savedAt?.() })
        const lookAfter = async (work) => {
            const now = read()
            await limited(work())
            const found = await limited(files.look(getFile()))
            return { found, now, isDone: isIn(found, now) }
        }
        isCollision = !isOlder(first)
        if (isCollision) return null
        // Others have the same trouble, and one of them is enough
        await sleep(300 + chance(2000))
        if (!isShown()) return null
        let last = await lookAfter(async () => { if (editor.inDocument(isShared)) await editor.inDocument(askForNews) })
        if (!last.isDone && isShown()) last = await lookAfter(() => editor.save().catch(() => {}))
        if (!last.isDone && isShown()) {
            isCollision = !isOlder(last.found)
            if (isCollision) return null
            warn('The file had only an older state of the transcript, and is replaced')
            last = await lookAfter(() => editor.forceSave())
        }
        return last.isDone ? { found: last.found, now: last.now } : null
    }
}
