import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateUrl: path => path }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => fallback }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'mia', displayName: 'Mia Ich' }) }))
const http = vi.hoisted(() => ({ post: null }))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return {
        NcAvatar: { props: ['user', 'displayName'], render() { return h('img', { 'data-user': this.user }) } },
        NcButton: (props, { slots, attrs }) => h('button', { type: 'button', ...attrs }, Object.values(slots).map(slot => slot())),
        NcPopover: {
            props: ['shown'],
            emits: ['update:shown'],
            render() { return h('div', [h('div', { onClick: () => this.$emit('update:shown', !this.shown) }, this.$slots.trigger()), this.shown ? this.$slots.default() : null]) },
        },
    }
})

import PersonField from '../../src/components/PersonField.vue'

const PEOPLE = [
    { key: 'guests/Anna Berger', name: 'Anna Berger', user: null },
    { key: 'users/jonas', name: 'Jonas Wolf', user: { id: 'jonas', displayName: 'Jonas Wolf' } },
    { key: 'guests/Anna Berger', name: 'Anna Berger', user: null }, // joined twice
]
let app
let root
let value
let isReadonly
const flat = (element) => element.textContent.replace(/\s+/g, ' ').trim()
const field = () => root.querySelector('.person-field__button')
const choices = () => [...root.querySelectorAll('.person-form li button')]
const settle = () => new Promise(resolve => setTimeout(resolve))
const open = async () => { field().click(); await settle() }

beforeEach(async () => {
    http.post = vi.fn(async () => ({ data: { contacts: [{ fullName: 'Lena Huber', isUser: true, uid: 'lena', emailAddresses: [] }, { fullName: 'Extern', isUser: false, emailAddresses: ['x@example.org'] }] } }))
    value = ref('Anna Berger')
    isReadonly = ref(false)
    root = document.body.appendChild(document.createElement('div'))
    app = createApp({ render: () => h(PersonField, { label: 'Who', people: PEOPLE, isReadonly: isReadonly.value, modelValue: value.value, 'onUpdate:modelValue': (name) => { value.value = name } }) })
    app.mount(root)
    await nextTick()
})
afterEach(() => {
    app.unmount()
    root.remove()
})

it('shows who it is, for screen readers together with the label', () => {
    expect(flat(field())).toContain('Anna Berger')
    const label = field().getAttribute('aria-labelledby').split(' ').map(id => flat(document.getElementById(id))).join(' ')
    expect(label).toBe('Who Anna Berger')
})

it('offers everybody in the call and the contacts, whoever is chosen now', async () => {
    await open()
    expect(choices().map(button => flat(button.querySelector('span:last-child')))).toEqual(['Anna Berger', 'Jonas Wolf', 'Mia Ich You', 'Lena Huber', 'Extern x@example.org'])
    choices()[3].click()
    await settle()
    expect(value.value).toBe('Lena Huber')
    expect(root.querySelector('.person-form')).toBeNull()
    expect(document.activeElement).toBe(field())
})

it('leaves out at once who does not match, not only when the server has answered: otherwise everything moves before the click', async () => {
    await open()
    let answer
    http.post = vi.fn(() => new Promise((resolve) => { answer = resolve }))
    const input = root.querySelector('.person-form input')
    input.value = 'Jon'
    input.dispatchEvent(new Event('input'))
    await nextTick()
    const names = () => choices().map(button => flat(button.querySelector('span:last-child')))
    expect(names()).toEqual(['Jonas Wolf'])
    // Contacts are also found by their address
    input.value = 'EXAMPLE'
    input.dispatchEvent(new Event('input'))
    await nextTick()
    expect(names()).toEqual(['Extern x@example.org'])
    // The room for the list stays, also without anybody in it
    input.value = 'Xaver'
    input.dispatchEvent(new Event('input'))
    await nextTick()
    expect(names()).toEqual([])
    expect(root.querySelector('.person-form__groups')).toBeTruthy()
    await new Promise(resolve => setTimeout(resolve, 260))
    answer({ data: { contacts: [{ fullName: 'Xaver Moser', isUser: false, emailAddresses: [] }] } })
    await settle()
    expect(names()).toEqual(['Xaver Moser'])
})

it('accepts any other name', async () => {
    await open()
    const input = root.querySelector('.person-form input')
    input.value = 'Frau Maier vom Betriebsrat'
    input.dispatchEvent(new Event('input'))
    root.querySelector('.person-form').dispatchEvent(new Event('submit', { cancelable: true }))
    await settle()
    expect(value.value).toBe('Frau Maier vom Betriebsrat')
})

it('loses no letter of somebody who types fast, until the form is there', async () => {
    const type = async (...keys) => { for (const key of keys) { field().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await nextTick() } }
    await type('J', 'o')
    await type('n', 'a')
    await settle()
    expect(root.querySelector('.person-form input').value).toBe('Jona')
    expect(flat(choices()[0])).toContain('Jonas Wolf')
    expect(choices()[0].textContent).not.toContain('Anna')
})

it('opens for whoever just begins to type, with that letter', async () => {
    const type = async (key, more = {}) => { field().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })); await settle() }
    for (const [key, more] of [['Tab'], ['Shift'], [' '], ['m', { ctrlKey: true }]]) {
        await type(key, more)
        expect(root.querySelector('.person-form')).toBeNull()
    }
    await type('J')
    expect(root.querySelector('.person-form input').value).toBe('J')
    expect(choices().every(name => /j/i.test(name))).toBe(true)
})

it('keeps these letters from Talk, where they switch the microphone or raise the hand', async () => {
    const heard = vi.fn()
    window.addEventListener('keydown', heard)
    const type = async (key, more = {}) => { field().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })); await settle() }
    for (const key of 'Mir') await type(key)
    expect(heard).not.toHaveBeenCalled()
    // Everything else goes on as usual
    await type('m', { ctrlKey: true })
    expect(heard).toHaveBeenCalledOnce()
    window.removeEventListener('keydown', heard)
})

it('can stay empty', async () => {
    const remove = () => [...root.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === 'Remove Anna Berger')
    // Screen readers read the title as well: "Remove Anna Berger, Nobody" sounded like two people
    expect(remove().title).toBe('Remove Anna Berger')
    remove().click()
    await settle()
    expect(value.value).toBe('')
    expect(flat(field())).toBe('Choose a person')
    expect(remove()).toBeUndefined()
    expect(document.activeElement).toBe(field())
    await open()
    expect(choices()).toHaveLength(5)
})

it('changes nothing if somebody changes their mind, or while it is saved', async () => {
    await open()
    const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
    const outside = vi.fn()
    root.addEventListener('keydown', outside)
    root.querySelector('.person-form').dispatchEvent(event)
    await settle()
    expect(outside).not.toHaveBeenCalled() // it would close the form around it
    expect(value.value).toBe('Anna Berger')
    expect(document.activeElement).toBe(field())
    isReadonly.value = true
    await nextTick()
    await open()
    expect(root.querySelector('.person-form')).toBeNull()
})
