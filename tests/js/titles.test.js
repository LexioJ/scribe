import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { readMoment } from '../../src/composables/useImport.js'
import { toFileName } from '../../src/composables/useTranscriptFiles.js'
import { defaultTitles, endsWithTime, titleAlone, withoutDay } from '../../src/utils/purposes.js'
import { dayOf } from '../../src/utils/moment.js'

const at = (hour, minute, day = 29) => new Date(2026, 11, day, hour, minute, 41)
beforeEach(() => { document.documentElement.lang = 'de' })
afterEach(() => { document.documentElement.lang = ''; vi.unstubAllEnvs() })

describe('the title of a new recording', () => {
    it.each([
        [9, 9, '9.00', '9.09'], [10, 41, '10.30', '10.41'], [9, 0, '9.00', '9.00'], [9, 14, '9.00', '9.14'], [9, 15, '9.15', '9.15'], [23, 59, '23.45', '23.59'],
        // Never the day before
        [0, 4, '0.00', '0.04'],
    ])('%i:%i has the quarter of an hour, then the minute', (hour, minute, rounded, exact) => {
        expect(defaultTitles('meeting', at(hour, minute))).toEqual([`Meeting, 29. Dez. 2026, ${rounded}`, `Meeting, 29. Dez. 2026, ${exact}`])
    })
    it('for whatever it is', () => {
        expect(['meeting', 'dictation', 'captions'].map(purpose => defaultTitles(purpose, at(9, 9))[0])).toEqual(['Meeting', 'Dictation', 'Conversation'].map(name => `${name}, 29. Dez. 2026, 9.00`))
    })
    it.each([['en', 9, 'Meeting, Dec 29, 2026, 9.00 AM'], ['en', 13, 'Meeting, Dec 29, 2026, 1.00 PM'], ['en', 0, 'Meeting, Dec 29, 2026, 12.00 AM'], ['en', 12, 'Meeting, Dec 29, 2026, 12.00 PM'], ['ko', 13, 'Meeting, 2026년 12월 29일, 오후 1.00']])('%s, at %i', (language, hour, expected) => {
        document.documentElement.lang = language
        expect(defaultTitles('meeting', at(hour, 9))[0]).toBe(expected)
    })
    it('in the hour that comes twice when the clock is changed, and in the one after the missing one', () => {
        vi.stubEnv('TZ', 'Europe/Vienna')
        const time = iso => defaultTitles('meeting', new Date(iso)).map(title => title.split(', ').at(-1))
        expect([time('2026-10-25T00:50:00Z'), time('2026-10-25T01:50:00Z')]).toEqual([['2.45', '2.50'], ['2.45', '2.50']])
        expect(time('2026-03-29T01:04:00Z')).toEqual(['3.00', '3.04'])
    })
})

const LANGUAGES = ['de', 'en', 'fr', 'bg', 'zh-TW', 'ko', 'ar', 'lt', 'th', 'fa', 'es-MX']
describe.each(LANGUAGES)('whoever reads a title (%s)', (language) => {
    const starts = [at(0, 5), at(9, 9), at(12, 20), at(15, 50), at(23, 59)]
    const titles = () => starts.map(start => toFileName(defaultTitles('meeting', start)[0]))
    beforeEach(() => { document.documentElement.lang = language })

    it('beside the day only the name is left, whatever the time', () => {
        expect(titles().map((title, i) => withoutDay(title, starts[i]))).toEqual(starts.map(() => 'Meeting'))
    })
    it('it shows its end in the list, because only that tells it from the one before', () => {
        expect(titles().map(endsWithTime)).toEqual(starts.map(() => true))
    })
    it('its sound, imported again, never takes the rounded time for the real one', () => {
        const lastModified = at(18, 0, 30).getTime()
        const days = [at(0, 0), new Date(lastModified)].map(dayOf)
        for (const title of titles()) expect(days).toContain(readMoment({ name: `${title}.webm`, lastModified }))
    })
})

it('minutes with a day of their own leave out the time as well, also in the afternoon', () => {
    document.documentElement.lang = 'en'
    expect(['9.00 AM', '2.30 PM', '2.37 PM (2)'].map(time => titleAlone(`Meeting, Dec 29, 2026, ${time}`, '12/29/2026'))).toEqual(['Meeting', 'Meeting', 'Meeting'])
    // Written by hand
    expect(titleAlone('Meeting, Dec 29, 2026, 2.30 PM sharp', '12/29/2026')).toBe('Meeting, Dec 29, 2026, 2.30 PM sharp')
})

it.each(['Umzug', 'Besprechung, 29. Dez. 2026', 'Budget 2027', 'Version 1.3.0', 'Angebot 12.500'])('"%s" does not end with a time', (title) => {
    expect(endsWithTime(title)).toBe(false)
})
