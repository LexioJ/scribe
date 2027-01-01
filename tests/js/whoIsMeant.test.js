import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars?.[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateUrl: path => path, generateOcsUrl: path => path }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'mia', displayName: 'Mia' }) }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => fallback }))
vi.mock('../../src/utils/profile.js', () => ({ loadProfile: async id => ({ role: id === 'pablo' ? 'Technik' : '' }), roleOf: ({ role }) => role }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return {
        NcButton: { setup: (props, { slots, attrs }) => () => h('button', attrs, [slots.icon?.(), slots.default?.()]) },
        NcAvatar: { props: ['user'], setup: props => () => h('img', { 'data-user': props.user }) },
    }
})

import NoteCard from '../../src/components/NoteCard.vue'

const TWO = { userId: null, choices: [{ name: 'Pablo Moser', userId: 'pablo' }, { name: 'Pablo Moser', userId: 'pablo2' }] }
let app, root, props, accounts, saved
const settle = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); await nextTick() }
const flat = element => element?.textContent.replace(/\s+/g, ' ').trim()
const button = label => [...root.querySelectorAll('button')].find(element => flat(element).includes(label))
const avatars = () => [...root.querySelectorAll('.note__text img')].map(({ dataset }) => dataset.user)
async function mount(note = {}, options = {}) {
    props = shallowReactive({ note: { kind: 'task', text: 'Liste schicken', person: 'Pablo Moser', at: 21, ...note }, onSave: (note) => { saved = note }, ...options })
    app = createApp({ render: () => h(NoteCard, props) })
    app.provide('scribeAccounts', accounts)
    app.mount(root)
    await settle()
}
beforeEach(() => {
    saved = null
    root = document.body.appendChild(document.createElement('div'))
    accounts = shallowReactive({ found: { userId: 'pablo', choices: [] }, accountFor: () => accounts.found, chooseAccount: vi.fn(async (note, userId) => { accounts.found = { userId, choices: [] }; return true }) })
})
afterEach(() => { app.unmount(); root.remove() })

describe('an entry shows whose task it is', () => {
    it('with the picture of the account', async () => {
        await mount()
        expect([avatars(), root.querySelector('.who')]).toEqual([['pablo'], null])
    })
    it('asks if two people have the name, with what they do or their account', async () => {
        accounts.found = TWO
        await mount({ id: 'a1' }, { isSuggestion: true })
        expect(avatars()).toEqual([])
        expect(flat(root.querySelector('.who'))).toMatch(/^Which Pablo Moser is meant\? ?Pablo Moser, ?Technik ?Pablo Moser, ?pablo2 ?Only the name$/)
        button('pablo2').focus()
        button('pablo2').click()
        await settle()
        expect(accounts.chooseAccount).toHaveBeenCalledWith(props.note, 'pablo2')
        expect([avatars(), root.querySelectorAll('.who button').length]).toEqual([['pablo2'], 0])
        // Whoever works without a mouse goes on with this entry
        expect(flat(document.activeElement)).toBe('Accept')
    })
    it('"for you" only stands there if nobody else can be meant', async () => {
        await mount({ person: 'Mia' })
        accounts.found = { userId: null, choices: [] }
        await settle()
        expect(root.querySelector('.for-you')).not.toBeNull()
        accounts.found = { userId: null, choices: [{ name: 'Mia', userId: 'mia' }, { name: 'Mia', userId: 'mia2' }] }
        await settle()
        expect(root.querySelector('.for-you')).toBeNull()
        accounts.found = { userId: 'mia2', choices: [] }
        await settle()
        expect(root.querySelector('.for-you')).toBeNull()
        accounts.found = { userId: 'mia', choices: [] }
        await settle()
        expect(root.querySelector('.for-you')).not.toBeNull()
    })
    it('goes on asking if it did not work', async () => {
        accounts.found = TWO
        accounts.chooseAccount = vi.fn(async () => false)
        await mount()
        button('Technik').click()
        await settle()
        expect(root.querySelectorAll('.who button')).toHaveLength(3)
    })
    it('nobody is asked who may only read', async () => {
        accounts.found = TWO
        await mount({}, { isReadonly: true })
        expect(root.querySelector('.who')).toBeNull()
    })
})

describe('its form', () => {
    const submit = async () => { root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true })); await settle() }
    it('keeps the account with other words', async () => {
        await mount({ userId: 'pablo' }, { isEditing: true, people: [{ name: 'Pablo Moser', user: { id: 'pablo' } }] })
        const field = root.querySelector('textarea')
        field.value = 'Plan schicken'
        field.dispatchEvent(new Event('input'))
        await submit()
        expect(saved).toEqual({ kind: 'task', text: 'Plan schicken', person: 'Pablo Moser', userId: 'pablo', at: 21 })
    })
    it('drops it with another name in the words, or as a decision', async () => {
        await mount({ userId: 'pablo' }, { isEditing: true, people: [{ name: 'Pablo Moser', user: { id: 'pablo' } }, { name: 'Eva Berger', user: { id: 'eva' } }] })
        const field = root.querySelector('textarea')
        field.value = 'Eva Berger: Plan schicken'
        field.dispatchEvent(new Event('input'))
        await submit()
        expect(saved).toEqual({ kind: 'task', text: 'Plan schicken', person: 'Eva Berger', at: 21 })
        root.querySelector('input[value=decision]').click()
        await settle()
        await submit()
        expect(saved.userId).toBeUndefined()
    })
})
