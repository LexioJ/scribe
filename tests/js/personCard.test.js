import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, h, nextTick, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars?.[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateUrl: path => `/index.php${path}`, generateOcsUrl: (path, vars) => `/ocs/v2.php${path.replace('{userId}', vars.userId)}` }))
const server = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: server }))
const { offerUndo, tellError } = vi.hoisted(() => ({ offerUndo: vi.fn(), tellError: vi.fn() }))
vi.mock('../../src/utils/tell.js', () => ({ offerUndo, tellError }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return {
        NcButton: { setup: (props, { slots, attrs }) => () => h('button', attrs, [slots.icon?.(), slots.default?.()]) },
        NcAvatar: { props: ['user', 'displayName'], setup: props => () => h('img', { 'data-user': props.user }) },
        NcPopover: { props: ['shown'], emits: ['update:shown'], setup: (props, { slots }) => () => h('div', { class: 'popover' }, [slots.trigger?.(), slots.default?.()]) },
    }
})

import PersonCard from '../../src/components/PersonCard.vue'
import { forgetProfiles, loadProfile } from '../../src/utils/profile.js'

const refuse = status => Object.assign(new Error('no'), { response: { status } })
const ACTIONS = [
    { title: 'Anrufen', appId: 'spreed', hyperlink: 'https://cloud.example/apps/spreed?callUser=pablo#direct-call' },
    { title: 'Profil', appId: 'profile', hyperlink: 'https://cloud.example/u/pablo' },
    { title: '11:24', appId: 'localtime', hyperlink: '' },
    { title: 'Chat', appId: 'spreed', hyperlink: 'https://cloud.example/apps/spreed?callUser=pablo' },
]
let app, root, text, props, beside
const MENTION = { userId: 'pablo', name: 'Pablo', pos: 12, isHeading: false, isSaid: true }
const settle = async () => { vi.advanceTimersByTime(400); for (let i = 0; i < 6; i++) await Promise.resolve(); await nextTick() }
const card = () => root.querySelector('.person-card')
const words = () => card()?.textContent.replace(/\s+/g, ' ').trim()
const press = async (label) => { [...card().querySelectorAll('button')].find(button => button.textContent.includes(label) || button.getAttribute('aria-label') === label).click(); await settle() }
const click = async (element) => { element.dispatchEvent(new MouseEvent('click', { bubbles: true })); await settle() }
const altEnter = async (options = {}) => { const event = new KeyboardEvent('keydown', { key: 'Enter', altKey: true, bubbles: true, cancelable: true, ...options }); text.querySelector('.ProseMirror').dispatchEvent(event); await settle(); return event }

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'performance'] })
    vi.clearAllMocks()
    forgetProfiles()
    server.post.mockResolvedValue({ data: { fullName: 'Pablo Moser', topAction: ACTIONS[0], actions: ACTIONS.slice(1) } })
    server.get.mockResolvedValue({ data: { ocs: { data: { role: 'Technik', organisation: 'Verein' } } } })
    text = document.createElement('div')
    text.innerHTML = '<div class="ProseMirror" tabindex="0"><p>Danke, <span class="mention"><b>Pablo</b></span>, gern.</p></div>'
    root = document.createElement('div')
    document.body.append(text, root)
    beside = null
    props = shallowReactive({ document: text, getMention: vi.fn((element = null) => element ? { ...MENTION, ...props.is, element } : beside), focusText: vi.fn(), notes: [], people: [{ name: 'Pablo Moser', user: { id: 'pablo' } }], onTasks: vi.fn(), onHeading: vi.fn() })
    app = createApp({ render: () => h(PersonCard, props) })
    app.mount(root)
    await nextTick()
})
afterEach(() => { app.unmount(); text.remove(); root.remove(); vi.useRealTimers() })

describe('the card behind a name', () => {
    it('says who that is, with what this person shows, and leads to Talk and to the profile', async () => {
        await click(text.querySelector('b'))
        expect(words()).toMatch(/^Pablo Moser ?Technik · Verein/)
        expect([...card().querySelectorAll('a')].map(({ href, target }) => [href, target])).toEqual([[ACTIONS[3].hyperlink, '_blank'], [ACTIONS[1].hyperlink, '_blank']])
        expect(props.focusText).not.toHaveBeenCalled()
        // Once more on the same name, or anywhere else
        await click(text.querySelector('b'))
        expect(card()).toBeNull()
        await click(text.querySelector('b'))
        await click(text.querySelector('p'))
        expect(card()).toBeNull()
        // Nobody asks the server again
        expect([server.post.mock.calls.length, server.get.mock.calls.length]).toEqual([1, 1])
    })
    it('without a profile there is Talk, and nobody asks for the profile', async () => {
        server.post.mockResolvedValue({ data: { fullName: 'Pablo Moser', topAction: null, actions: [ACTIONS[3]] } })
        await click(text.querySelector('b'))
        expect([words(), server.get.mock.calls.length]).toEqual([expect.stringMatching(/^Pablo Moser ?Message in Talk$/), 0])
    })
    it('without Talk there is the profile', async () => {
        server.post.mockResolvedValue({ data: { fullName: 'Pablo Moser', topAction: ACTIONS[1], actions: [] } })
        await click(text.querySelector('b'))
        expect(words()).toContain('View profile')
        expect(words()).not.toContain('Talk')
    })
    it('for somebody who has left, or whom nobody may see, it says so and keeps the name', async () => {
        server.post.mockRejectedValue(refuse(404))
        props.people = []
        await click(text.querySelector('b'))
        expect(words()).toMatch(/^Pablo ?There is nothing more to see about this account\.$/)
        expect(server.get).not.toHaveBeenCalled()
    })
    it('a server that does not answer is asked again the next time', async () => {
        server.post.mockRejectedValueOnce(new Error('network'))
        await click(text.querySelector('b'))
        expect(words()).toContain('The server does not answer right now.')
        await press('Close')
        await click(text.querySelector('b'))
        expect(words()).toContain('View profile')
    })
    it.each([[400], [404], [429]])('a profile that is refused (%s) only leaves out the role', async (status) => {
        server.get.mockRejectedValue(refuse(status))
        expect(await loadProfile('pablo')).toMatchObject({ isKnown: true, role: '', profileUrl: ACTIONS[1].hyperlink })
    })
    it('only links that lead to a page are links', async () => {
        server.post.mockResolvedValue({ data: { actions: [{ appId: 'profile', hyperlink: 'javascript:alert(1)' }] } })
        expect(await loadProfile('pablo')).toMatchObject({ profileUrl: null, chatUrl: null })
    })

    it('opens with Alt and Enter beside a name, and Escape leads back into the text', async () => {
        expect((await altEnter()).defaultPrevented).toBe(false) // nobody is there: the key belongs to the editor
        beside = { ...MENTION, element: text.querySelector('.mention') }
        for (const other of [{ altKey: false }, { ctrlKey: true }, { shiftKey: true }, { isComposing: true }]) expect((await altEnter(other)).defaultPrevented).toBe(false)
        expect((await altEnter()).defaultPrevented).toBe(true)
        await vi.advanceTimersByTimeAsync(40)
        expect(document.activeElement).toBe(card())
        const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
        const heard = vi.fn()
        window.addEventListener('keydown', heard)
        card().dispatchEvent(escape)
        window.removeEventListener('keydown', heard)
        await settle()
        expect([card(), props.focusText.mock.calls.length, heard.mock.calls.length]).toEqual([null, 1, 0])
    })
    it('above a section the form opens as before, and without that form the card', async () => {
        props.is = { isHeading: true, isSaid: false }
        await click(text.querySelector('b'))
        expect([card(), props.onHeading.mock.calls.length]).toEqual([null, 1])
        beside = { ...MENTION, isHeading: true, isSaid: false, element: text.querySelector('.mention') }
        await altEnter()
        expect([card(), props.onHeading.mock.calls.length]).toEqual([null, 2])
        props.hasForm = false
        await nextTick()
        await click(text.querySelector('b'))
        expect(card()).not.toBeNull()
    })

    it('leads to their tasks: by the account, or by a name only one person has', async () => {
        const task = (person, userId) => ({ kind: 'task', text: 'x', person, at: 1, ...(userId ? { userId } : {}) })
        props.notes = [task('Pablo Moser', 'pablo'), task('Pablo Moser'), task('Pablo Moser', 'other'), task('Eva'), { kind: 'decision', text: 'x', person: '', at: 1 }]
        await click(text.querySelector('b'))
        await press('2 tasks in this transcript')
        expect(props.onTasks).toHaveBeenCalledWith(props.notes.slice(0, 2))
        expect(card()).toBeNull()
        props.people = [...props.people, { name: 'Pablo Moser', user: { id: 'other' } }]
        await click(text.querySelector('b'))
        expect(words()).toContain('One task in this transcript')
    })
    it('goes to the next place, if there is one, and does not count them', async () => {
        Object.assign(props, { showNext: vi.fn(), countPlaces: () => 1 })
        await click(text.querySelector('b'))
        expect(words()).not.toContain('Next place')
        await press('Close')
        props.countPlaces = () => 7
        await click(text.querySelector('b'))
        expect(words()).not.toContain('7')
        await press('Next place in this transcript')
        expect(props.showNext).toHaveBeenCalledWith('pablo', 12)
    })
    it('takes back a mention that was not meant, and only in what was said', async () => {
        const takeBack = vi.fn(() => true)
        props.forgetMention = vi.fn(() => takeBack)
        await click(text.querySelector('b'))
        await press('Not meant: keep only the name')
        expect(props.forgetMention).toHaveBeenCalledWith(12)
        offerUndo.mock.calls[0][1]()
        expect([takeBack.mock.calls.length, tellError.mock.calls.length]).toEqual([1, 0])
        props.is = { isSaid: false }
        await click(text.querySelector('b'))
        expect(words()).not.toContain('Not meant')
    })
    it('Text does not show its own "@Pablo" over it', () => {
        const heard = vi.fn()
        const mention = text.querySelector('.mention')
        for (const type of ['mouseenter', 'pointerenter', 'click']) {
            mention.addEventListener(type, heard)
            mention.dispatchEvent(new Event(type, { bubbles: type === 'click' }))
        }
        expect(heard).not.toHaveBeenCalled()
    })
})
