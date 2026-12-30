import { describe, expect, it } from 'vitest'
import { certainLanguage, isDraftInOther } from '../../src/utils/textLanguage.js'

const GERMAN = 'Also, wir haben das Angebot von der Firma, und ich muss das noch klären. Der Umzug ist am zweiten Februar, das machen wir so. Gut, dann schicke ich dir die Liste, aber nicht vor Freitag.'
const ENGLISH = 'So we have the offer from the company, and I have to look at that. The move is on February 2nd, that is how we will do it. Good, then I will send you the list, but not before Friday.'

describe('the language of a whole conversation', () => {
    it('is German or English, if that is certain', () => {
        expect(certainLanguage(GERMAN)).toBe('German')
        expect(certainLanguage(ENGLISH)).toBe('English')
        // English words of the trade are no other language
        expect(certainLanguage(`${GERMAN} Das Meeting mit dem Sales Team ist nächste Woche, und das Update für den Workflow kommt noch.`)).toBe('German')
    })
    it.each([
        ['too short', 'Wir haben das Angebot, und ich muss das noch klären.'],
        ['half and half', `${GERMAN} ${ENGLISH}`],
        ['only headlines', Array(12).fill('Kündigung des Vertrags, Verschiebung des Termins').join('\n')],
        ['one word again and again', Array(40).fill('und').join(' ')],
        ['names and times', Array(20).fill('Anna Berger (00:00:01 - 00:00:09)').join('\n')],
        ['nothing', ''],
        ['Dutch', 'Goedemorgen, we beginnen. We moeten het eens worden over de datum, want het is al laat. Ik stuur het voor vrijdag en jij kijkt naar het contract. Dat is van de firma in Gent, maar het is niet goedkoop. Ik kan het wel doen, en dat was het.'],
        ['Luxembourgish', 'Moien, mir fänken un. Mir mussen eis iwwer den Datum eens ginn, well et ass scho spéit. Ech schécken dat bis Freideg, an du kucks de Kontrakt un. Dat ass vun der Firma zu Esch, mee et ass net bëlleg. Ech kann dat maachen, a mir hunn och nach eng Fro.'],
        ['French', 'Bonjour, on commence. Il faut se mettre d’accord sur la date, parce qu’il est déjà tard. Je l’envoie avant vendredi et tu regardes le contrat. Il vient de la société de Lyon, mais ce n’est pas bon marché. Je peux le faire, et des autres points on parle demain.'],
        ['Chinese', '我们明天开会，讨论合同。'.repeat(20)],
    ])('is not said otherwise: %s', (what, text) => { expect(certainLanguage(text)).toBeNull() })
})

describe('a draft in another language than the conversation', () => {
    it('is one if all of its lists are', () => {
        expect(isDraftInOther([GERMAN, 'Ben: Das Geld für die Eröffnung holen'], 'English')).toBe(true)
        expect(isDraftInOther([GERMAN], 'German')).toBe(false)
    })
    it('is none in case of doubt', () => {
        expect(isDraftInOther([GERMAN], null)).toBe(false)
        expect(isDraftInOther([GERMAN, 'Cancel licences\nBuild a swimming pool'], 'English')).toBe(false)
        expect(isDraftInOther([GERMAN, 'We have to cancel the licences'], 'English')).toBe(false)
        expect(isDraftInOther(['Lizenzen kündigen'], 'English')).toBe(false)
        expect(isDraftInOther([], 'English')).toBe(false)
    })
})
