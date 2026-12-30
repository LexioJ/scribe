import { ANSWER_MS, limited } from './limited.js'
import { warn } from './logger.js'
import { isStored } from './transcriptText.js'

/** Text may be connecting again when the recording ends */
const SAVE_AGAIN_MS = [0, 1000, 2000]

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
 * @returns {Promise<{isThere: boolean, found?: {path: string, content: string|null}, now?: {doc: object|null, text: string}}>}
 *   found and now only if something was looked at, and everything is there
 */
export async function storeDocument({ editor, files, getFile, isShown = () => true, getBefore = () => undefined, isForeign = false, pauses = SAVE_AGAIN_MS }) {
    const until = Date.now() + ANSWER_MS
    for (const [i, pause] of pauses.entries()) {
        if (Date.now() >= until) break
        if (pause) await new Promise(resolve => setTimeout(resolve, pause))
        if (!isShown()) return { isThere: true }
        try {
            const now = { doc: editor.inDocument(({ state }) => state.doc) ?? null, text: editor.getWords() }
            let hasRefused = false
            const found = await limited(editor.save({ isLastTry: i === pauses.length - 1 }).catch((err) => {
                warn('Text could not store the transcript', err)
                hasRefused = true
            }).then(() => files.look(getFile())))
            if (!isShown()) return { isThere: true }
            // If nobody can look, say nothing about it
            if (found && (found.content === null || isStored(found.content, now.text, getBefore()))) return { isThere: true, found, now }
            if (!found && isForeign && !hasRefused) return { isThere: true }
        } catch (err) {
            warn('Could not look whether the transcript is stored', err)
        }
    }
    return { isThere: false }
}
