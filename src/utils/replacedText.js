import { translate as t } from '@nextcloud/l10n'
import { shorten } from './shorten.js'

const MAX_LENGTH = 40

const plain = { escape: false, sanitize: false }

/** What was corrected, how often, and whether it counts for the future. Whole sentences would fill the message. */
export function replacedText({ wrong, right, count, remembers }) {
    const values = { wrong: shorten(wrong, MAX_LENGTH), right: shorten(right, MAX_LENGTH), count }
    const text = t('scribe', '“{wrong}” replaced with “{right}”. Places: {count}', values, undefined, plain)
    return remembers ? `${text}. ${t('scribe', 'Scribe remembers it for new recordings.')}` : text
}
