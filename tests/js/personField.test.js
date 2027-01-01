import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => fallback }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'mia', displayName: 'Mia Ich' }) }))
const http = vi.hoisted(() => ({ post: null }))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return { NcAvatar: { props: ['user'], render() { return h('img', { 'data-user': this.user }) } } }
})

import PersonField from '../../src/components/PersonField.vue'

const PEOPLE = [
    { key: 'guests/Anna Berger', name: 'Anna Berger', user: null },
    { key: 'users/jonas', name: 'Jonas Wolf', user: { id: 'jonas', displayName: 'Jonas Wolf' } },
    { key: 'guests/Anna Berger', name: 'Anna Berger', user: null }, // joined twice
]
const CONTACTS = [{ fullName: 'Lena Huber', isUser: true, uid: 'lena', emailAddresses: [] }, { fullName: 'Extern', isUser: false, emailAddresses: ['x@example.org'] }]
let app, root, value, account, people, isReadonly, outside
const flat = (element) => element.textContent.replace(/\s+/g, ' ').trim()
const field = () => root.querySelector('[role=combobox]')
const list = () => root.querySelector('[role=listbox]')
const options = () => [...root.querySelectorAll('[role=option]')]
const names = () => options().map(option => flat(option.querySelector('.person-field__name')))
/** As a screen reader finds it */
const highlighted = () => {
    const id = field().getAttribute('aria-activedescendant')
    return id ? flat(document.getElementById(id).querySelector('.person-field__name')) : null
}
const settle = async () => { await new Promise(resolve => setTimeout(resolve)); await nextTick() }
const press = async (key, more = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more })
    field().dispatchEvent(event)
    await nextTick()
    return event
}
const type = async (text) => { field().value = text; field().dispatchEvent(new Event('input')); await nextTick() }
const open = async () => { field().focus(); await settle() }

beforeEach(async () => {
    // In a browser both are the same clock
    vi.spyOn(performance, 'now').mockImplementation(() => new Event('now').timeStamp)
    http.post = vi.fn(async () => ({ data: { contacts: CONTACTS } }))
    value = ref('Anna Berger')
    account = ref(null)
    people = ref(PEOPLE)
    isReadonly = ref(false)
    outside = vi.fn()
    root = document.body.appendChild(document.createElement('div'))
    root.addEventListener('keydown', outside)
    app = createApp({ render: () => [h(PersonField, { label: 'Who', people: people.value, account: account.value, 'onUpdate:account': (id) => { account.value = id }, isReadonly: isReadonly.value, modelValue: value.value, 'onUpdate:modelValue': (name) => { value.value = name } }), h('button', { id: 'next' })] })
    app.mount(root)
    await nextTick()
})
afterEach(() => {
    app.unmount()
    root.remove()
    vi.restoreAllMocks()
})

describe('what screen readers get', () => {
    it('the name of the field, who it is, and that there is a list', async () => {
        expect(field().labels[0].textContent).toBe('Who')
        expect(field().value).toBe('Anna Berger')
        expect([field().getAttribute('aria-expanded'), field().getAttribute('aria-autocomplete'), list()]).toEqual(['false', 'list', null])
        await open()
        expect(field().getAttribute('aria-expanded')).toBe('true')
        expect(field().getAttribute('aria-controls')).toBe(list().id)
        expect(list().getAttribute('aria-label')).toBe('Who')
        expect([...list().querySelectorAll('[role=group]')].map(group => group.getAttribute('aria-label'))).toEqual(['In this conversation', 'Contacts'])
    })

    it('who is highlighted, and only that one is selected', async () => {
        await open()
        expect(highlighted()).toBeNull()
        await press('ArrowDown')
        expect(highlighted()).toBe('Mia Ich')
        expect(options().filter(option => option.getAttribute('aria-selected') === 'true')).toHaveLength(1)
    })

    it('nothing in the list is a stop for Tab, and neither is the button that empties the field', async () => {
        await open()
        expect([...root.querySelectorAll('button, [role=listbox], [role=option]')].filter(element => element.id !== 'next' && element.tabIndex >= 0)).toEqual([])
    })
})

it('opens as soon as it has the focus, with everybody: the user first, then the call, then the contacts', async () => {
    await open()
    expect(names()).toEqual(['Mia Ich', 'Anna Berger', 'Jonas Wolf', 'Lena Huber', 'Extern'])
    // The next letter takes the place of the name
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 'Anna Berger'.length])
})

describe('Tab', () => {
    it('changes nothing if nobody has done anything', async () => {
        await open()
        const event = await press('Tab')
        expect([value.value, field().value, list(), event.defaultPrevented]).toEqual(['Anna Berger', 'Anna Berger', null, false])
    })

    it('takes whoever was found, and closes the list', async () => {
        await open()
        await type('jon')
        expect(highlighted()).toBe('Jonas Wolf')
        await press('Tab')
        expect([value.value, field().value, list()]).toEqual(['Jonas Wolf', 'Jonas Wolf', null])
    })

    it.each([['ArrowDown', 'Mia Ich'], ['ArrowUp', 'Extern']])('takes whoever was chosen with %s', async (key, name) => {
        await open()
        await press(key)
        await press('Tab', { shiftKey: true })
        expect(value.value).toBe(name)
    })

    it('takes a name nobody knows', async () => {
        await open()
        await type('Frau Maier')
        expect(highlighted()).toBe('“Frau Maier”')
        await press('Tab')
        expect(value.value).toBe('Frau Maier')
    })
})

describe('whoever is highlighted while somebody types', () => {
    it('begins like that, with the first name or the last', async () => {
        await open()
        for (const [typed, name] of [['wolf', 'Jonas Wolf'], ['anna b', 'Anna Berger'], ['LENA', 'Lena Huber']]) {
            await type(typed)
            expect(highlighted()).toBe(name)
        }
    })

    it('is nobody who only has these letters somewhere: “er” is not Anna Berger, but she can be chosen', async () => {
        await open()
        await type('er')
        expect(names()).toEqual(['“er”', 'Anna Berger', 'Lena Huber', 'Extern'])
        expect(highlighted()).toBe('“er”')
        await press('ArrowDown')
        expect(highlighted()).toBe('Anna Berger')
    })

    it('gives way to the very same name, and to what was typed: only “Anna”, not Anna Berger', async () => {
        await open()
        await type('Anna')
        expect(highlighted()).toBe('Anna Berger')
        await press('ArrowUp')
        expect(highlighted()).toBe('“Anna”')
        await press('Enter')
        expect(value.value).toBe('Anna')
    })

    describe('and the server finds somebody a moment later', () => {
        beforeEach(async () => {
            await open()
            http.post = vi.fn(async () => ({ data: { contacts: [{ fullName: 'Omar Haddad', isUser: true, uid: 'omar', emailAddresses: [] }] } }))
            await type('Omar')
            expect(highlighted()).toBe('“Omar”')
        })
        const hear = () => vi.waitFor(() => expect(names()).toEqual(['“Omar”', 'Omar Haddad']))

        it('is that person, and taken with Tab', async () => {
            await hear()
            expect(highlighted()).toBe('Omar Haddad')
            await new Promise(resolve => setTimeout(resolve, 420))
            await press('Tab')
            expect(value.value).toBe('Omar Haddad')
        })

        it('is not taken by a key that was on its way already: nobody could see it before', async () => {
            await hear()
            await press('Enter')
            expect(value.value).toBe('Omar')
        })

        it('nor by a key right behind one more letter', async () => {
            await hear()
            await type('Omar H')
            expect(highlighted()).toBe('Omar Haddad')
            await press('Enter')
            expect(value.value).toBe('Omar H')
        })

        it('nor if they only stood in the list, and one more letter has highlighted them', async () => {
            await type('mar')
            await vi.waitFor(() => expect(names()).toEqual(['“mar”', 'Omar Haddad']))
            expect(highlighted()).toBe('“mar”')
            await type('Oma')
            expect(highlighted()).toBe('Omar Haddad')
            await press('Tab')
            expect(value.value).toBe('Oma')
        })

        it('is taken at once if they have stood there long enough, whatever is typed', async () => {
            await hear()
            await new Promise(resolve => setTimeout(resolve, 420))
            await type('Omar H')
            await press('Enter')
            expect(value.value).toBe('Omar Haddad')
        })

        it('can be chosen with the arrows at once: that is no accident', async () => {
            await hear()
            await press('ArrowUp')
            await press('ArrowDown')
            await press('Enter')
            expect(value.value).toBe('Omar Haddad')
        })

        it('stays what somebody has chosen with the arrows', async () => {
            await type('Omar')
            await press('ArrowUp')
            await hear()
            await new Promise(resolve => setTimeout(resolve, 420))
            expect(highlighted()).toBe('“Omar”')
        })
    })

    it('is never somebody else after an answer: contacts without an account are only numbered', async () => {
        await open()
        await type('ext')
        expect(highlighted()).toBe('Extern')
        http.post = vi.fn(async () => ({ data: { contacts: [{ fullName: 'Text AG', isUser: false, emailAddresses: [] }, { fullName: 'Somebody', isUser: false, emailAddresses: ['next@example.org'] }] } }))
        await vi.waitFor(() => expect(names()).toContain('Text AG'))
        expect(highlighted()).toBe('“ext”')
    })
})

describe('Enter', () => {
    it('takes the highlighted person and goes on to the form around it, which saves', async () => {
        await open()
        await type('jon')
        const event = await press('Enter')
        expect([value.value, list(), event.defaultPrevented, outside.mock.calls.length]).toEqual(['Jonas Wolf', null, false, 1])
    })

    it('takes nobody whom nobody has typed or chosen', async () => {
        value.value = ''
        await nextTick()
        await open()
        await press('Enter')
        expect(value.value).toBe('')
    })

    it.each([{ isComposing: true }, { keyCode: 229 }])('leaves a character alone that is still being composed: %o', async (state) => {
        await open()
        await type('jon')
        for (const key of ['Enter', 'Tab', 'ArrowDown', 'Escape']) await press(key, state)
        expect([value.value, highlighted()]).toEqual(['Anna Berger', 'Jonas Wolf'])
    })
})

describe('Escape', () => {
    it('closes only the list, and what was typed stays', async () => {
        await open()
        await type('Jon')
        outside.mockClear()
        await press('Escape')
        expect([list(), field().value, value.value, outside.mock.calls.length]).toEqual([null, 'Jon', 'Anna Berger', 0])
        // Nobody is highlighted any more, so it is what stands there
        await press('Tab')
        expect(value.value).toBe('Jon')
    })

    it('forgets whoever was only gone through with the arrows', async () => {
        await open()
        await press('ArrowDown')
        await press('Escape')
        await press('Tab')
        expect(value.value).toBe('Anna Berger')
    })

    it('is left to the form around it once the list is closed. An arrow or a letter opens it again.', async () => {
        await open()
        await press('Escape')
        outside.mockClear()
        await press('Escape')
        expect(outside).toHaveBeenCalledOnce()
        await press('ArrowDown')
        expect(list()).toBeTruthy()
        await press('Escape')
        await type('J')
        expect(names()).toContain('Jonas Wolf')
    })
})

describe('with the mouse', () => {
    it('a click opens the list, also the second one, and never closes it at once', async () => {
        for (let i = 0; i < 2; i++) {
            field().dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
            field().focus()
            field().click()
            await settle()
            expect(list()).toBeTruthy()
        }
    })

    it('a click on a name takes it, and the cursor stays in the field', async () => {
        await open()
        const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
        options()[3].dispatchEvent(event)
        expect(event.defaultPrevented).toBe(true)
        options()[3].click()
        await settle()
        expect([value.value, list(), document.activeElement === field()]).toEqual(['Lena Huber', null, true])
    })

    it('whoever types a name and clicks elsewhere has meant it', async () => {
        await open()
        await type('Omar')
        root.querySelector('#next').focus()
        await settle()
        expect([value.value, list()]).toEqual(['Omar', null])
    })

    it('going to another window is no choice', async () => {
        await open()
        await type('Omar')
        field().dispatchEvent(new FocusEvent('blur')) // it still is the active element
        await settle()
        expect([value.value, field().value]).toEqual(['Anna Berger', 'Omar'])
    })

    it('can be emptied, without a list in the way', async () => {
        const remove = root.querySelector('[aria-label="Remove Anna Berger"]')
        expect(remove.title).toBe('Remove Anna Berger')
        remove.click()
        await settle()
        expect([value.value, field().value, list(), document.activeElement === field()]).toEqual(['', '', null, true])
        expect(root.querySelector('[aria-label^=Remove]')).toBeNull()
    })
})

it('can be emptied with the keyboard as well, and says so before', async () => {
    await open()
    await type('')
    expect(highlighted()).toBe('Nobody')
    await press('Tab')
    expect(value.value).toBe('')
})

it('leaves out at once who does not match, not only when the server has answered', async () => {
    await open()
    http.post = vi.fn(() => new Promise(() => {}))
    await type('EXAMPLE') // contacts are also found by their address
    expect(names()).toEqual(['“EXAMPLE”', 'Extern'])
})

it('changes nothing while it is saved', async () => {
    isReadonly.value = true
    await nextTick()
    await open()
    await press('ArrowDown')
    expect([list(), field().readOnly, root.querySelector('[aria-label^=Remove]')]).toEqual([null, true, null])
})

describe('the account of whoever is chosen', () => {
    const twins = [...PEOPLE, { key: 'users/jonas2', name: 'Jonas Wolf', user: { id: 'jonas2', displayName: 'Jonas Wolf' } }]
    const pick = async (test) => { options().find(test).click(); await settle() }

    it('comes with the name, and goes with another one', async () => {
        await open()
        await pick(option => flat(option).includes('Jonas Wolf'))
        expect([value.value, account.value]).toEqual(['Jonas Wolf', 'jonas'])
        await type('Frau Huber')
        await press('Enter')
        expect([value.value, account.value]).toEqual(['Frau Huber', null])
    })
    it('two people with the same name can be told apart, and nobody is highlighted for the other one', async () => {
        people.value = twins
        await open()
        await type('jonas')
        expect(highlighted()).toBe('“jonas”')
        await pick(option => flat(option).includes('jonas2'))
        expect([value.value, account.value]).toEqual(['Jonas Wolf', 'jonas2'])
        // The other one, although the name stays the same
        field().click()
        await settle()
        await pick(option => flat(option).endsWith('jonas'))
        expect([value.value, account.value]).toEqual(['Jonas Wolf', 'jonas'])
    })
    it('Tab through the form changes nothing', async () => {
        people.value = twins
        Object.assign(value, { value: 'Jonas Wolf' })
        account.value = 'jonas2'
        await nextTick()
        await open()
        await press('Tab')
        expect([value.value, account.value]).toEqual(['Jonas Wolf', 'jonas2'])
    })
})
