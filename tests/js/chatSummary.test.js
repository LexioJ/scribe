import { describe, it, expect, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (match, key) => vars[key] ?? match) }))

import { buildChatMessage } from '../../src/utils/chatSummary.js'

const notes = [
    { kind: 'question', text: 'Reicht das Budget?', person: '', at: 900 },
    { kind: 'task', text: 'zwei Angebote einholen,\nbis Mittwoch', person: 'Miriam Kaya', at: 740 },
    { kind: 'decision', text: 'Die Einführung startet am 1. März.', person: '', at: 751 },
    { kind: 'task', text: 'Raum buchen', person: 'Gerda Gast', at: 760 },
    { kind: 'task', text: 'Protokoll verschicken', person: '', at: 770 },
    { kind: 'point', text: 'Zwei Angebote fehlen noch.', person: '', at: 740 },
]
const userIdOf = (name) => ({ 'Miriam Kaya': 'miriam.kaya@example.org' })[name] ?? null

describe('the message in the chat', () => {
    it('follows the rules of the Call Summary Bot', () => {
        expect(buildChatMessage(notes, { hasBot: true, userIdOf })).toBe([
            '- decision: Die Einführung startet am 1. März.',
            '- [ ] @"miriam.kaya@example.org" zwei Angebote einholen, bis Mittwoch',
            '- [ ] Gerda Gast: Raum buchen',
            '- [ ] Protokoll verschicken',
            '- note: Open: Reicht das Budget?',
            '- note: Zwei Angebote fehlen noch.',
        ].join('\n'))
    })

    it('is easy to read without the bot', () => {
        expect(buildChatMessage(notes, { hasBot: false, userIdOf })).toBe([
            '**Decisions**', '- Die Einführung startet am 1. März.', '',
            '**Tasks**', '- [ ] @"miriam.kaya@example.org" zwei Angebote einholen, bis Mittwoch', '- [ ] Gerda Gast: Raum buchen', '- [ ] Protokoll verschicken', '',
            '**Open questions**', '- Reicht das Budget?', '',
            '**Notes**', '- Zwei Angebote fehlen noch.',
        ].join('\n'))
    })

    it.each([
        [2, '**Decision:** Die Einführung startet am 1. März.'],
        [3, '- [ ] Gerda Gast: Raum buchen'],
        [5, '**Note:** Zwei Angebote fehlen noch.'],
        [0, '**Open question:** Reicht das Budget?'],
    ])('is a short line for a single note', (i, expected) => {
        expect(buildChatMessage([notes[i]], { hasBot: false, userIdOf })).toBe(expected)
    })

    it('is the same line for the bot, one note or many', () => {
        expect(buildChatMessage([notes[2]], { hasBot: true, userIdOf })).toBe('- decision: Die Einführung startet am 1. März.')
    })

    it('leaves out what there is not', () => {
        expect(buildChatMessage([notes[2], notes[2]], { hasBot: false, userIdOf })).toMatch(/^\*\*Decisions\*\*\n[^*]*$/)
        expect(buildChatMessage([], { hasBot: true, userIdOf })).toBe('')
    })
})
