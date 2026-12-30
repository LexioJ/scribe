import { afterEach, describe, expect, it } from 'vitest'
import { dayOf, isOnDay, momentOf, timeOf } from '../../src/utils/moment.js'
import { readDate } from '../../src/utils/due.js'
import { readTranscript } from '../../src/utils/minutes.js'

const from = new Date(2026, 11, 5, 18, 40, 12)
const to = new Date(2026, 11, 5, 19, 5)
const written = (start, end) => readTranscript(`Title\n\nScribe - ${start} – ${end}\n\nAnna (00:00:01 - 00:00:05)\n\nHello`)
afterEach(() => { document.documentElement.lang = '' })

describe('the line below the title', () => {
    it.each([['en', '12/5/2026, 6:40:12 PM'], ['de', '5.12.2026, 18:40:12'], ['de-AT', '5.12.2026, 18:40:12'], ['en-GB', '05/12/2026, 18:40:12']])('is written in the language of the user (%s), whatever the browser has', (lang, text) => {
        document.documentElement.lang = lang
        expect(momentOf(from).replace(/\s/g, ' ')).toBe(text)
    })
    it.each(['en', 'de', 'de-AT', 'en-GB', 'fr', 'pl', 'sv', 'ja'])('is understood again: day, start, end and how long it took (%s)', (lang) => {
        document.documentElement.lang = lang
        const { date, start, end, seconds } = written(momentOf(from), timeOf(to))
        expect(readDate(date)).toBe('2026-12-05')
        expect([start, end].every(Boolean)).toBe(true)
        expect(seconds).toBe(25 * 60)
    })
    it('is still understood in transcripts from before, where the browser had another language', () => {
        for (const [lang, browser] of [['en', 'de'], ['de', 'en-US']]) {
            document.documentElement.lang = lang
            const day = new Date(2026, 11, 28, 18, 40, 12)
            const { date, start, seconds } = written(day.toLocaleString(browser), to.toLocaleTimeString(browser))
            expect([readDate(date), Boolean(start), seconds]).toEqual(['2026-12-28', true, 25 * 60])
        }
    })
    it('a dictation that goes on the same day names it only once, also in an old one', () => {
        document.documentElement.lang = 'de'
        expect(isOnDay(momentOf(from), to)).toBe(true)
        expect(isOnDay(from.toLocaleString(), to)).toBe(true)
        expect(isOnDay(momentOf(from), new Date(2026, 11, 6))).toBe(false)
        expect(dayOf(from)).toBe('5.12.2026')
    })
})
