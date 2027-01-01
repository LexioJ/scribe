import { translate as t } from '@nextcloud/l10n'
import { KINDS, kindName, kindTitle } from './noteKinds.js'

/**
 * Notes as a message for the chat of a conversation.
 *
 * The Call Summary Bot only understands lines that begin with a checkbox or an
 * English keyword, whatever language people speak. Its first line has to be one
 * of them, otherwise it ignores the whole message. So there is no title.
 * Without the bot, a single note is one short line.
 *
 * @param {Array<{kind: string, text: string, person: string}>} notes
 * @param {object} options
 * @param {boolean} options.hasBot
 * @param {(name: string, userId?: string) => string|null} options.userIdOf null for guests, and for an account that is not in the conversation
 */
export function buildChatMessage(notes, { hasBot, userIdOf }) {
    const isSingle = notes.length === 1
    const line = ({ kind, text, person, userId: known }) => {
        const plain = text.replace(/\s+/g, ' ').trim()
        if (kind === 'task') {
            const userId = person && userIdOf(person, known)
            return `- [ ] ${userId ? `@"${userId}" ` : person && `${person}: `}${plain}`
        }
        if (!hasBot) return isSingle ? `**${kindName(kind)}:** ${plain}` : `- ${plain}`
        if (kind === 'decision') return `- decision: ${plain}`
        return `- note: ${kind === 'question' ? t('scribe', 'Open: {question}', { question: plain }, undefined, { escape: false, sanitize: false }) : plain}`
    }
    return KINDS
        .map(kind => ({ kind, lines: notes.filter(note => note.kind === kind).map(line) }))
        .filter(({ lines }) => lines.length)
        .map(({ kind, lines }) => (hasBot || isSingle ? lines : [`**${kindTitle(kind)}**`, ...lines]).join('\n'))
        .join(hasBot ? '\n' : '\n\n')
}

/**
 * What to say when there is nothing left to post.
 *
 * @param {Array} notes
 * @param {(note: object) => 'sent'|'outdated'|null} chatState see useLiveNotes()
 */
export const allPostedText = (notes, chatState) => notes.some(note => chatState(note) === 'outdated')
    ? t('scribe', 'Everything is in the chat, some of it in an older version.')
    : t('scribe', 'Everything is in the chat.')
