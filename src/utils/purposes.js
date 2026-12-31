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
    const at = title.lastIndexOf(day)
    const rest = title.slice(at + day.length).replace(/ \(\d+\)$/, '') // a second file with the same name
    // The name of a file does not end with a full stop, as in "a.m."
    const shape = (text) => text.replace(/\p{Nd}+/gu, '0').replace(/\.$/, '')
    // Any time of this day: some callers only know the day, and "AM" is not "PM"
    const isTime = () => Array.from({ length: 24 }, (_, hour) => new Date(date.getFullYear(), date.getMonth(), date.getDate(), hour))
        .some(time => shape(titleWithTime('', time, locale).slice(day.length)) === shape(rest))
    return at > 0 && (!rest || isTime()) ? title.slice(0, at) : title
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

/** "…, 9.00" or "…, 9.00 AM", in any language */
export const endsWithTime = (title) => /, \P{Nd}{0,8}\p{Nd}{1,2}\.\p{Nd}{2}(?:\s\P{Nd}{1,6})?$/u.test(title)

const QUARTER = 15
/**
 * Names for a new recording, the best one first: with the quarter of an hour in which it began, which is easy to read, and with
 * the minute if there is one of that name already. Only a name: the exact time stands below the title.
 *
 * @returns {string[]}
 */
export function defaultTitles(purpose, began) {
    // “Read along” is what somebody does, not what it was. Mostly it is a lecture: all test persons looked for that word in the list.
    const name = purpose === Purpose.CAPTIONS ? t('scribe', 'Lecture') : purposeLabel(purpose)
    return [new Date(began.getTime() - began.getMinutes() % QUARTER * 60_000), began].map(time => titleWithTime(name, time))
}
