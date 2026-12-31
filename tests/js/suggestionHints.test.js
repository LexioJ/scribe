import { describe, expect, it, vi } from 'vitest'
import { createHints, keepHints } from '../../src/utils/suggestionHints.js'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))

const passages = [
    { name: 'Vera Moser', start: 0, end: 20, text: 'Der Stadtrat hat im Oktober beschlossen, dass das Freibad nicht mehr aufsperrt.' },
    { name: 'Paul Berger', start: 21, end: 40, text: 'Dann ist das fix, wir nehmen für den Umbau die Firma Kreuzwieser.' },
    { name: 'Vera Moser', start: 41, end: 60, text: 'Ich bestelle die Plakate für das Sommerfest am Samstag.' },
]
const hint = (kind, text, person = '', all = []) => createHints(passages)({ kind, text, person, at: 0 }, all)

describe('what does not fit what was said', () => {
    it('others have decided it', () => {
        expect(hint('decision', 'Das Freibad sperrt nicht mehr auf')).toMatchObject({ reason: expect.stringContaining('others had decided this before'), passages: [{ name: 'Vera Moser', at: 0 }] })
    })
    it('nothing about what is right', () => {
        expect(hint('decision', 'Für den Umbau wird die Firma Kreuzwieser genommen')).toBeNull()
        expect(hint('task', 'Plakate für das Sommerfest am Samstag bestellen', 'Vera Moser')).toBeNull()
    })
    it('nor about the date Scribe has put behind a day', () => {
        expect(hint('task', 'Plakate für das Sommerfest am Samstag (3. Okt.) bestellen', 'Vera Moser')).toBeNull()
    })
    it('nor about notes and questions, or without a text', () => {
        expect(hint('point', 'Das Freibad sperrt nicht mehr auf')).toBeNull()
        expect(createHints([])({ kind: 'decision', text: 'Das Freibad sperrt nicht mehr auf', person: '', at: 0 }, [])).toBeNull()
    })
})

describe('while somebody corrects the text', () => {
    const LINE = { kind: 'decision', text: 'Das Freibad sperrt nicht mehr auf', person: '', at: 0 }
    it('a hint stays the same, until somebody gets another name', () => {
        let now = passages
        const hintFor = keepHints(() => now)
        const first = hintFor(LINE, [])
        expect(first.passages[0].name).toBe('Vera Moser')
        now = passages.map(passage => ({ ...passage, text: `${passage.text} Und noch etwas.` }))
        expect(hintFor(LINE, [])).toBe(first)
        now = now.map(passage => ({ ...passage, name: passage.name.replace('Vera Moser', 'Eva Roth') }))
        expect(hintFor(LINE, []).passages[0].name).toBe('Eva Roth')
    })
    it('it comes once the text is there', () => {
        let now = []
        const hintFor = keepHints(() => now)
        expect(hintFor(LINE, [])).toBeNull()
        now = passages
        expect(hintFor(LINE, [])).toMatchObject({ reason: expect.any(String) })
    })
})
