import { translate as t } from '@nextcloud/l10n'

/**
 * What a recording is for. The purpose decides view, document and consent;
 * users never have to choose those separately.
 */
export const Purpose = {
    MEETING: 'meeting',
    DICTATION: 'dictation',
    CAPTIONS: 'captions',
}

export const PURPOSES = {
    [Purpose.MEETING]: { documentFormat: 'dialogue', needsConsent: true, writesDocument: true },
    [Purpose.DICTATION]: { documentFormat: 'plain', needsConsent: false, writesDocument: true },
    [Purpose.CAPTIONS]: { documentFormat: 'dialogue', needsConsent: true, writesDocument: false },
}

export function purposeLabel(purpose) {
    return {
        [Purpose.MEETING]: t('scribe', 'Meeting'),
        [Purpose.DICTATION]: t('scribe', 'Dictation'),
        [Purpose.CAPTIONS]: t('scribe', 'Read along'),
    }[purpose]
}

/** E.g. "Budgetrunde, 23. Dez. 2026" */
export function titleWithDay(name, date = new Date(), locale = document.documentElement.lang || undefined) {
    const day = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(date)
    return `${name}, ${day}`
}

/** E.g. "Budgetrunde, 23. Dez. 2026, 14.30". File names cannot contain colons. */
export function titleWithTime(name, date = new Date(), locale = document.documentElement.lang || undefined) {
    const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(date)
    return `${titleWithDay(name, date, locale)}, ${time.replaceAll(':', '.').replace(/\s/g, ' ')}`
}

/** The name alone, for places where the day stands beside it. Titles changed by hand stay as they are. */
export function withoutDay(title, date, locale = document.documentElement.lang || undefined) {
    const day = titleWithDay('', date, locale)
    const time = titleWithTime('', date, locale).slice(day.length)
    const at = title.lastIndexOf(day)
    const rest = title.slice(at + day.length).replace(/ \(\d+\)$/, '') // a second file with the same name
    const shape = (text) => text.replace(/\p{Nd}+/gu, '0')
    return at > 0 && (!rest || shape(rest) === shape(time)) ? title.slice(0, at) : title
}

/**
 * The same if only the written day is known, as in the document.
 *
 * @param {string} day in numbers, for example "24.12.2026" or "12/24/2026"
 */
export function titleAlone(title, day) {
    const numbers = day.match(/\d+/g)?.map(Number) ?? []
    const year = numbers.find(number => number > 31)
    const [first, second] = numbers.filter(number => number !== year)
    if (!year || !second) return title
    // The title names the month, so the wrong order does not fit
    return [[first, second], [second, first]].map(([month, date]) => withoutDay(title, new Date(year, month - 1, date))).find(name => name !== title) ?? title
}

/** Whoever keeps what they have read along keeps a conversation */
export const defaultTitle = (purpose) => titleWithDay(purpose === Purpose.CAPTIONS ? t('scribe', 'Conversation') : purposeLabel(purpose))
