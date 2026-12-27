import { beforeEach, describe, expect, it, vi } from 'vitest'

const env = vi.hoisted(() => ({ texts: {} }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => (env.texts[text] ?? text).replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))

import { splitDue, withDue } from '../../src/utils/due.js'

const speak = (language) => {
    document.documentElement.lang = language
    env.texts = language.startsWith('de') ? { '(by {date})': '(bis {date})' } : {}
}

describe('until when something has to be done', () => {
    beforeEach(() => speak('de'))

    it('stands at the end of the task, where everybody can read it', () => {
        expect(withDue('zwei Angebote einholen', '2026-12-30')).toBe('zwei Angebote einholen (bis Mi., 30. Dez. 2026)')
        expect(withDue('zwei Angebote einholen', '')).toBe('zwei Angebote einholen')
        speak('en')
        expect(withDue('get two offers', '2026-12-30')).toBe('get two offers (by Wed, Dec 30, 2026)')
    })

    it.each(['de', 'de-AT', 'en', 'en-GB', 'fr', 'cs', 'ja', 'hu', 'tr', 'zh-CN'])('is found there again, on every day of the year (%s)', (language) => {
        speak(language)
        for (let day = 1; day <= 365; day += 9) {
            const due = new Date(Date.UTC(2027, 0, day)).toISOString().slice(0, 10)
            expect(splitDue(withDue('Raum buchen', due))).toEqual({ text: 'Raum buchen', due })
        }
    })

    it.each(['(bis 30. Dez. 2026)', '(bis Mittwoch, 30. Dezember 2026)', '(bis Mi, 30.12.2026)', '(by Wednesday, December 30, 2026)', '(bis Mo., 30. Dez. 2026)', '(bis 30.12.2026)', '(bis 30. Dezember 2026)', '(bis 30. Dez 2026)', '(by Dec 30, 2026)', '(by 30 Dec 2026)', '(bis 2026-12-30)', '( bis  30. Dez. 2026 ).'])('is understood as somebody else has written it: %s', (written) => {
        expect(splitDue(`Raum buchen ${written}`)).toEqual({ text: 'Raum buchen', due: '2026-12-30' })
    })

    it('knows the Austrian name of January', () => {
        expect(splitDue('Raum buchen (bis 5. Jän. 2027)').due).toBe('2027-01-05')
        expect(splitDue('Raum buchen (bis 5. Jänner 2027)').due).toBe('2027-01-05')
    })

    it.each(['Raum bis Mittwoch buchen', 'Raum buchen (bis Mittwoch)', 'Raum buchen (bis 31. Feb. 2026)', 'Raum buchen (bis 2026-02-31)', 'Raum buchen (bis 2026-13-01)', 'Raum buchen (der große)', 'Raum buchen (bis 30. Dez.)', '(bis 30. Dez. 2026)'])('leaves other texts alone: %s', (text) => {
        expect(splitDue(text)).toEqual({ text, due: '' })
    })
})
