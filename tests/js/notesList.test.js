import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
const user = vi.hoisted(() => ({ current: null }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => user.current }))
vi.mock('@nextcloud/axios', () => ({ default: { post: async () => ({ data: { contacts: [] } }) } }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const element = (tag, defaults) => (props, { slots, attrs }) => h(tag, { ...defaults, ...attrs }, Object.values(slots).map(slot => slot()))
    return { NcAvatar: element('i'), NcButton: element('button', { type: 'button' }), NcLoadingIcon: element('progress'), NcNoteCard: element('div'), NcPopover: { props: ['shown'], emits: ['update:shown'], render() { return h('div', [h('div', { onClick: () => this.$emit('update:shown', !this.shown) }, this.$slots.trigger()), this.shown ? this.$slots.default() : null]) } } }
})

import NotesList from '../../src/components/NotesList.vue'

const START = { kind: 'decision', text: 'Start im März', person: '', at: 10 }
const OFFERS = { kind: 'task', text: 'zwei Angebote einholen', person: 'Miriam Kaya', at: 20 }
const BUDGET = { kind: 'point', text: 'Das Budget reicht', person: '', at: 30 }

let app
let root
let known
let events
let amend
let drafts // what is still to be saved, as the list tells it
let writing // what others get to know about an open form
async function show(more = {}) {
    known = shallowReactive({ notes: [START, OFFERS, BUDGET], sent: [], outdated: [], underWay: [], hasFailed: false, unsaved: null, openCount: null, lost: null, ...more })
    events = []
    drafts = []
    amend = vi.fn(async () => true)
    root = document.body.appendChild(document.createElement('div'))
    app = createApp({
        render: () => {
            const { notes, lost, sent, outdated, underWay, hasFailed, unsaved, openCount, others } = known
            return h(NotesList, {
                notes,
                lost,
                chatState: note => sent.includes(note) ? 'sent' : outdated.includes(note) ? 'outdated' : null,
                isUnderWay: note => underWay.includes(note),
                hasFailed,
                unsaved,
                openCount,
                onReview: () => events.push('review'),
                'onUpdate:unsaved': (draft) => { drafts.push(draft) },
                people: ['Miriam Kaya', 'Jonas Wolf'].map(name => ({ key: name, name, user: null })),
                day: new Date(2026, 11, 14),
                amend: (...args) => amend(...args),
                onPost: (...args) => events.push(args),
                onEdit: () => events.push('edit'),
                others: others ?? null,
                waiting: known.waiting ?? null,
                onWriting: (about) => { writing = about },
                ...(known.later && { later: known.later }),
            })
        },
    })
    app.mount(root)
    await nextTick()
}
const settle = () => new Promise(resolve => setTimeout(resolve))
const change = async (more) => { Object.assign(known, more); await nextTick(); await nextTick() }
const flat = (element) => element.textContent.replace(/\s+/g, ' ').trim()
const message = () => flat(root.querySelector('[role=status]'))
const lines = () => [...root.querySelectorAll('h4, h5, li')].map(flat)
const button = (label) => [...root.querySelectorAll('button')].find(b => flat(b) === label || b.getAttribute('aria-label') === label)
const press = async (label) => { button(label).focus(); button(label).click(); await nextTick(); await nextTick() }
const field = (label) => document.getElementById([...root.querySelectorAll('label')].find(l => l.htmlFor && flat(l) === label).htmlFor)
const chooseKind = async (name) => { [...root.querySelectorAll('form fieldset label')].find(l => flat(l) === name).click(); await nextTick() }
const fill = async (label, value) => { field(label).value = value; field(label).dispatchEvent(new Event('input')); await nextTick() }
/** As somebody does it: open the field, then click the name */
const choosePerson = async (name) => {
    root.querySelector('.person-field input').click()
    await nextTick()
    ;[...root.querySelectorAll('.person-field [role=option]')].find(option => option.textContent.includes(name)).click()
    await nextTick()
}
const person = () => root.querySelector('.person-field input').value
const submit = async () => { root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true })); await nextTick() }

beforeEach(() => show())
afterEach(() => {
    app.unmount()
    root.remove()
})

it('lists everything that was written down, and tells what is missing in the chat', async () => {
    expect(message()).toBe('Some entries are not in the chat yet.')
    expect(lines()).toEqual(['Overview', 'Decisions', 'Start im März', 'Tasks', 'Miriam Kaya: zwei Angebote einholen', 'Notes', 'Das Budget reicht'])
    app.unmount()
    await show({ sent: [START], outdated: [BUDGET] })
    expect(message()).toBe('One entry is not in the chat yet.')
    expect(lines()).toEqual(['Overview', 'Decisions', 'Start im März in the chat', 'Tasks', 'Miriam Kaya: zwei Angebote einholen', 'Notes', 'Das Budget reicht · older version in the chat'])
    expect(button('Post in the chat: Start im März')).toBeUndefined()
    expect(button('Post in the chat: Das Budget reicht')).toBeTruthy()
    expect(button('Post in the chat (1)')).toBeTruthy()
})

it('stays complete if everything is in the chat', async () => {
    app.unmount()
    await show({ sent: [START, OFFERS, BUDGET] })
    expect(message()).toBe('Everything is in the chat.')
    expect(lines()).toHaveLength(7)
    expect([START, OFFERS, BUDGET].every(({ text }) => button(`Change: ${text}`))).toBe(true)
    expect(button('Post in the chat (1)')).toBeUndefined()
})

it('marks one\'s own tasks, apart from what is said about the chat', async () => {
    app.unmount()
    user.current = { uid: 'miriam', displayName: 'Miriam Kaya' }
    await show({ outdated: [OFFERS] })
    user.current = null
    expect(lines()).toContain('Miriam Kaya: zwei Angebote einholen for you · older version in the chat')
})

it('does not claim that everything is there if the chat has older words', async () => {
    app.unmount()
    await show({ sent: [START, OFFERS], outdated: [BUDGET] })
    expect(message()).toBe('Everything is in the chat, some of it in an older version.')
})

it('lets people choose one of them, or take all', async () => {
    button('Post in the chat: zwei Angebote einholen').click()
    expect(button('Post all in the chat (3)').title).toBe('In a single message')
    button('Post all in the chat (3)').click()
    expect(events).toEqual([[[OFFERS]], []])
})

it('shows with a symbol what is in the chat, so that nothing moves', async () => {
    await change({ sent: [START] })
    const mark = root.querySelector('li [title="in the chat"]')
    expect(mark.querySelector('.check-icon')).toBeTruthy()
    expect(mark.querySelector('.hidden-visually').textContent).toBe('in the chat')
})

it('leaves a note in its place once it is in the chat', async () => {
    await change({ sent: [START] })
    // Nobody presses the wrong button because the next one has moved up
    expect(lines().slice(1, 5)).toEqual(['Decisions', 'Start im März in the chat', 'Tasks', 'Miriam Kaya: zwei Angebote einholen'])
    expect(button('Post in the chat: Start im März')).toBeUndefined()
    expect(button('Post all in the chat (2)')).toBeTruthy()
    await change({ sent: [START, OFFERS] })
    expect(message()).toBe('One entry is not in the chat yet.')
    expect(button('Post in the chat (1)')).toBeTruthy()
    await change({ sent: [START, OFFERS, BUDGET] })
    expect(message()).toBe('Everything is in the chat.')
    expect(lines()).toHaveLength(7)
    expect([...root.querySelectorAll('button')].filter(b => /chat/.test(b.getAttribute('aria-label') ?? flat(b)))).toEqual([])
})

it('shows what is on its way, and counts it until it has arrived', async () => {
    await change({ underWay: [START], sent: [START] })
    const [first, second] = [START, OFFERS].map(({ text }) => button(`Post in the chat: ${text}`))
    expect(first.getAttribute('aria-busy')).toBe('true')
    expect(first.querySelector('progress')).toBeTruthy()
    expect(first.disabled).toBe(false) // that would take the focus away
    expect(second.getAttribute('aria-busy')).toBe('false')
    expect(second.querySelector('progress')).toBeNull()
    expect(button('Post all in the chat (3)').querySelector('progress')).toBeNull()
    await change({ underWay: [START, OFFERS, BUDGET] })
    expect(button('Post all in the chat (3)').querySelector('progress')).toBeTruthy()
    expect(message()).toBe('Some entries are not in the chat yet.')
})

it('follows what others do in the document', async () => {
    const offers = { ...OFFERS, text: 'drei Angebote einholen' }
    const later = { ...BUDGET, text: 'Die Schulung fehlt noch', at: 50 }
    await change({ notes: [offers, BUDGET, later], sent: [offers] })
    expect(lines().slice(1)).toEqual(['Tasks', 'Miriam Kaya: drei Angebote einholen in the chat', 'Notes', 'Das Budget reicht', 'Die Schulung fehlt noch'])
    // Changed after it was posted
    await change({ sent: [], outdated: [offers] })
    expect(lines()[2]).toBe('Miriam Kaya: drei Angebote einholen · older version in the chat')
    expect(button('Post in the chat: drei Angebote einholen')).toBeTruthy()
    expect(button('Post all in the chat (2)')).toBeTruthy()
})

it('says if a message could not be sent', async () => {
    expect(root.querySelector('[role=alert]')).toBeNull()
    await change({ hasFailed: true })
    expect(root.querySelector('[role=alert]').textContent).toBe('The message could not be sent.')
})

it('keeps the focus where the button was', async () => {
    button('Post in the chat: Start im März').focus()
    await change({ sent: [START] })
    expect(flat(document.activeElement)).toBe('Start im März in the chat')
    button('Post all in the chat (2)').focus()
    await change({ sent: [START, OFFERS] })
    expect(document.activeElement).toBe(button('Post in the chat (1)'))
    const add = root.querySelector('.kinds')
    await press('Post in the chat (1)')
    await change({ sent: [START, OFFERS, BUDGET] })
    expect(document.activeElement.textContent).toBe('Everything is in the chat.')
    // Not at the beginning of the list: whoever goes on with Tab is where they were
    expect(document.activeElement.nextElementSibling).toBe(add)
})

it('takes the focus along if somebody else has put the note under another heading', async () => {
    button('Change: Start im März').focus()
    await change({ notes: [OFFERS, BUDGET, { ...START, kind: 'point' }] })
    expect(lines().slice(1)).toEqual(['Tasks', 'Miriam Kaya: zwei Angebote einholen', 'Notes', 'Das Budget reicht', 'Start im März'])
    expect(flat(document.activeElement)).toBe('Start im März')
})

it('stays near a note that was deleted, and does not scroll to the beginning for that', async () => {
    const focused = vi.spyOn(HTMLElement.prototype, 'focus')
    button('Change: zwei Angebote einholen').focus()
    focused.mockClear()
    await change({ notes: [START, BUDGET] })
    expect(document.activeElement.textContent).toContain('Das Budget reicht')
    button('Change: Das Budget reicht').focus()
    await change({ notes: [START] }) // the last one
    expect(document.activeElement.textContent).toContain('Start im März')
    expect(focused.mock.calls.filter(([options]) => options).every(([{ preventScroll }]) => preventScroll)).toBe(true)
    expect(focused.mock.calls.filter(([options]) => options)).toHaveLength(2)
    focused.mockRestore()
})

it('goes back to the message if somebody has deleted all of them', async () => {
    button('Post in the chat: Start im März').focus()
    await change({ notes: [] })
    expect(document.activeElement.textContent).toBe('All entries were removed.')
})

it('does not take the focus away from somebody who writes in the chat', async () => {
    const chat = document.body.appendChild(document.createElement('input'))
    chat.focus()
    await change({ sent: [START, OFFERS, BUDGET] })
    expect(document.activeElement).toBe(chat)
    chat.remove()
})

describe('somebody corrects a note', () => {
    const CHANGED = { ...OFFERS, text: 'drei Angebote einholen', person: 'Jonas Wolf' }
    /** What the others do, or what was typed, stands in the document */
    const replace = (note, changed) => change({ notes: known.notes.flatMap(other => other === note ? changed ?? [] : [other]) })

    it('in the same form as during the call, which stays until it has worked', async () => {
        let done
        amend = vi.fn(() => new Promise(resolve => { done = resolve }))
        await press('Change: zwei Angebote einholen')
        expect(events).toEqual(['edit'])
        expect(person()).toContain('Miriam Kaya')
        expect(field('Task').value).toBe('zwei Angebote einholen')
        expect(document.activeElement).toBe(field('Task'))
        await fill('Task', CHANGED.text)
        await choosePerson(CHANGED.person)
        await submit()
        await submit() // too quickly
        expect(amend).toHaveBeenCalledExactlyOnceWith(OFFERS, CHANGED)
        // It takes some seconds, and whoever does not see the page went on before it was done
        expect(root.querySelector('form [role=status]').textContent).toBe('Saving …')
        expect(root.querySelector('form [role=status]').className).toBe('note__news')
        expect(field('Task').readOnly).toBe(true)
        await press('Cancel') // too late
        await replace(OFFERS, CHANGED)
        expect(field('Task').value).toBe(CHANGED.text)
        done(true)
        await settle()
        expect(root.querySelector('form')).toBeNull()
        expect(lines().slice(3, 5)).toEqual(['Tasks', 'Jonas Wolf: drei Angebote einholen'])
        expect(flat(document.activeElement)).toBe('Jonas Wolf: drei Angebote einholen')
    })

    it('and loses nothing if it does not work', async () => {
        amend = vi.fn(async () => false)
        await press('Change: zwei Angebote einholen')
        await fill('Task', CHANGED.text)
        await submit()
        await settle()
        expect(field('Task').value).toBe(CHANGED.text)
        expect(field('Task').readOnly).toBe(false)
        expect(flat(root.querySelector('li [role=alert]'))).toBe('This did not work just now. Nothing was changed.')
        amend = vi.fn(async () => true)
        await submit()
        await settle()
        expect(root.querySelector('form')).toBeNull()
        expect(root.querySelector('[role=alert]')).toBeNull()
    })

    it('or changes their mind', async () => {
        await press('Change: Das Budget reicht')
        await fill('Note', 'Das Budget reicht nicht')
        await press('Cancel')
        expect(amend).not.toHaveBeenCalled()
        expect(lines().at(-1)).toBe('Das Budget reicht')
        expect(flat(document.activeElement)).toBe('Das Budget reicht')
    })

    it('and what it is: the focus goes with it to its new place', async () => {
        const task = { ...START, kind: 'task', text: 'Start vorbereiten', person: 'Jonas Wolf' }
        amend = vi.fn(async () => { await replace(START, task); return true })
        await press('Change: Start im März')
        await chooseKind('Task')
        expect(person()).toBe('') // the text of the call is not at hand any more
        await choosePerson('Jonas Wolf')
        await fill('Task', 'Start vorbereiten')
        await submit()
        await settle()
        expect(amend).toHaveBeenCalledExactlyOnceWith(START, task)
        expect(lines().slice(1, 4)).toEqual(['Tasks', 'Jonas Wolf: Start vorbereiten', 'Miriam Kaya: zwei Angebote einholen'])
        expect(flat(document.activeElement)).toBe('Jonas Wolf: Start vorbereiten')
        expect(document.activeElement.tagName).toBe('LI')
    })

    it('and a new task has the date somebody has named in the call, however long that is ago', async () => {
        await change({ notes: [{ ...START, text: 'Die Einladung bis Mittwoch schicken' }] })
        await press('Change: Die Einladung bis Mittwoch schicken')
        await chooseKind('Task')
        expect([field('Task').value, field('By when (optional)').value]).toEqual(['Die Einladung schicken', '2026-12-16'])
    })

    it('and nothing typed gets lost if somebody else puts it under another heading, or removes it', async () => {
        await press('Change: Start im März')
        await fill('Decision', 'Start im April')
        const form = root.querySelector('form')
        field('Decision').focus()
        await change({ notes: [OFFERS, { ...START, kind: 'question' }, BUDGET] })
        expect(root.querySelector('form')).toBe(form)
        expect(field('Decision').value).toBe('Start im April')
        expect(document.activeElement).toBe(field('Decision'))
        // Removed, while somebody adds another one below it
        const LATER = { ...START, text: 'Die Schulung ist im März', at: 90 }
        await change({ notes: [LATER, OFFERS, { ...START, kind: 'question' }, BUDGET] })
        await change({ notes: [LATER, OFFERS, BUDGET] })
        expect(root.querySelector('form')).toBe(form)
        expect(field('Decision').value).toBe('Start im April')
        expect(document.activeElement).toBe(field('Decision'))
        await submit()
        expect(amend).toHaveBeenCalledWith(START, { ...START, text: 'Start im April' })
    })

    it('with completely different words, and it keeps its place', async () => {
        const other = { ...START, text: 'Vorerst bleibt alles beim Alten' }
        amend = vi.fn(async () => { await replace(START, other); return true })
        const [row] = root.querySelectorAll('li')
        await press('Change: Start im März')
        await fill('Decision', other.text)
        await submit()
        await settle()
        expect(root.querySelector('li')).toBe(row)
        expect(flat(row)).toBe(other.text)
        expect(document.activeElement).toBe(row)
    })

    it.each([['missing', []], ['in the chat', [START]]])('and somebody else was faster: both versions stay, each with a form of its own (%s)', async (what, sent) => {
        await change({ sent })
        const theirs = { ...START, text: 'Start im Mai' }
        const ours = { ...START, text: 'Vorerst bleibt alles beim Alten' }
        await press('Change: Start im März')
        await change({ notes: [theirs, OFFERS, BUDGET], sent: [], outdated: sent.length ? [theirs] : [] })
        await fill('Decision', ours.text)
        amend = vi.fn(async () => { await change({ notes: [theirs, ours, OFFERS, BUDGET] }); return true })
        await submit()
        await settle()
        expect(lines().slice(1, 4)).toEqual(['Decisions', sent.length ? 'Start im Mai · older version in the chat' : 'Start im Mai', ours.text])
        await press(`Change: ${ours.text}`)
        expect(root.querySelectorAll('form')).toHaveLength(1)
        expect(field('Decision').value).toBe(ours.text)
        await press('Remove')
        await settle()
        expect(amend).toHaveBeenLastCalledWith(ours, null)
    })

    it.each(['saves', 'cancels'])('and what is typed stays, even if somebody else has removed the note meanwhile (%s)', async (what) => {
        await press('Change: Start im März')
        await fill('Decision', 'Start im April')
        await change({ notes: [OFFERS, BUDGET] })
        expect(field('Decision').value).toBe('Start im April')
        expect(root.querySelectorAll('li')).toHaveLength(3)
        if (what === 'saves') {
            const april = { ...START, text: 'Start im April' }
            amend = vi.fn(async () => { await change({ notes: [april, OFFERS, BUDGET] }); return true })
            await submit()
            await settle()
            expect(amend).toHaveBeenCalledExactlyOnceWith(START, april)
            expect(lines().slice(1, 3)).toEqual(['Decisions', 'Start im April'])
        } else {
            await press('Cancel')
            expect(lines()).toEqual(['Overview', 'Tasks', 'Miriam Kaya: zwei Angebote einholen', 'Notes', 'Das Budget reicht'])
        }
        expect(root.querySelector('form')).toBeNull()
        expect(button(`Post all in the chat (${what === 'saves' ? 3 : 2})`)).toBeTruthy()
    })

    it('or removes it', async () => {
        amend = vi.fn(async (note) => { await replace(note, null); return true })
        await press('Change: Start im März')
        await press('Remove')
        await settle()
        expect(amend).toHaveBeenCalledExactlyOnceWith(START, null)
        // Nothing moves: the way back stands where the entry was
        expect(lines()).toEqual(['Overview', 'Decisions', 'Removed: Start im MärzUndo', 'Tasks', 'Miriam Kaya: zwei Angebote einholen', 'Notes', 'Das Budget reicht'])
        expect(flat(document.activeElement)).toBe('Removed: Start im MärzUndo')
        for (const { text } of [OFFERS, BUDGET]) {
            await press(`Change: ${text}`)
            await press('Remove')
            await settle()
        }
        await settle()
        // Only the last one, otherwise the list is full of what is gone
        expect(lines()).toEqual(['Overview', 'Notes', 'Removed: Das Budget reichtUndo'])
        expect(message()).toBe('All entries were removed.')
    })

    it('and gets it back if that was the wrong one', async () => {
        amend = vi.fn(async (note) => { await replace(note, null); return true })
        await press('Change: zwei Angebote einholen')
        await press('Remove')
        await settle()
        expect(lines().slice(3, 5)).toEqual(['Tasks', 'Removed: Miriam Kaya: zwei Angebote einholenUndo'])
        expect(button('Post all in the chat (2)')).toBeTruthy()
        let done
        amend = vi.fn((note, changed) => new Promise(resolve => { done = async () => { await change({ notes: [START, changed, BUDGET] }); resolve(true) } }))
        await press('Undo')
        expect(amend).toHaveBeenCalledExactlyOnceWith(null, OFFERS)
        await press('Undo') // too quickly
        expect(amend).toHaveBeenCalledTimes(1)
        await done()
        await settle()
        expect(lines().slice(3, 5)).toEqual(['Tasks', 'Miriam Kaya: zwei Angebote einholen'])
        expect(flat(document.activeElement)).toBe('Miriam Kaya: zwei Angebote einholen')
    })

    it('or is told that this did not work, and can try again', async () => {
        amend = vi.fn(async (note) => { await replace(note, null); return true })
        await press('Change: Das Budget reicht')
        await press('Remove')
        await settle()
        amend = vi.fn(async () => false)
        await press('Undo')
        await settle()
        expect(flat(root.querySelector('li [role=alert]'))).toBe('This did not work just now. Nothing was changed.')
        expect(button('Undo')).toBeTruthy()
    })

    it('and what somebody else has removed does not vanish without a word', async () => {
        await press('Post in the chat: Das Budget reicht') // and is there with the keyboard
        await change({ notes: [START, BUDGET], lost: OFFERS })
        expect(lines()).toEqual(['Overview', 'Decisions', 'Start im März', 'Tasks', 'Has just been removed: Miriam Kaya: zwei Angebote einholenUndo', 'Notes', 'Das Budget reicht'])
        expect(flat([...root.querySelectorAll('[role=status]')].at(-1))).toBe('Has just been removed: Miriam Kaya: zwei Angebote einholen')
        expect(document.activeElement.getAttribute('aria-label')).toBe('Post in the chat: Das Budget reicht')
        amend = vi.fn(async (note, changed) => { await change({ notes: [START, changed, BUDGET] }); return true })
        await press('Undo')
        await settle()
        expect(amend).toHaveBeenCalledExactlyOnceWith(null, OFFERS)
        expect(lines()).toEqual(['Overview', 'Decisions', 'Start im März', 'Tasks', 'Miriam Kaya: zwei Angebote einholen', 'Notes', 'Das Budget reicht'])
        expect(root.textContent).not.toContain('Has just been removed')
        // The same news once more: nothing is gone
        await change({ notes: [START, OFFERS, { ...BUDGET }] })
        expect(button('Undo')).toBeUndefined()
    })

    it('… but whoever has the form open for it sees that, until it is closed', async () => {
        await press('Change: zwei Angebote einholen')
        await change({ notes: [START, BUDGET], lost: OFFERS })
        expect(lines().join()).not.toContain('Has just been removed')
        expect(field('Task').value).toBe('zwei Angebote einholen')
        await press('Cancel')
        await settle()
        expect(lines()).toContain('Has just been removed: Miriam Kaya: zwei Angebote einholenUndo')
        await press('Change: Start im März')
        expect(lines().join()).not.toContain('Has just been removed')
    })

    it('… and whoever saves it has it back', async () => {
        await press('Change: zwei Angebote einholen')
        await change({ notes: [START, BUDGET], lost: OFFERS })
        await fill('Task', 'drei Angebote einholen')
        amend = vi.fn(async (note, changed) => { await change({ notes: [START, changed, BUDGET] }); return true })
        await submit()
        await settle()
        expect(lines()).toEqual(['Overview', 'Decisions', 'Start im März', 'Tasks', 'Miriam Kaya: drei Angebote einholen', 'Notes', 'Das Budget reicht'])
    })

    it('and nothing typed gets lost by opening another entry', async () => {
        await press('Change: Start im März')
        expect(button('Change: zwei Angebote einholen').disabled).toBe(false)
        await fill('Decision', 'Start im Ap')
        expect(button('Change: zwei Angebote einholen').disabled).toBe(true)
        await press('Cancel')
        expect(button('Change: zwei Angebote einholen').disabled).toBe(false)
    })

    it('and meanwhile nobody posts the old words by accident', async () => {
        await press('Change: Start im März')
        expect(button('Post all in the chat (3)')).toBeUndefined()
        expect(button('Post in the chat: zwei Angebote einholen')).toBeTruthy()
        await press('Cancel')
        expect(button('Post all in the chat (3)')).toBeTruthy()
        await change({ underWay: [START] })
        expect(button('Change: Start im März').disabled).toBe(true)
        expect(button('Change: zwei Angebote einholen').disabled).toBe(false)
    })

    it('also after it was posted', async () => {
        await change({ sent: [START] })
        expect(button('Change: Start im März')).toBeTruthy()
    })
})

describe('something was still being typed when the call ended', () => {
    const DRAFT = { kind: 'decision', text: 'Die Schulung', person: '', at: 40 }
    const buttons = () => [...root.querySelectorAll('form .note__actions button')].map(flat)

    it('others get to know what it is, but not for whom: maybe it is only half a name', async () => {
        await show({ notes: [], unsaved: { note: { ...DRAFT, kind: 'task', person: 'Omar Had' }, original: null } })
        expect(writing).toEqual({ kind: 'task', person: '' })
    })

    it('and once it is saved, it is an entry like all others', async () => {
        app.unmount()
        await show({ notes: [], unsaved: { note: DRAFT, original: null } })
        expect(buttons()).toEqual(['Save', 'Cancel'])
        await fill('Decision', 'Die Schulung ist im März')
        expect(drafts.at(-1)).toEqual({ note: { ...DRAFT, text: 'Die Schulung ist im März' }, original: null })
        const saved = { ...DRAFT, text: 'Die Schulung ist im März' }
        amend = vi.fn(async () => { known.notes = [saved]; return true })
        await submit()
        await settle()
        expect(amend).toHaveBeenCalledExactlyOnceWith(expect.anything(), saved)
        expect(drafts.at(-1)).toBeNull()
        expect(lines()).toEqual(['Overview', 'Decisions', 'Die Schulung ist im März'])
        await press('Change: Die Schulung ist im März')
        expect(buttons()).toEqual(['Save', 'Cancel', 'Remove'])
        amend = vi.fn(async () => { known.notes = []; return true })
        await press('Remove')
        await settle()
        expect(amend).toHaveBeenCalledWith(saved, null)
        expect(message()).toBe('All entries were removed.')
    })

    it('and it does not get lost by opening another entry', async () => {
        app.unmount()
        await show({ unsaved: { note: DRAFT, original: null } })
        expect(button('Change: Start im März').disabled).toBe(true)
        await press('Cancel')
        expect(button('Change: Start im März').disabled).toBe(false)
    })

    it('whoever goes on while something new is still being saved is not called back', async () => {
        let done
        for (const goesOn of [true, false]) {
            amend = vi.fn(() => new Promise(resolve => { done = resolve }))
            await press('Note')
            await fill('Note', 'Nächstes Treffen am 8. Jänner')
            await submit()
            const other = button('Post in the chat: Start im März')
            if (goesOn) other.focus()
            done(true)
            await settle()
            expect(root.querySelector('form')).toBeNull()
            expect(document.activeElement).toBe(goesOn ? other : button('Note'))
        }
    })

    it('and nobody is interrupted who writes in the chat already', async () => {
        app.unmount()
        const chat = document.body.appendChild(document.createElement('textarea'))
        chat.focus()
        await show({ unsaved: { note: DRAFT, original: null } })
        await settle()
        expect(document.activeElement).toBe(chat)
        chat.remove()
        app.unmount()
        await show({ unsaved: { note: DRAFT, original: null } })
        await settle()
        expect(document.activeElement).toBe(field('Decision'))
    })

    it('but whoever opens a form can write at once: Talk puts the cursor into the chat by itself', async () => {
        app.unmount()
        const chat = document.body.appendChild(document.createElement('textarea'))
        chat.focus()
        await show()
        await press('Change: Start im März')
        await settle()
        expect(document.activeElement).toBe(field('Decision'))
        await press('Cancel')
        chat.focus()
        app.unmount()
        await show({ unsaved: { note: DRAFT, original: null } })
        await press('Cancel')
        await press('Change: Start im März')
        await settle()
        expect(document.activeElement).toBe(field('Decision'))
        chat.remove()
    })
})

describe('several people go through the list', () => {
    it('and see who is working on what, before both do the same', async () => {
        await change({ others: [{ id: 'p', by: 'Petra Wallner', kind: 'task', person: 'Jonas Wolf', beat: 1 }] })
        expect(flat(root)).toContain('Petra Wallner is writing down a task for Jonas Wolf')
        await press('Change: zwei Angebote einholen')
        // In the form only what matters for this one
        const news = () => flat(root.querySelector('form .note__news'))
        expect([flat(root).includes('Petra Wallner'), news()]).toEqual([false, ''])
        await change({ others: [{ id: 'p', by: 'Petra Wallner', kind: 'task', person: 'Miriam Kaya', beat: 2 }] })
        expect(news()).toBe('Petra Wallner is probably writing this down as well')
    })

    it('… and if nobody else works on it, the form has no room for that', async () => {
        await press('Change: zwei Angebote einholen')
        expect(root.querySelector('form .note__news')).toBeNull()
    })

    it('the others see it as well, until the form is closed', async () => {
        await press('Change: zwei Angebote einholen')
        expect(writing).toMatchObject({ kind: 'task', person: 'Miriam Kaya' })
        await press('Cancel')
        expect(writing).toBeNull()
        await press('Note')
        expect(writing).toMatchObject({ kind: 'point' })
        await chooseKind('Decision')
        expect(writing).toMatchObject({ kind: 'decision' })
    })

    it('and whoever adds what stands there already is told so', async () => {
        await press('Task')
        await fill('Task', 'Angebote einholen, zwei Stück')
        expect(flat(root.querySelector('form'))).toContain('This seems to stand there already: “Miriam Kaya: zwei Angebote einholen”')
    })
})

describe('something is missing', () => {
    it('and can be added, with the same buttons as during the call and in the same form', async () => {
        expect(flat(root)).toContain('Is something missing?')
        expect([...root.querySelectorAll('[data-capture]')].map(flat)).toEqual(['Decision', 'Task', 'Open question', 'Note'])
        await press('Task')
        expect(events).toEqual(['edit'])
        expect(document.activeElement).toBe(field('Task'))
        expect(field('Task').value).toBe('')
        expect(person()).toBe('')
        expect(button('Remove')).toBeUndefined()
        expect(button('Decision')).toBeUndefined() // one after the other
        await fill('Task', 'die Einladung verschicken')
        await choosePerson('Jonas Wolf')
        const added = { kind: 'task', text: 'die Einladung verschicken', person: 'Jonas Wolf', at: null }
        amend = vi.fn(async () => { known.notes = [...known.notes, added]; return true })
        await submit()
        await settle()
        expect(amend).toHaveBeenCalledExactlyOnceWith(expect.anything(), added)
        expect(lines().slice(3, 6)).toEqual(['Tasks', 'Miriam Kaya: zwei Angebote einholen', 'Jonas Wolf: die Einladung verschicken'])
        // Maybe something else is missing as well
        expect(flat(document.activeElement)).toBe('Task')
        expect([...root.querySelectorAll('[role=status]')].map(flat)).toContain('Written down: Jonas Wolf: die Einladung verschicken')
    })

    it('and whoever works without a mouse goes on where they were', async () => {
        await press('Task')
        await press('Cancel')
        await settle()
        expect(flat(document.activeElement)).toBe('Task')
    })

    it('one after the other, and each one can be changed afterwards', async () => {
        for (const text of ['Erstens', 'Zweitens']) {
            await press('Note')
            await fill('Note', text)
            amend = vi.fn(async (note, changed) => { known.notes = [...known.notes, changed]; return true })
            await submit()
            await settle()
        }
        expect(lines().slice(-3)).toEqual(['Das Budget reicht', 'Erstens', 'Zweitens'])
        await press('Change: Erstens')
        expect(field('Note').value).toBe('Erstens')
        await press('Cancel')
        await press('Note')
        await press('Cancel')
        expect(lines().slice(-3)).toEqual(['Das Budget reicht', 'Erstens', 'Zweitens'])
    })

    it('also if nobody has written anything down', async () => {
        app.unmount()
        await show({ notes: [] })
        expect(flat(root)).toMatch(/^OverviewNothing has been written down\.\s*Is something missing\?/)
        await press('Decision')
        expect(field('Decision').value).toBe('')
    })
})

it('leads to what the AI has suggested, which may be far below', async () => {
    expect(button('Suggestions of the AI')).toBeUndefined()
    await change({ openCount: 0 }) // it is still reading
    const [link] = root.querySelectorAll('.notes-list__jump button')
    expect(flat(link)).toBe('Suggestions of the AI')
    await change({ openCount: 5 })
    expect(flat(link)).toBe('Suggestions of the AI (5)')
    link.click()
    expect(events).toEqual(['review'])
})

describe('an entry that may no longer hold', () => {
    let later
    const showLater = async (now) => {
        const change = { note: START, now, at: 90, quote: now === null ? { name: 'Jonas', at: 90, text: 'Dann lassen wir das.' } : { name: 'Jonas', at: 90, text: '', around: [{ name: 'Jonas', text: 'Im April bin ich auf Urlaub.', isIt: true }] } }
        later = { of: note => note === START ? change : null, leave: vi.fn(async () => {}), correct: vi.fn(async (note, typed) => { known.notes = [typed, OFFERS, BUDGET]; return true }) }
        app.unmount()
        root.remove()
        await show({ later })
    }
    it('opens its form with the new version, what stands there until now and what was said', async () => {
        await showLater('Start im April')
        expect(lines()[2]).toContain('they may have said: Start im April')
        expect(root.textContent).not.toContain('auf Urlaub')
        await press('Change …')
        const field = root.querySelector('form textarea')
        expect(field.value).toBe('Start im April')
        expect(root.textContent).toContain('Until now: Start im März')
        expect(root.textContent).toContain('“Im April bin ich auf Urlaub.”')
        expect(later.correct).not.toHaveBeenCalled()
        root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
        await settle()
        expect(later.correct).toHaveBeenCalledWith(START, expect.objectContaining({ text: 'Start im April', at: 90 }))
        expect(amend).not.toHaveBeenCalled()
        expect(root.querySelector('form')).toBeNull()
    })
    it('goes with one step if it was dropped, with the quote and a way back', async () => {
        await showLater(null)
        expect(lines()[2]).toContain('Jonas, 01:30: “Dann lassen wir das.”')
        await press('Remove')
        known.notes = [OFFERS, BUDGET]
        await settle()
        expect(amend).toHaveBeenCalledWith(START, null)
        expect(root.textContent).toContain('Removed: Start im März')
        await press('Undo')
        expect(amend).toHaveBeenCalledWith(null, START)
    })
    it('says so if it did not work, and nothing has changed', async () => {
        await showLater(null)
        amend.mockImplementation(async () => false)
        await press('Remove')
        await settle()
        expect(root.textContent).toContain('This did not work just now')
        expect(root.textContent).toContain('this was probably dropped')
    })
    it('stays as it is if it is right', async () => {
        await showLater('Start im April')
        await press('Leave as it is')
        expect(later.leave).toHaveBeenCalledWith(START)
        expect(document.activeElement.localName).toBe('li')
    })
})

describe('an entry waits until nobody else is writing in it', () => {
    const waiting = { note: START, kind: 'question' }
    const MOVES = '“Start im März” moves to “Open questions” as soon as nobody else is writing in it.'

    it('and says so, in the form as well', async () => {
        await show({ waiting })
        expect(root.querySelector('.others').textContent).toContain(MOVES)
        app.unmount()
        root.remove()
        let done
        await show()
        amend = vi.fn(() => new Promise((resolve) => { done = resolve }))
        await press('Change: Start im März')
        root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
        known.waiting = waiting
        await nextTick()
        expect(root.querySelector('form').textContent).toContain(MOVES)
        expect(root.querySelector('.others')).toBe(null)
        done(true)
    })

    it('or why it stays where it is', async () => {
        await show({ waiting: { ...waiting, hasStayed: true } })
        expect(root.querySelector('.others').textContent).toContain('stays where it is')
    })
})
