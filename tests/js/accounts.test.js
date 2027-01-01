import { describe, it, expect, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

import { findAccount, withAccount } from '../../src/utils/accounts.js'

const person = (name, id = null) => ({ name, user: id && { id, displayName: name } })

describe('which account a name means', () => {
    it.each([
        ['the only one', [person('Pablo Moser', 'pablo'), person('Eva', 'eva')], 'pablo', []],
        ['the same one twice', [person('Pablo Moser', 'pablo'), person('Pablo Moser', 'pablo')], 'pablo', []],
        ['a guest', [person('Pablo Moser')], null, []],
        ['nobody who takes part', [person('Eva', 'eva')], null, []],
        ['two with this name', [person('Pablo Moser', 'pablo'), person('Pablo Moser', 'pablo2')], null, ['pablo', 'pablo2']],
        ['an account and a guest', [person('Pablo Moser', 'pablo'), person('Pablo Moser')], null, ['pablo']],
    ])('%s', (what, people, userId, choices) => {
        const found = findAccount('Pablo Moser', people)
        expect([found.userId, found.choices.map(choice => choice.userId)]).toEqual([userId, choices])
    })
    it('only a task has one', () => {
        const task = { kind: 'task', text: 'x', person: 'Eva', at: 1 }
        expect(withAccount(task, 'eva')).toEqual({ ...task, userId: 'eva' })
        expect(withAccount({ ...task, userId: 'eva' }, null)).toEqual(task)
        expect(withAccount({ ...task, person: '' }, 'eva')).toEqual({ ...task, person: '' })
        expect(withAccount({ ...task, kind: 'point' }, 'eva')).toEqual({ ...task, kind: 'point' })
    })
})
