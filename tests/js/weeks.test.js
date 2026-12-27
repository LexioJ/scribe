import { describe, expect, it } from 'vitest'
import { dropWeeks, nameWeeks, withoutWeeks } from '../../src/utils/weeks.js'

describe('a week in the minutes', () => {
    const SUNDAY = new Date(2026, 11, 27)
    const CASES = [
        ['Clara: Angebote einholen (bis nächste Woche)', 'Clara: Angebote einholen (bis nächste Woche, KW 53)'],
        ['Clara: Angebote bis nächste Woche einholen', 'Clara: Angebote bis nächste Woche (KW 53) einholen'],
        ['Nächste Woche sprechen wir noch einmal darüber.', 'Nächste Woche (KW 53) sprechen wir noch einmal darüber.'],
        ['Das wird in der kommenden Woche geklärt.', 'Das wird in der kommenden Woche (KW 53) geklärt.'],
        ['Die Kündigung geht noch diese Woche hinaus.', 'Die Kündigung geht noch diese Woche (KW 52) hinaus.'],
        ['Die Bauarbeiten beginnen Anfang übernächster Woche.', 'Die Bauarbeiten beginnen Anfang übernächster Woche (KW 1).'],
        ['Die Sitzung ist am Mittwoch nächster Woche.', 'Die Sitzung ist am Mittwoch nächster Woche (KW 53).'],
        ['Die Sitzung ist nächste Woche Mittwoch um 10 Uhr.', 'Die Sitzung ist nächste Woche Mittwoch (KW 53) um 10 Uhr.'],
        ['Die Firma kommt nächste Woche Montagvormittag.', 'Die Firma kommt nächste Woche Montagvormittag (KW 53).'],
        ['Angebote einholen (bis nächste Woche, per Mail)', 'Angebote einholen (bis nächste Woche, KW 53, per Mail)'],
        ['Das Angebot kommt nächste Woche (Petra).', 'Das Angebot kommt nächste Woche (KW 53, Petra).'],
        ['Zwei Räume (blau, grün) werden nächste Woche gestrichen.', 'Zwei Räume (blau, grün) werden nächste Woche (KW 53) gestrichen.'],
        // Once is enough
        ['Nächste Woche kommt das Angebot, dann wird nächste Woche entschieden.', 'Nächste Woche (KW 53) kommt das Angebot, dann wird nächste Woche entschieden.'],
        ['Diese Woche kommt das Angebot, nächste Woche wird entschieden.', 'Diese Woche (KW 52) kommt das Angebot, nächste Woche (KW 53) wird entschieden.'],
        // Weeks are not counted the same way everywhere, and hardly anybody knows their number there
        ['obtain written offers by next week', 'obtain written offers by next week (week of Dec 28)'],
        ['Ben: obtain written offers (by next week)', 'Ben: obtain written offers (by next week, week of Dec 28)'],
        ['We will decide the week after next.', 'We will decide the week after next (week of Jan 4).'],
        ['The offer has to go out this week.', 'The offer has to go out this week (week of Dec 21).'],
    ]
    it.each(CASES)('can be found later: %s', (text, named) => {
        expect(nameWeeks(text, SUNDAY)).toBe(named)
    })

    it.each(CASES)('… and the words of the conversation can be had again: %s', (text, named) => {
        expect(withoutWeeks(named, SUNDAY)).toBe(text)
    })

    it.each([
        'Das wird in den nächsten Wochen geklärt.', 'Das dauert die nächsten zwei Wochen.', 'Das wurde letzte Woche beschlossen.', 'Die Sitzung ist jede Woche.', 'Die nächste Wochenendschicht übernimmt Anna.',
        'Das Angebot kommt nächste Woche (KW 53).', 'In KW 2, nicht nächste Woche', 'Nächste Woche, also Kalenderwoche 53, wird gestrichen.',
        // The day is known, and it is read from there
        'Angebote einholen nächste Woche (bis Mi., 30. Dez. 2026)', 'get offers next week (by Wed, Dec 30, 2026)',
        // The next seven days
        'It will be warm over the next week.', 'We meet weekly.', 'We decided it last week.', 'Angebote einholen', '',
    ])('is left alone if it is no single one, or has its number already: %s', (text) => {
        expect(nameWeeks(text, SUNDAY)).toBe(text)
    })

    it.each([
        [2026, 1, 1, 1], [2026, 1, 4, 1], [2026, 1, 5, 2], [2026, 3, 29, 13], [2026, 3, 30, 14], [2026, 10, 25, 43], [2026, 10, 26, 44], [2026, 12, 31, 53],
        [2027, 1, 3, 53], [2027, 1, 4, 1], [2027, 12, 31, 52], [2024, 12, 29, 52], [2024, 12, 30, 1], [2020, 12, 31, 53], [2021, 1, 3, 53],
    ])('counts as the calendars in Europe: %i-%i-%i is in week %i', (year, month, day, week) => {
        expect(nameWeeks('diese Woche', new Date(year, month - 1, day, 23, 30))).toBe(`diese Woche (KW ${week})`)
    })

    it('reads every line for itself, and needs to know the day', () => {
        expect(nameWeeks('Anna: bis nächste Woche\nBen: bis nächste Woche', SUNDAY)).toBe('Anna: bis nächste Woche (KW 53)\nBen: bis nächste Woche (KW 53)')
        expect(nameWeeks('bis nächste Woche', null)).toBe('bis nächste Woche')
    })

    it('leaves what somebody else has written: this number is not ours', () => {
        expect(withoutWeeks('Anna: Zimmer für KW 3 buchen', SUNDAY)).toBe('Anna: Zimmer für KW 3 buchen')
        expect(withoutWeeks('Anna: Angebote bis nächste Woche (KW 2) einholen', SUNDAY)).toBe('Anna: Angebote bis nächste Woche (KW 2) einholen')
        expect(withoutWeeks('bis nächste Woche (KW 53)', null)).toBe('bis nächste Woche (KW 53)')
    })

    it('has a comma behind it as well where the sentence goes on in the brackets', () => {
        const named = 'Offen ist, wer informiert (wird nächste Woche, KW 53, geklärt).'
        expect(nameWeeks('Offen ist, wer informiert (wird nächste Woche geklärt).', SUNDAY)).toBe(named)
        expect(withoutWeeks(named, SUNDAY)).toBe('Offen ist, wer informiert (wird nächste Woche, geklärt).')
    })

    it('does not put back what somebody has taken away', () => {
        const before = 'Angebote bis nächste Woche (KW 53) einholen'
        const without = 'Angebote bis nächste Woche einholen'
        expect(nameWeeks(without, SUNDAY, before)).toBe(without)
        // … also not when they correct something else some time later
        expect(nameWeeks('Drei Angebote bis nächste Woche einholen', SUNDAY, without)).toBe('Drei Angebote bis nächste Woche einholen')
        expect(nameWeeks('Angebote bis übernächste Woche einholen', SUNDAY, without)).toBe('Angebote bis übernächste Woche (KW 1) einholen')
    })

    it('but whoever has replaced the whole text with own words has not taken away anything', () => {
        expect(nameWeeks('Offerte bis nächste Woche besorgen', SUNDAY, 'Ich hole die Angebote nächste Woche (KW 53) ein.')).toBe('Offerte bis nächste Woche (KW 53) besorgen')
    })
})

it('for comparing two entries, only our addition goes', () => {
    expect(dropWeeks('Angebote bis nächste Woche (KW 53) einholen')).toBe('Angebote bis nächste Woche einholen')
    expect(dropWeeks('Angebote einholen (by next week, week of Dec 28)')).toBe('Angebote einholen (by next week)')
    // Two entries, not one
    expect(dropWeeks('Urlaub von Anna (KW 3)')).toBe('Urlaub von Anna (KW 3)')
})
