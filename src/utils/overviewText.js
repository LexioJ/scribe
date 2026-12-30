import { KINDS, kindTitle } from './noteKinds.js'
import { lineOf } from './notes.js'
import { escapeHTML } from './validation.js'

/**
 * The overview for an e-mail or the chat of another program. Those that know lists get lists, all others lines.
 *
 * @param {string} title of the transcript, with its day
 * @param {Array<{kind: string, text: string, person: string}>} notes
 * @returns {{text: string, html: string}}
 */
export function buildOverview(title, notes) {
    const groups = KINDS
        .map(kind => ({ title: kindTitle(kind), lines: notes.filter(note => note.kind === kind).map(lineOf) }))
        .filter(({ lines }) => lines.length)
    return {
        text: [title, ...groups.map(group => [group.title, ...group.lines.map(line => `• ${line}`)].join('\n'))].join('\n\n'),
        html: [`<p><strong>${escapeHTML(title)}</strong></p>`, ...groups.map(group => `<p><strong>${escapeHTML(group.title)}</strong></p><ul>${group.lines.map(line => `<li>${escapeHTML(line)}</li>`).join('')}</ul>`)].join(''),
    }
}

/** Not every browser can copy lists */
export async function copyOverview(title, notes) {
    const { text, html } = buildOverview(title, notes)
    if (!window.ClipboardItem || !navigator.clipboard.write) return navigator.clipboard.writeText(text)
    const as = (type, content) => ({ [type]: new Blob([content], { type }) })
    await navigator.clipboard.write([new window.ClipboardItem({ ...as('text/plain', text), ...as('text/html', html) })])
}
