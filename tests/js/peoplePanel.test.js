import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateUrl: path => path }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => null }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => fallback }))
vi.mock('@nextcloud/axios', () => ({ default: { post: async () => ({ data: { contacts: [] } }) } }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return { NcAvatar: () => h('i'), NcButton: (props, { slots, attrs }) => h('button', { type: 'button', ...attrs }, Object.values(slots).map(slot => slot())) }
})
import PeoplePanel from '../../src/components/PeoplePanel.vue'

const PEOPLE = [{ id: 'a', name: 'Anna Berger', color: '#000', isNew: false }, { id: 'b', name: 'Jonas Wolf', color: '#000', isNew: false }]
let app
let root
let events
const show = async (props) => {
    events = []
    const state = shallowReactive({ people: PEOPLE, detectsSpeakers: true, selectedId: null, speakingId: null, ...props })
    root = document.body.appendChild(document.createElement('div'))
    app = createApp({ render: () => h(PeoplePanel, { ...state, onSelect: id => events.push(id), onRename: (...args) => events.push(args) }) })
    app.mount(root)
    await nextTick()
    return state
}
afterEach(() => { app.unmount(); root.remove() })
const text = () => root.textContent.replace(/\s+/g, ' ').trim()
const row = name => [...root.querySelectorAll('li')].find(li => li.textContent.includes(name))
const button = label => [...root.querySelectorAll('button')].find(b => b.textContent.includes(label))

describe('a server tells the voices apart', () => {
    it('nobody has to click along, and it says so', async () => {
        await show({ speakingId: 'b' })
        expect(text()).toContain('Scribe recognizes the voices. If a name in the text is wrong, click it there.')
        expect(row('Jonas Wolf').textContent).toContain('speaking now')
        expect(button('Recognize the voices again')).toBeUndefined()
    })

    it('a click on somebody does nothing then: people wanted to correct one sentence, and everything after it went there', async () => {
        await show({ speakingId: 'b' })
        expect(row('Anna Berger').querySelector('.person__main').tagName).not.toBe('BUTTON')
        // Their names can be changed as before
        expect([...row('Anna Berger').querySelectorAll('button')].map(b => b.getAttribute('aria-label'))).toEqual(['Change name of Anna Berger'])
    })

    it('but as long as it has heard only one voice, maybe it cannot tell them apart: then people help', async () => {
        await show({ people: [PEOPLE[0], { ...PEOPLE[1], isExpected: true }] })
        button('Jonas Wolf').click()
        expect(events).toEqual(['b'])
    })

    it('whoever has chosen somebody, with a key, sees what that means, and how to go back', async () => {
        const state = await show({ speakingId: 'b', selectedId: 'a' })
        expect(text()).toContain('Everything goes to Anna Berger now.')
        // Not "speaking now": Jonas is
        expect(row('Anna Berger').textContent).toContain('chosen')
        expect(row('Anna Berger').textContent).not.toContain('speaking now')
        button('Recognize the voices again').click()
        expect(events).toEqual(['a']) // a second click on the same person hands control back
        state.selectedId = null
        await nextTick()
        expect(text()).toContain('Scribe recognizes the voices.')
    })
})

describe('before anybody has said a word', () => {
    const hint = 'Scribe recognizes the voices. You can already enter who is there: then one click is enough later.'

    it('everybody can be entered, so that nobody has to type names while people talk', async () => {
        const state = await show({ people: [], detectsSpeakers: true })
        expect(text()).toContain(hint)
        expect(button('Add person')).toBeTruthy()
        state.people = [{ id: 'x', name: 'Jonas Wolf', color: '#000', isExpected: true }]
        await nextTick()
        expect(text()).toContain(hint)
        // There is nothing to choose: the server will know who speaks
        expect(row('Jonas Wolf').querySelector('.person__main').tagName).toBe('DIV')
        state.people = [...state.people, { id: 'a', name: 'Person 1', color: '#000', isNew: true }]
        await nextTick()
        expect(text()).not.toContain(hint)
    })

    it('the button for that stands above the list: a new voice pushed it away, and the click named that one', async () => {
        await show({ people: [], detectsSpeakers: true })
        expect(button('Add person').compareDocumentPosition(root.querySelector('ul'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
        button('Add person').click()
        await nextTick()
        expect(root.querySelector('form').compareDocumentPosition(root.querySelector('ul'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    })
})

describe('a new voice', () => {
    const VOICE = { id: 'c', name: 'Person 2', color: '#000', isNew: true }

    it('is easier to name for whoever sees what it has said, in its row and in the form', async () => {
        const quote = () => row('New voice').querySelector('q').textContent
        const state = await show({ people: [PEOPLE[0], VOICE], saidBy: { a: ['Gut.'], c: ['Einverstanden.'] } })
        expect(quote()).toBe('Einverstanden.')
        expect(row('Anna Berger').textContent).not.toContain('Gut.')
        // It only grows: another sentence in its place would be about somebody else for whoever is just reading it
        state.saidBy = { c: ['Einverstanden.', 'Dann könnten wir Ende Jänner übersiedeln.'] }
        await nextTick()
        expect(quote()).toBe('Einverstanden. … Dann könnten wir Ende Jänner übersiedeln.')
        button('New voice').click()
        await nextTick()
        // The voices are not always told apart well: all of this gets the name
        const said = () => [...root.querySelectorAll('form q')].map(q => q.textContent)
        expect(said()).toEqual(['Einverstanden.', 'Dann könnten wir Ende Jänner übersiedeln.'])
        expect(root.querySelector('form').textContent).toContain('The name counts for all of this.')
        // Whoever looks for the name must not lose the sentences as soon as this voice goes on speaking
        state.saidBy = { c: ['Einverstanden.', 'Dann könnten wir Ende Jänner übersiedeln.', 'Und die Kartons?'] }
        await nextTick()
        expect(said()).toHaveLength(2)
    })

    it('with a single sentence there is nothing to explain', async () => {
        await show({ people: [VOICE], saidBy: { c: ['Dann könnten wir Ende Jänner übersiedeln.'] } })
        button('New voice').click()
        await nextTick()
        expect(root.querySelector('form').textContent).not.toContain('The name counts for all of this.')
    })

    it('has said nothing yet that could help', async () => {
        await show({ people: [VOICE] })
        expect(button('New voice').textContent.trim()).toMatch(/New voice\s*Who is this\?/)
    })
})

describe('somebody was entered beforehand', () => {
    const EXPECTED = { id: 'ALM', name: 'Jonas Wolf', color: '#000', isNew: false, isExpected: true, assignedUser: { id: 'jonas', displayName: 'Jonas Wolf' } }
    const [ANNA] = PEOPLE

    it('and is the first proposal for a new voice', async () => {
        await show({ people: [ANNA, EXPECTED, { id: 'c', name: 'Person 2', color: '#000', isNew: true }] })
        expect(row('Jonas Wolf').textContent).toContain('not heard yet')
        button('New voice').click()
        await nextTick()
        const [present] = root.querySelectorAll('.person-form ul')
        expect([...present.querySelectorAll('li button > span:last-child')].map(name => name.textContent.trim())).toEqual(['Jonas Wolf', 'Anna Berger'])
        present.querySelector('button').click()
        expect(events).toEqual([['c', 'Jonas Wolf', { id: 'jonas', displayName: 'Jonas Wolf' }]])
    })

    it('and does not count as unheard once somebody has given them a section by hand', async () => {
        const state = await show({ people: [ANNA, EXPECTED] })
        expect(row('Jonas Wolf').textContent).toContain('not heard yet')
        state.people = [ANNA, { ...EXPECTED, hasText: true }]
        await nextTick()
        expect(row('Jonas Wolf').textContent).not.toContain('not heard yet')
    })

    it('the numbers of the keys only stand there where people need them', async () => {
        const state = await show({ people: [ANNA, EXPECTED] })
        expect(text()).not.toContain('Key 1')
        state.detectsSpeakers = false
        await nextTick()
        expect(text()).toContain('Key 1')
        expect(text()).not.toContain('not heard yet')
    })
})

it('the form for a name comes into sight: far below, its list of people was cut off', async () => {
    const seen = vi.fn()
    Element.prototype.scrollIntoView = function (options) { seen(this.className, options) }
    await show({ people: [PEOPLE[0], { id: 'c', name: 'Person 2', color: '#000', isNew: true }] })
    button('New voice').click()
    await nextTick()
    await nextTick()
    expect(seen).toHaveBeenCalledWith('person-form', { block: 'nearest' })
    seen.mockClear()
    button('Add person').click()
    await nextTick()
    await nextTick()
    expect(seen).toHaveBeenCalledWith('person-form', { block: 'nearest' })
    delete Element.prototype.scrollIntoView
})

it('without that, people click who is speaking', async () => {
    await show({ detectsSpeakers: false, selectedId: 'a' })
    expect(text()).toContain('Click the person who is speaking, or press their number.')
    expect(button('Anna Berger').textContent).toContain('speaking now')
    expect(button('Recognize the voices again')).toBeUndefined()
})
