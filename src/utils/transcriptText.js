import { timeRange } from './transcriptDocument.js'

/**
 * A transcript without the Text app: what the document would contain, for the case that it does not open.
 * The Markdown has to look like what Text stores, see also TranscriptWriter.php.
 *
 * @typedef {object} Transcript
 * @property {string} title
 * @property {string} moment as written below the title: "28.12.2026, 08:30:37 – 09:15:02"
 * @property {Array<{name: string|null, userId: string|null, startTime: number, endTime: number, text: string}>} sections
 *   name: null for text only
 *   topics: titles of those that begin with this section
 * @property {string} head in the place of title and day, for a document that was there before
 * @property {string} before what stood there when the document was given up, as Markdown, see letGo() in useTextEditor.js
 * @property {string[]} topics titles of those nobody has said anything about
 * @property {string} overview decisions, tasks, questions and notes, written already, see notesOnPaper.js
 */

/** What was said must not become links or markup */
export const escapeMarkdown = (text) => text
    .replace(/[\\`*_[\]<>|~&]/g, '\\$&')
    .replace(/^([#+=:-])/, '\\$1')
    .replace(/^(\d+)([.)])(?=\s|$)/, '$1\\$2')

/** Text shows a mention with the avatar. With such letters in it, it could not be read any more. */
const canMention = ({ name, userId }) => userId !== null && !/[[\]\\]/.test(name)

const nameInMarkdown = (person) => canMention(person)
    ? `@[${escapeMarkdown(person.name)}](mention://user/${encodeURIComponent(person.userId)})`
    : `**${escapeMarkdown(nameInText(person))}**`
const nameInText = ({ name, userId }) => `${userId === null ? '' : '@'}${name}`

/** @param {Transcript} transcript */
export function writeMarkdown({ title, moment, sections, topics = [], overview = '', before = '', head }) {
    const heading = (title) => `#### ${escapeMarkdown(title)}`
    return [
        ...(head ? [head] : [`# ${escapeMarkdown(title)}`, `*Scribe - ${escapeMarkdown(moment)}*`, '---']),
        ...(overview ? [overview] : []),
        ...(before ? [before] : []),
        ...sections.flatMap(section => [
            ...(section.topics ?? []).map(heading),
            ...(section.name === null ? [] : [`${nameInMarkdown(section)} *${timeRange(section)}*`]),
            escapeMarkdown(section.text),
        ]),
        ...topics.map(heading),
    ].join('\n\n')
}

/** The same as paragraphs to read and copy, and to make minutes from. @param {Transcript} transcript */
export function writeText({ title, moment, sections, topics = [], overview = '', before = '', head }) {
    return [
        ...(head ? [readMarkdown(head)] : [title, `Scribe - ${moment}`]),
        ...(overview ? [overview] : []),
        ...(before ? [readMarkdown(before)] : []),
        ...sections.flatMap(section => [
            ...(section.topics ?? []),
            ...(section.name === null ? [] : [`${nameInText(section)} ${timeRange(section)}`]),
            section.text,
        ]),
        ...topics,
    ].join('\n\n')
}

/** As somebody reads it, for a page without the document */
export const readMarkdown = (text) => text
    .replace(/(?<!\\)\[((?:\\.|[^\]\\])*)\]\(mention:[^)]*\)/g, '$1')
    .replace(/(?<!\\)(?:\*\*|~~|\*)/g, '')
    .replace(/^#{1,6} /gm, '')
    .replace(/^---$\n\n/gm, '')
    .replace(/\\(?=[^\w\s])/g, '')

/** Without what Markdown adds: only the words of a link, and no numbers of a list */
export const withoutMarkup = (content) => content
    .replace(/(?<!\\)\[((?:\\.|[^\]\\])*)\]\((?:\\.|[^()\\]|\([^()]*\))*\)/g, '$1')
    .replace(/^\s*\d+[.)]\s/gm, '')
/** How often each word occurs. Marks may stand in the middle of one: "**Haupt**schalter" */
export function countWords(text) {
    const counts = new Map()
    for (const word of text.replace(/[\\*_~`=]/g, '').toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) counts.set(word, (counts.get(word) ?? 0) + 1)
    return counts
}

/**
 * Whether a file says what the page says. Text gives no answer if it could not store something. It writes marks in between,
 * so only the words count: each as often as on the page, and those that were removed not more often.
 *
 * @param {string} content of the file
 * @param {string} text of the page
 * @param {string} before the text when it was stored last
 */
export function isStored(content, text, before = '') {
    const [stored, now, old] = [withoutMarkup(content), text, before].map(countWords)
    return [...now].every(([word, count]) => (stored.get(word) ?? 0) >= count)
        && [...old].every(([word, count]) => count <= (now.get(word) ?? 0) || (stored.get(word) ?? 0) <= (now.get(word) ?? 0))
}
