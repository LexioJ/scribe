import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
const auth = vi.hoisted(() => ({ user: null, contacts: [], answer: null }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => auth.user }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => fallback }))
vi.mock('@nextcloud/axios', () => ({ default: { post: async () => { await auth.answer; return { data: { contacts: auth.contacts } } } } }))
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
    app = createApp({ render: () => h(PeoplePanel, { onRename: (...args) => events.push(args), ...state, onSelect: (id, options) => events.push(options ? [id, options] : id), onMe: id => events.push(['me', id]) }) })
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
        expect(row('Jonas Wolf').textContent).toContain('speaking')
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

    it('and when another engine takes over, a click chooses a voice without a name as well, and the pencil asks who it is', async () => {
        const voice = (id, number) => ({ id, name: `Person ${number}`, color: '#000', isNew: true, assignedUser: null })
        await show({ detectsSpeakers: false, selectedId: 'e', people: [voice('c', 1), voice('d', 2), voice('e', 3)], saidBy: { c: ['Guten Morgen zusammen.'] } })
        expect(row('Person 3').textContent).toContain('speaking')
        // What they have said still tells who it is
        expect(row('Person 1').textContent).toContain('Guten Morgen zusammen.')
        row('Person 1').querySelector('.person__main').click()
        expect(events).toEqual(['c'])
        row('Person 3').querySelector('[aria-label="Change name of Person 3"]').click()
        await nextTick()
        expect(root.querySelector('.person-form')).not.toBeNull()
    })

    it('whoever has chosen somebody, with a key, sees what that means, and how to go back', async () => {
        const state = await show({ speakingId: 'b', selectedId: 'a' })
        expect(text()).toContain('Everything goes to Anna Berger now.')
        // Not "speaking": Jonas is
        expect(row('Anna Berger').textContent).toContain('chosen')
        expect(row('Anna Berger').textContent).not.toContain('speaking')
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

describe('where people go on after a name', () => {
    const voice = (id, number) => ({ id, name: `Person ${number}`, color: '#000', isNew: true, assignedUser: null })
    const ticks = async () => { for (let i = 0; i < 5; i++) await nextTick() }
    /** As the page does it: the voice has its name then */
    const showVoices = async (...people) => {
        const state = await show({ people, onRename: (id, name) => { state.people = state.people.map(person => person.id === id ? { ...person, name, isNew: false } : person) } })
        return state
    }
    const ask = async (id) => { root.querySelector(`button[data-voice=${id}]`).click(); await nextTick() }
    const type = async (name) => { const input = root.querySelector('.person-form input'); input.value = name; input.dispatchEvent(new Event('input')); await nextTick(); root.querySelector('.person-form').dispatchEvent(new Event('submit', { cancelable: true })); await ticks() }

    it('a typed name leads to the next voice without one, also from the last one to the first', async () => {
        await showVoices(voice('a', 1), PEOPLE[1], voice('c', 3))
        await ask('c')
        await type('Hedwig')
        expect(document.activeElement.dataset.voice).toBe('a')
    })
    it('if everybody has a name, to whoever has just got one', async () => {
        await showVoices(PEOPLE[1], voice('c', 3))
        await ask('c')
        await type('Hedwig')
        expect(document.activeElement.getAttribute('aria-label')).toBe('Change name of Hedwig')
    })
    it('a name from the list as well', async () => {
        await showVoices(voice('a', 1), PEOPLE[1], voice('c', 3))
        await ask('a')
        ;[...root.querySelectorAll('.person-form li button')].find(b => b.textContent.includes('Jonas Wolf')).click()
        await ticks()
        expect(document.activeElement.dataset.voice).toBe('c')
    })
    it('Escape leads back to where the form was opened', async () => {
        await showVoices(voice('a', 1), PEOPLE[1], voice('c', 3))
        const escape = async () => { root.querySelector('.person-form').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); await ticks() }
        await ask('c')
        await escape()
        expect(document.activeElement.dataset.voice).toBe('c')
        root.querySelector('[aria-label="Change name of Jonas Wolf"]').click()
        await nextTick()
        await escape()
        expect(document.activeElement.getAttribute('aria-label')).toBe('Change name of Jonas Wolf')
        button('Add person').click()
        await nextTick()
        await escape()
        expect(document.activeElement.textContent).toContain('Add person')
    })
})

it('without that, people click who is speaking', async () => {
    await show({ detectsSpeakers: false, selectedId: 'a' })
    expect(text()).toContain('Click the person who is speaking, or press their number.')
    expect(button('Anna Berger').textContent).toContain('speaking')
    expect(button('Recognize the voices again')).toBeUndefined()
})

describe('"That\'s me" at a voice without a name', () => {
    const voice = (id, number) => ({ id, name: `Person ${number}`, color: '#000', isNew: true, assignedUser: null })
    const ME = { id: 'c', name: 'Mia Ich', color: '#000', isNew: false, assignedUser: { id: 'me' } }
    const offers = () => [...root.querySelectorAll('.person__me')].map(b => b.getAttribute('aria-label'))
    beforeEach(() => { auth.user = { uid: 'me', displayName: 'Mia Ich' } })
    afterEach(() => { auth.user = null })

    it('tells whose button it is, and leads on to the next voice without a name', async () => {
        await show({ people: [voice('a', 1), PEOPLE[1], voice('c', 3)] })
        expect(offers()).toEqual(["That's me: Person 1", "That's me: Person 3"])
        root.querySelector('.person__me').click()
        for (let i = 0; i < 4; i++) await nextTick()
        expect(events).toEqual([['me', 'a']])
        expect(document.activeElement.dataset.voice).toBe('c')
    })
    it('leaves the row as high as it was, so that the next one stays under the mouse', async () => {
        const state = await show({ people: [voice('a', 1), voice('c', 3)], saidBy: { a: ['Guten Morgen zusammen.'] } })
        root.querySelector('.person__me').click()
        state.people = [{ ...ME, id: 'a' }, voice('c', 3)]
        for (let i = 0; i < 4; i++) await nextTick()
        expect(row('Mia Ich').textContent).toContain('Guten Morgen zusammen.')
        expect(row('Mia Ich').querySelector('.person__line--me')).toBeTruthy()
    })
    it('from the last one to the first', async () => {
        await show({ people: [voice('a', 1), PEOPLE[1], voice('c', 3)] })
        root.querySelectorAll('.person__me')[1].click()
        for (let i = 0; i < 4; i++) await nextTick()
        expect(document.activeElement.dataset.voice).toBe('a')
    })
    it('is gone as soon as they have a voice, without making the others smaller, and comes back', async () => {
        const state = await show({ people: [voice('a', 1), ME] })
        expect(offers()).toEqual([])
        expect(root.querySelector('[data-voice=a] .person__line--me')).toBeTruthy() // keeps its height
        state.people = [voice('a', 1), { ...ME, name: 'Person 2', assignedUser: null }]
        await nextTick()
        expect(offers()).toHaveLength(2)
    })
    it('stays if they have only entered themselves beforehand', async () => {
        const state = await show({ people: [voice('a', 1), { ...ME, isExpected: true }] })
        expect(offers()).toEqual(["That's me: Person 1"])
        state.people = [voice('a', 1), { ...ME, isExpected: true, hasText: true }]
        await nextTick()
        expect(offers()).toEqual([])
    })
    it('stands in the form as well, because one person is often taken for two, but not at their own name', async () => {
        await show({ people: [voice('a', 1), ME] })
        root.querySelector('[data-voice=a]').click()
        await nextTick()
        const me = root.querySelector('.person-form__me')
        expect(me.getAttribute('aria-label')).toBe("That's me: Person 1")
        me.click()
        expect(events).toEqual([['a', 'Mia Ich', { id: 'me', displayName: 'Mia Ich' }]])
        await nextTick()
        root.querySelector('[aria-label="Change name of Mia Ich"]').click()
        await nextTick()
        expect(root.querySelector('.person-form')).toBeTruthy()
        expect(root.querySelector('.person-form__me')).toBeNull()
    })
    it('nothing changes for whoever speaks from the beginning', async () => {
        await show({ people: [ME], detectsSpeakers: false })
        expect(offers()).toEqual([])
    })
})

describe('the voices are told apart after the recording', () => {
    const HINT = 'After the recording, Scribe tries to tell the voices apart, and then you can give them these names. It is more certain if you click whoever is speaking.'
    it('whoever has entered the names gets to know what comes after the recording, and that clicks help', async () => {
        await show({ detectsSpeakers: false, willDetect: true, selectedId: 'a' })
        expect(text()).toContain(HINT)
        // … and still can
        row('Jonas Wolf').querySelector('.person__main').click()
        expect(events).toEqual(['b'])
    })
    it.each([[{ willDetect: false }, 'Click the person who is speaking, or press their number.'], [{ willDetect: true, hasLostVoices: true }, 'Voices are not told apart now.'], [{ willDetect: true, detectsSpeakers: true, selectedId: null }, 'Scribe recognizes the voices.']])('it says so only if it is true (%o)', async (props, expected) => {
        await show({ detectsSpeakers: false, selectedId: 'a', ...props })
        expect(text()).toContain(expected)
        expect(text()).not.toContain(HINT)
    })
})

describe('another engine has taken over from the server', () => {
    const lost = { detectsSpeakers: false, hasLostVoices: true, willDetect: true }
    it('says that the voices are not told apart, and what to do', async () => {
        const state = await show({ ...lost, selectedId: 'b' })
        expect(text()).toContain('Voices are not told apart now. Click whoever is speaking, or press 1 to 9.')
        // A server that tells them apart is there again
        state.detectsSpeakers = true
        state.selectedId = null
        await nextTick()
        expect(text()).not.toContain('not told apart')
    })
    it('with one person only, the others have to be added first', async () => {
        await show({ ...lost, people: [PEOPLE[0]], selectedId: 'a' })
        expect(text()).toContain('Voices are not told apart now. Add everyone, and click whoever is speaking.')
        expect(text()).not.toContain('You do not have to do anything')
    })
})

describe('nobody is added twice', () => {
    const anna = { id: 'a', name: 'Anna Berger', color: '#000', assignedUser: { id: 'anna', displayName: 'Anna Berger' } }
    const jonas = { id: 'b', name: 'Jonas Wolf', color: '#000', assignedUser: null }
    const account = (uid, fullName) => ({ isUser: true, uid, fullName })
    const settle = async () => { await new Promise(resolve => setTimeout(resolve)); await nextTick() }
    const offered = () => [...root.querySelectorAll('.person-form li button > span:last-child')].map(span => span.textContent.trim())
    const type = async (name) => { const input = root.querySelector('.person-form input'); input.value = name; input.dispatchEvent(new Event('input')); await nextTick() }
    const enter = async () => { root.querySelector('.person-form').dispatchEvent(new Event('submit', { cancelable: true })); await settle() }
    const says = () => root.querySelector('.person-form [role=status]').textContent
    let added
    const open = async (props = {}) => {
        added = []
        const state = await show({ people: [anna, jonas], detectsSpeakers: false, onAdd: (name, user) => added.push([name, user?.id ?? null]), ...props })
        button('Add person').click()
        await settle()
        return state
    }
    beforeEach(() => { auth.contacts = [account('anna', 'Anna Berger'), account('ben', 'Ben Kaya'), { isUser: false, fullName: 'Jonas Wolf' }] })
    afterEach(() => { auth.user = null; auth.contacts = []; auth.answer = null })

    it('whoever is there is not offered: by their account, otherwise by their name, and the user neither', async () => {
        auth.user = { uid: 'mia', displayName: 'Mia Ich' }
        const state = await open()
        expect(offered().map(name => name.split('  ')[0])).toEqual(['Mia Ich', 'Ben Kaya'].map(name => expect.stringContaining(name)))
        state.people = [...state.people, { id: 'c', name: 'Mia Ich', color: '#000', assignedUser: { id: 'mia', displayName: 'Mia Ich' } }]
        await nextTick()
        expect(offered()).toEqual(['Ben Kaya'])
        // Whoever was removed can be added again
        state.people = [jonas]
        await nextTick()
        expect(offered()).toContain('Anna Berger')
    })

    it('also when the contacts come late', async () => {
        let answer
        auth.answer = new Promise(resolve => { answer = resolve })
        await open()
        expect(offered()).toEqual([])
        answer()
        await settle()
        expect(offered()).toEqual(['Ben Kaya'])
    })

    it('says where somebody is whom one misses in the list', async () => {
        await open()
        expect(says()).toBe('')
        await type('ber')
        expect(says()).toBe('There already: Anna Berger')
        await type('Ben')
        expect(says()).toBe('')
    })

    it.each(['Jonas Wolf', '  jonas  wolf '])('a typed name chooses the one who is there, instead of a second one: “%s”', async (name) => {
        await open()
        await type(name)
        expect(says()).toBe('There already: Jonas Wolf')
        // Nobody could tell two people without an account apart
        expect(button('Add somebody else with this name')).toBeUndefined()
        await enter()
        expect(added).toEqual([])
        expect(events).toEqual([['b', { isClick: false }]])
        expect(root.querySelector('.person-form')).toBeNull()
    })

    it('but takes nobody back who is chosen already, and chooses nobody where the server knows who speaks', async () => {
        await open({ selectedId: 'b' })
        await type('Jonas Wolf')
        await enter()
        expect(events).toEqual([])
        app.unmount()
        root.remove()
        await open({ detectsSpeakers: true })
        await type('Jonas Wolf')
        await enter()
        expect([events, added]).toEqual([[], []])
    })

    it('two people with the same name stay possible, and one sees which is which', async () => {
        auth.contacts.push(account('anna.b', 'Anna Berger'))
        const state = await open()
        // The other account is offered as always
        expect(offered()).toEqual(['Ben Kaya', 'Anna Berger'])
        await type('Anna Berger')
        button('Add somebody else with this name').click()
        await settle()
        expect(added).toEqual([['Anna Berger', null]])
        expect(row('Anna Berger').textContent).not.toContain('(anna)')
        state.people = [anna, { id: 'c', name: 'Anna Berger', color: '#000', assignedUser: null }, jonas]
        await nextTick()
        expect([...root.querySelectorAll('.person__name')].map(name => name.textContent)).toEqual(['Anna Berger (anna)', 'Anna Berger (without an account)', 'Jonas Wolf'])
    })

    it('naming a voice is something else: the server often takes one person for two, and the name joins them', async () => {
        await show({ people: [anna, { id: 'c', name: 'Person 2', color: '#000', isNew: true }] })
        button('New voice').click()
        await settle()
        expect(offered()[0]).toBe('Anna Berger')
        expect(root.querySelector('.person-form__there')).toBeNull()
    })

    it('one voice twice under the same name is no other person', async () => {
        await show({ people: [anna, { ...anna, id: 'c' }] })
        expect(root.textContent).not.toContain('(anna)')
    })
})

describe('somebody was added by mistake', () => {
    const settle = async () => { for (let i = 0; i < 6; i++) await nextTick() }
    const openForm = async (name) => { root.querySelector(`[aria-label="Change name of ${name}"]`).click(); await settle() }
    const removeButton = () => root.querySelector('[data-remove]')

    it('and can be removed in the form behind the pencil, whoever it is, not only the last one', async () => {
        const removed = []
        const state = await show({ onRemove: (id) => { removed.push(id); state.people = state.people.filter(person => person.id !== id) } })
        // Nothing new in the rows: there people click while somebody speaks
        expect(removeButton()).toBeNull()
        await openForm('Anna Berger')
        expect(removeButton().textContent).toContain('Remove from the list')
        removeButton().click()
        await settle()
        expect(removed).toEqual(['a'])
        expect(root.querySelector('.person-form')).toBeNull()
        // Whoever has no mouse is at the next one
        expect(document.activeElement.closest('li').textContent).toContain('Jonas Wolf')
        await openForm('Jonas Wolf')
        removeButton().click()
        await settle()
        expect(document.activeElement.textContent).toContain('Add person')
    })

    it.each([['text', 'Anna Berger stays in this list, because there is text already'], ['only', 'At least one person has to stay.']])('otherwise it says why not, in the same place: %s', async (why, words) => {
        await show({ whyStays: () => why })
        await openForm('Anna Berger')
        expect(removeButton()).toBeNull()
        expect(root.querySelector('.people__stays').textContent).toContain(words)
    })

    it('what stands there does not change while the form is open: it would move away from under the mouse', async () => {
        let why = null
        const state = await show({ whyStays: () => why })
        await openForm('Anna Berger')
        why = 'text'
        state.speakingId = 'a'
        await settle()
        expect(removeButton()).toBeTruthy()
    })

    it('a voice without a name has been heard, so nothing about that stands there', async () => {
        await show({ people: [{ id: 'c', name: 'Person 2', color: '#000', isNew: true }], whyStays: () => 'text' })
        button('New voice').click()
        await settle()
        expect(root.querySelector('.people__stays, [data-remove]')).toBeNull()
    })
})
