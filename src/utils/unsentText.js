import { letTextStore } from './letTextStore.js'
import { warn } from './logger.js'
import { isHeadingOf } from './noteKinds.js'
import { writeMarkdown } from './transcriptText.js'

/**
 * Of what the browser keeps, see readForCopy() in useSession.js. A page of an older Scribe leaves alone what a newer one has
 * written: raise it whenever an older one would read it wrong.
 */
export const STATE_VERSION = 1

/** "**Anna** *(00:00:00 - 00:00:12)*": the end changes as long as somebody goes on speaking */
const SECTION = /\(\d\d:\d\d:\d\d - \d\d:\d\d:\d\d\)/
const TIMES = /\d{1,2}[:.]\d\d(?:[:.]\d\d)?(?:\s*[AP]M)?/g

const listLines = (content) => content.split('\n').map(line => line.trim()).filter(Boolean)
/** Two programs write the same document, and only what somebody reads counts */
const plain = (line) => line.replace(/@\[((?:\\.|[^\]\\])*)\]\(mention:[^)]*\)/g, '@$1').replace(/\\(?=[^\w\s])/g, '').replace(/[*_~]/g, '').replace(/\s+/g, ' ').replace(/^[-+] /, '- ').trim()
const withoutTimes = (line) => plain(line).replace(TIMES, '').replace(/[\s–-]+$/, '')

/** Above the first section, or in a dictation above the text: title, day and overview */
function split(content, hasSections = false) {
    const lines = listLines(content)
    const first = lines.findIndex(line => SECTION.test(line))
    // Nobody had said anything when Text stored it: all of it is the overview
    if (first < 0 && hasSections) return { head: lines, body: [] }
    const at = first >= 0 ? first : lines.findIndex(line => /^([-*_])\1\1+$/.test(line)) + 1
    return { head: lines.slice(0, at), body: lines.slice(at) }
}

/**
 * The document as it is, without title and overview: the overview is written anew. A topic, or what somebody has typed, may stand
 * above the first section.
 */
export function bodyOf(content) {
    const blocks = content.split('\n\n')
    const title = blocks.findIndex(block => /^## /.test(block) && isHeadingOf('transcript', block.slice(3)))
    return blocks.slice((title >= 0 ? title : blocks.findIndex(block => block === '---')) + 1).join('\n\n')
}

const sameLine = (line) => SECTION.test(line) ? withoutTimes(line) : plain(line)
/** Whether all of these lines are there, in their order */
function hasAll(lines, wanted) {
    let at = 0
    for (const line of lines) if (at < wanted.length && sameLine(line) === sameLine(wanted[at])) at++
    return at === wanted.length
}

/** What a document says, as a short number: Text stores the same one in another Markdown. Only the end of the recording does not count. */
export function fingerprint(content) {
    let [a, b] = [0xdeadbeef, 0x41c6ce57]
    for (const line of listLines(content)) {
        const text = `${SECTION.test(line) || /Scribe - /.test(line) ? withoutTimes(line) : plain(line)}\n`
        for (let i = 0; i < text.length; i++) {
            const code = text.charCodeAt(i)
            a = Math.imul(a ^ code, 2654435761)
            b = Math.imul(b ^ code, 1597334677)
        }
    }
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909)
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909)
    return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36)
}

/**
 * What to do with a transcript that was interrupted: the file has nothing, only the beginning, all of it, or something else.
 *
 * Text stores while people speak, so its file may end anywhere. If ours only goes on where it ends, ours takes its place. If
 * a word is different, or one is missing in the middle, somebody has changed it since then, and it belongs to them.
 *
 * @param {string} content of the file
 * @param {string} own the newest text the browser has kept
 * @param {string[]} known fingerprints of what the document said before. If the file says one of them, nobody else has changed it,
 *   also if somebody has typed a paragraph in the middle and what is above it has grown since then.
 * @returns {'stored'|'begun'|'other'}
 */
export function compareWithFile(content, own, known = []) {
    if (!content.trim()) return 'begun'
    const [file, kept] = [split(content, SECTION.test(own)), split(own)]
    // Nothing of ours is missing, whatever somebody has added, or however they call it now
    if (hasAll(file.body, kept.body) && hasAll(file.head.filter(isEntry), kept.head.filter(isEntry))) return 'stored'
    if (known.length && known.includes(fingerprint(content))) return 'begun'
    // The end of the recording may stand in one of them. Decisions may have been added at any place.
    let at = 0
    for (const line of file.head) {
        // Only the end of the recording may differ. "10:00" in a decision is what somebody has written.
        const read = /Scribe - /.test(line) ? withoutTimes : plain
        const found = kept.head.findIndex((other, i) => i >= at && read(other) === read(line))
        if (found < 0) return 'other'
        at = found + 1
    }
    const isLast = (i) => i === file.body.length - 1
    const isSame = (line, i) => {
        const other = kept.body[i]
        if (other === undefined) return false
        if (SECTION.test(line)) return withoutTimes(line) === withoutTimes(other)
        return isLast(i) ? plain(other).startsWith(plain(line)) : plain(other) === plain(line)
    }
    return file.body.every(isSame) ? 'begun' : 'other'
}

/** Whether a file says exactly what the browser has kept, apart from the time of its end */
export function isSameText(content, own) {
    const [file, kept] = [split(content), split(own)]
    const isSame = (a, b) => hasAll(a, b) && a.length === b.length
    return isSame(file.body, kept.body) && isSame(file.head.slice(2), kept.head.slice(2))
}

/** With what was not in the document yet when the page went away */
export function completeText({ markdown, rest = [], hasNames }) {
    if (!rest.length) return markdown
    const [, , , ...sections] = writeMarkdown({ title: '-', moment: '-', sections: rest.map(section => hasNames ? section : { ...section, name: null }) }).split('\n\n')
    return [markdown, ...sections].join('\n\n')
}

/**
 * Bring an interrupted transcript to its file.
 *
 * @param {{fileId: number|null, title: string|string[], markdown: string, rest: Array, hasNames: boolean, isEmpty: boolean}} state see useKeptRecording()
 * @param {ReturnType<import('../composables/useTranscriptFiles.js').useTranscriptFiles>} files
 * @param {(change: object) => void} remember
 * @param {(fileId: number) => boolean} isOpen see completeFile()
 * @returns {Promise<object|null>} the file, null if nothing was said and nothing is needed
 */
export async function bringText(state, files, remember, isOpen) {
    const file = { ...(state.fileId && { fileId: state.fileId }), title: state.title }
    if (state.isEmpty && !state.rest?.length) {
        if (state.fileId) await files.discard(file)
        return null
    }
    return completeFile(file, completeText(state), files, state, remember, isOpen)
}

/** Somebody has opened the document on this page meanwhile. Text has it then, and nothing is written behind its back. */
export class InUse extends Error {}

const isEntry = (line) => /^[-*+] /.test(line)
/** What was said, without names, times and paragraphs: a sentence may stand in another paragraph than in ours */
const saidIn = ({ body }) => body.filter(line => !SECTION.test(line)).map(plain).join(' ')
const listSentences = said => said.split(/(?<=[.!?…])\s+/).filter(Boolean)
const countAll = (sentences) => sentences.reduce((all, sentence) => all.set(sentence, (all.get(sentence) ?? 0) + 1), new Map())
/** People say "Yes." twice, but hardly ever a whole sentence word for word in the last second */
const REPEATED_WORDS = 3
/** … the same in letters, where nobody writes full stops or spaces */
const REPEATED_LETTERS = 20

/**
 * What a file says once Text has stored its copy. compareWithFile() alone is not enough then:
 *
 * - Text writes its copy down at once, ours is up to a second old. So the file may go on where ours ends.
 * - Text may put its copy and the file together, and then something stands there twice.
 *
 * @returns {'stored'|'begun'|'other'} as there. 'begun': ours takes its place.
 */
function compareAfterText(content, own, known) {
    const [file, kept] = [split(content, SECTION.test(own)), split(own)]
    const [there, ours] = [saidIn(file), saidIn(kept)]
    const wanted = countAll(listSentences(ours))
    // Two sections of one person never begin in the same second
    const listBegins = ({ body }) => body.filter(line => SECTION.test(line)).map(line => plain(line).replace(/ - \d\d:\d\d:\d\d\)/, ''))
    const begins = countAll(listBegins(kept))
    const isTwice = [...countAll(listBegins(file))].some(([line, n]) => n > (begins.get(line) ?? 1)) || [...countAll(listSentences(there))].some(([sentence, n]) => n > (wanted.get(sentence) ?? 0) && wanted.has(sentence) && sentence.split(' ').length >= REPEATED_WORDS)
    // Without full stops (Chrome) or spaces a whole paragraph is one sentence. Then more of ours stands there than we have.
    const paragraphs = file.body.filter(line => !SECTION.test(line)).map(plain)
    const lengthOfOurs = paragraphs.filter(line => ours.includes(line)).reduce((sum, { length }) => sum + length, 0)
    const more = there.startsWith(ours) ? there.slice(ours.length).trim() : ''
    const isTwiceInOne = more.length >= REPEATED_LETTERS && ours.includes(more)
    if (isTwice || isTwiceInOne || lengthOfOurs - ours.length >= REPEATED_LETTERS) {
        // Ours is the good one, but only if nobody else has written anything there
        const isOurs = (isTwiceInOne || paragraphs.every(line => ours.includes(line) || listSentences(line).every(sentence => wanted.has(sentence)))) && file.head.filter(isEntry).every(line => kept.head.some(other => plain(other) === plain(line)))
        return isOurs ? 'begun' : 'other'
    }
    const what = compareWithFile(content, own, known)
    if (what !== 'other') return what
    return ours && there.startsWith(ours) && hasAll(file.head.filter(isEntry), kept.head.filter(isEntry)) ? 'stored' : 'other'
}

/** So often Text gets its chance. After that the file is written all the same: rather a question of Text than a text that never comes. */
const TEXT_TRIES = 3

/**
 * Write all of a transcript without Text, where its file may have a part of it already.
 *
 * @param {boolean} options.wasInText Text has had the document open in this browser, so it comes first, see letTextStore()
 * @param {number} options.textTries how often it could not
 * @param {(change: {textTries?: number, storedAs?: string}) => void} remember storedAs: what the file says, if Text had more than we
 * @param {(fileId: number) => boolean} isOpen on this page. Rejects with InUse then: Text needs some seconds, and nobody waits that long to open it
 * @returns {Promise<object>} the file: this one, or a second one if somebody has changed something there
 */
export async function completeFile(file, own, files, { known = [], wasInText = true, textTries = 0 } = {}, remember = () => {}, isOpen = () => false) {
    const guard = () => { if (file.fileId && isOpen(file.fileId)) throw new InUse('Somebody has opened the transcript') }
    let hadText = false
    if (wasInText && file.fileId && textTries < TEXT_TRIES) {
        const now = await files.look(file)
        // Only where something is going to be written
        if (now && now.content !== null && now.content !== own && compareWithFile(now.content, own, known) === 'begun') {
            try {
                await letTextStore(file.fileId)
                hadText = true
            } catch (err) {
                guard()
                // Without a connection it is no fault of Text, and does not count
                await files.look(file)
                remember({ textTries: textTries + 1 })
                if (textTries + 1 < TEXT_TRIES) throw err
                warn('Text could not store what it had. The file is written without it.', err?.message)
            }
        }
    }
    let isStored = false
    return files.keep(file, own, (content) => {
        const what = (hadText ? compareAfterText : compareWithFile)(content, own, known)
        isStored = what === 'stored'
        if (isStored && hadText) remember({ storedAs: fingerprint(content) })
        return what === 'begun'
    }, () => isStored, guard)
}
