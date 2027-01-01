import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => null }))
vi.mock('@nextcloud/axios', () => ({ default: { post: async () => ({ data: { contacts: [] } }) } }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const element = (tag, defaults) => (props, { slots, attrs }) => h(tag, { ...defaults, ...attrs }, Object.values(slots).map(slot => slot()))
    return { NcAvatar: element('i'), NcButton: element('button', { type: 'button' }), NcLoadingIcon: element('progress'), NcNoteCard: element('div'), NcPopover: { props: ['shown'], emits: ['update:shown'], render() { return h('div', [h('div', { onClick: () => this.$emit('update:shown', !this.shown) }, this.$slots.trigger()), this.shown ? this.$slots.default() : null]) } } }
})

import OpenSuggestions from '../../src/components/OpenSuggestions.vue'

const MOVE = { id: 'a', kind: 'decision', text: 'Der Umzug ist im Mai', person: '', at: 520 }
const OFFERS = { id: 'b', kind: 'task', text: 'zwei Angebote einholen (by Wed, Dec 30, 2026)', person: 'Miriam Kaya', at: 540 }
const BUDGET = { id: 'c', kind: 'point', text: 'Das Budget reicht', person: '', at: 500 }
const SAID = [{ name: 'Jonas Wolf', start: 510, end: 530, text: 'Gut. Der Umzug ist also im Mai. Und das Budget reicht dafür.' }]
const START = { id: 'd', kind: 'decision', text: 'Start im März', person: '', at: 300 }

let app
let root
let known
let events
let answer // of the document, for each suggestion
let block
async function show(more = {}) {
    known = shallowReactive({ suggestions: [MOVE, OFFERS, BUDGET, START], aiState: 'waiting', hasRest: false, isShared: false, unsaved: null, words: SAID, settled: {}, ...more })
    events = []
    answer = []
    block = ref(null)
    root = document.body.appendChild(document.createElement('div'))
    app = createApp({
        render: () => h(OpenSuggestions, {
            ref: block,
            suggestions: known.suggestions, heldCount: known.held?.length ?? 0, showHeld: () => { const { held } = known; known.held = []; known.suggestions = [...known.suggestions, ...held]; return held.map(({ id }) => id) }, aiState: known.aiState, hasRest: known.hasRest, isShared: known.isShared, unsaved: known.unsaved, isLookedThrough: known.isLookedThrough, hintFor: known.hintFor,
            people: ['Miriam Kaya', 'Jonas Wolf'].map(name => ({ key: name, name, user: null })),
            day: new Date(2026, 11, 14),
            readWords: () => known.words,
            settledAs: ({ id }) => known.settled[id] ?? null,
            accept: (...args) => { events.push(['accept', ...args]); return new Promise((resolve) => { answer.push(resolve) }) },
            dismiss: async (...list) => { events.push(['dismiss', ...list]); known.suggestions = known.suggestions.filter(other => !list.includes(other)) },
            undismiss: async (...list) => { events.push(['undismiss', ...list]); known.suggestions = [...known.suggestions, ...list] },
            onEdit: () => events.push(['edit']), onRead: () => events.push(['read']), onSkip: () => events.push(['skip']),
            'onUpdate:unsaved': draft => events.push(['unsaved', draft]),
            ...(known.later && { later: known.later }),
        }),
    })
    app.mount(root)
    await nextTick()
}
const settle = async () => { await new Promise(resolve => setTimeout(resolve)); await nextTick() }
const change = async (more) => { Object.assign(known, more); await nextTick(); await nextTick() }
const flat = (element) => element.textContent.replace(/\s+/g, ' ').trim()
/** Without the time */
const words = (element) => flat(element).replace(/ \d\d:\d\d$/, '')
const cards = () => [...root.querySelectorAll('.note--suggested .note__text')].map(words)
const lines = () => [...root.querySelectorAll('h4, h5, .note--suggested .note__text')].map(words)
const press = async (label, card = root) => { [...card.querySelectorAll('button')].find(b => flat(b) === label).click(); await nextTick(); await nextTick() }
const cardOf = (text) => [...root.querySelectorAll('.note')].find(card => flat(card).includes(text))
const fill = async (value) => { const field = root.querySelector('textarea'); field.value = value; field.dispatchEvent(new Event('input')); await nextTick() }
const submit = async () => { root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true })); await nextTick() }

beforeEach(() => show())
afterEach(() => {
    app.unmount()
    root.remove()
})

it('shows what nobody has looked at, under the same headings as during the call', () => {
    expect(lines()).toEqual(['Suggestions of the AI', 'Decisions', 'Start im März', 'Der Umzug ist im Mai', 'Tasks', 'Miriam Kaya: zwei Angebote einholen (by Wed, Dec 30, 2026)', 'Notes', 'Das Budget reicht'])
    expect(flat(root)).toContain('Others only see what you accept.')
    expect(block.value).toMatchObject({ isShown: true, count: 4 })
})

it('says when it was said, to find the place in the transcript', () => {
    const time = cardOf('Der Umzug').querySelector('.note__time')
    expect(flat(time)).toBe('08:40')
    expect(time.tagName).toBe('SPAN') // The document is closed
})

it('tells if others see it as well', async () => {
    await change({ isShared: true })
    expect(flat(root)).toContain('Those who work on it see them too.')
})

it('is not there without a reason', async () => {
    app.unmount()
    await show({ suggestions: [] })
    expect(flat(root)).toBe('')
    expect(block.value.isShown).toBe(false)
})

describe('somebody goes through them', () => {
    it('accepting one takes it away at once, however long the document needs', async () => {
        await press('Accept', cardOf('Der Umzug'))
        expect(events).toEqual([['accept', MOVE]])
        expect(cards()).toHaveLength(3)
        expect(block.value.count).toBe(3)
        await press('Accept', cardOf('Start im März')) // nobody waits for the one before
        expect(cards()).toHaveLength(2)
        known.suggestions = [OFFERS, BUDGET]
        answer.forEach(resolve => resolve(true))
        await settle()
        expect(cards()).toHaveLength(2)
        expect(root.querySelector('[role=alert]')).toBeNull()
    })

    it('it comes back if that did not work, and a later one does not hide it', async () => {
        await press('Accept', cardOf('Der Umzug'))
        await press('Accept', cardOf('Start im März'))
        answer[0](false)
        await settle()
        known.suggestions = [MOVE, OFFERS, BUDGET]
        answer[1](true)
        await settle()
        expect(cards()).toContain('Der Umzug ist im Mai')
        expect(flat(root.querySelector('[role=alert]'))).toContain('This did not work just now.')
        await press('Dismiss', cardOf('Der Umzug'))
        expect(root.querySelector('[role=alert]')).toBeNull()
    })

    it('dismissing one', async () => {
        await press('Dismiss', cardOf('Das Budget'))
        expect(events).toEqual([['dismiss', BUDGET]])
        expect(cards()).not.toContain('Das Budget reicht')
    })

    it('… and bringing it back: a mistake leaves its place and a way back until something else is done', async () => {
        const before = lines()
        const button = [...cardOf('Der Umzug').querySelectorAll('button')].find(b => flat(b) === 'Dismiss')
        button.focus()
        button.click()
        await settle()
        expect(root.querySelector('.suggestions__dismissed').textContent).toContain('Dismissed: Der Umzug ist im Mai')
        expect(root.querySelector('[role=status]').textContent).toBe('Dismissed: Der Umzug ist im Mai')
        expect(document.activeElement.getAttribute('aria-label')).toContain('Accept: zwei Angebote')
        await press('Undo')
        await settle()
        expect([events.at(-1), lines()]).toEqual([['undismiss', MOVE], before])
        expect(document.activeElement.getAttribute('aria-label')).toBe('Accept: Der Umzug ist im Mai')
        await press('Dismiss', cardOf('Der Umzug'))
        await press('Change', cardOf('Das Budget'))
        expect(root.querySelector('.suggestions__dismissed')).toBeNull()
    })

    it('… also after all of them', async () => {
        await press('Dismiss all')
        await press('Yes, dismiss all')
        await settle()
        expect(flat(root)).toContain('There are no open suggestions any more. Undo')
        await press('Undo')
        await settle()
        expect(cards()).toHaveLength(4)
    })

    it('dismissing all of them in one go, but never by accident', async () => {
        await press('Dismiss all')
        expect(events).toEqual([])
        expect(flat(root)).toContain('Dismiss all 4 suggestions?')
        await press('No')
        expect(cards()).toHaveLength(4)
        await press('Dismiss all')
        ;[...root.querySelectorAll('button')].find(b => flat(b) === 'Yes, dismiss all').focus() // as a click does
        await press('Yes, dismiss all')
        await settle()
        expect(events).toEqual([['dismiss', START, BUDGET, MOVE, OFFERS]])
        expect(flat(root)).toContain('There are no open suggestions any more.')
        expect(root.contains(document.activeElement)).toBe(true)
        // Not worth a button of its own for a single one
        await change({ suggestions: [MOVE] })
        expect(flat(root)).not.toContain('Dismiss all')
    })

    it('… but not what was accepted a moment ago, and not what stands in an open form', async () => {
        await press('Accept', cardOf('Der Umzug'))
        await press('Change', cardOf('Start im März'))
        await press('Dismiss all')
        expect(flat(root)).toContain('Dismiss all 2 suggestions?')
        await press('Yes, dismiss all')
        expect(events.at(-1)).toEqual(['dismiss', BUDGET, OFFERS])
        expect(root.querySelector('textarea').value).toBe('Start im März')
    })

    it('every button says what it is about: a screen reader lists them without what stands around them', () => {
        const labels = [...cardOf('Der Umzug').querySelectorAll('.note__actions button')].map(b => b.getAttribute('aria-label'))
        expect(labels).toEqual(['Accept: Der Umzug ist im Mai', 'Change: Der Umzug ist im Mai', 'Dismiss: Der Umzug ist im Mai'])
    })

    it('changing one first, with the people of the call and what was said', async () => {
        await press('Change', cardOf('Der Umzug'))
        expect(events).toEqual([['edit']])
        expect(flat(root)).toContain('Said at 08:40: “Der Umzug ist also im Mai. Und das Budget reicht dafür.”')
        expect(root.querySelector('form .note__time')).toBeNull()
        await fill('Der Umzug ist am 3. Mai')
        await submit()
        expect(events.at(-1)).toEqual(['accept', MOVE, { ...MOVE, text: 'Der Umzug ist am 3. Mai' }])
        // What was typed stays until it is saved
        expect(root.querySelector('textarea').value).toBe('Der Umzug ist am 3. Mai')
        answer[0](false)
        await settle()
        expect(root.querySelector('textarea').value).toBe('Der Umzug ist am 3. Mai')
        expect(root.querySelector('[role=alert]')).toBeTruthy()
        await submit()
        known.suggestions = [OFFERS, BUDGET, START]
        answer[1](true)
        await settle()
        expect(root.querySelector('form')).toBeNull()
        expect(root.querySelector('[role=alert]')).toBeNull()
    })

    it('says so if somebody else is faster, below the buttons, so that they stay where they are', async () => {
        await press('Change', cardOf('Der Umzug'))
        await fill('Der Umzug ist am 3. Mai')
        expect(flat(root)).not.toContain('Somebody else')
        await change({ suggestions: [OFFERS, BUDGET, START], settled: { [MOVE.id]: 'accepted' } })
        const hint = root.querySelector('form .note__hint')
        expect(flat(hint)).toBe('Somebody else has just accepted this. If you accept yours, it takes the place of theirs.')
        expect(flat(root.querySelector('form [role=status]'))).toBe('Somebody else has just accepted this.')
        expect(hint.previousElementSibling.className).toContain('note__actions')
        expect(root.querySelector('textarea').value).toBe('Der Umzug ist am 3. Mai')
        await change({ settled: { [MOVE.id]: 'dismissed' } })
        expect(flat(root.querySelector('form .note__hint'))).toBe('Somebody else has just dismissed this.')
        // The own click is nobody else
        await submit()
        expect(root.querySelector('form .note__hint')).toBeNull()
        expect(flat(root.querySelector('form [role=status]'))).toBe('Saving …')
    })

    it('says how many notes wait, and shows them behind the others on a click', async () => {
        const held = [{ ...BUDGET, id: 'e', text: 'Der Lift geht wieder', at: 100, isHeld: true }, { ...BUDGET, id: 'f', text: 'Die Garage ist voll', at: 50, isHeld: true }]
        await change({ held })
        expect(cards()).toHaveLength(4)
        const line = root.querySelector('[data-held]')
        expect(flat(line)).toBe('2 more notes from the AI')
        line.focus()
        await press('2 more notes from the AI')
        expect(cards().slice(-3)).toEqual(['Das Budget reicht', 'Die Garage ist voll', 'Der Lift geht wieder'])
        expect(root.querySelector('[data-held]')).toBeNull()
        expect(document.activeElement.closest('.note').textContent).toContain('Die Garage ist voll')
        // One of them leaves its line where it stood
        await press('Dismiss', cardOf('Die Garage'))
        expect(lines().slice(-2)).toEqual(['Das Budget reicht', 'Der Lift geht wieder'])
        expect(cardOf('Das Budget').nextElementSibling.textContent).toContain('Dismissed: Die Garage ist voll')
    })

    it('does not say that nothing is open after "Dismiss all" as long as some wait', async () => {
        await change({ held: [{ ...BUDGET, id: 'e', isHeld: true }] })
        await press('Dismiss all')
        await press('Yes, dismiss all')
        await settle()
        expect(flat(root)).not.toContain('There are no open suggestions any more.')
        expect(flat(root.querySelector('.suggestions__hint'))).toBe('What stands below is still open. Undo')
        expect(flat(root.querySelector('[role=status]'))).toBe('What stands below is still open. One more note from the AI')
        await press('One more note from the AI')
        await press('Dismiss')
        expect(root.querySelector('[data-held]')).toBeNull()
    })

    it('is there if only such notes are left, and does not say that there is nothing', async () => {
        await change({ suggestions: [], held: [{ ...BUDGET, isHeld: true }] })
        expect(flat(root)).toContain('One more note from the AI')
        expect(flat(root)).not.toContain('There are no open suggestions any more.')
    })

    it('changing another one instead: every form has the words of its own suggestion', async () => {
        await press('Change', cardOf('Der Umzug'))
        await press('Change', cardOf('Start im März'))
        expect(root.querySelectorAll('form')).toHaveLength(1)
        expect(root.querySelector('textarea').value).toBe('Start im März')
        expect(cards()).toContain('Der Umzug ist im Mai')
        await fill('Start im April')
        await submit()
        expect(events.at(-1)).toEqual(['accept', START, { ...START, text: 'Start im April' }])
    })

    it('the whole form comes into view, not only the line with the cursor', async () => {
        const seen = []
        Element.prototype.scrollIntoView = function(options) { seen.push([this.tagName, options.block]) }
        const focused = vi.spyOn(HTMLElement.prototype, 'focus')
        await press('Change', cardOf('Der Umzug'))
        expect(seen).toEqual([['FORM', 'nearest']])
        expect(focused).toHaveBeenLastCalledWith({ preventScroll: true })
        focused.mockRestore()
        delete Element.prototype.scrollIntoView
    })

    it('its form opens where it was, also among others from the same moment', async () => {
        const all = ['eins', 'zwei', 'drei'].map((text, i) => ({ ...START, id: `n${i}`, text: `Beschluss ${text}` }))
        await change({ suggestions: all })
        await press('Change', cardOf('Beschluss eins'))
        const shown = () => [...root.querySelectorAll('.note')].map(card => card.querySelector('textarea')?.value ?? words(card.querySelector('.note__text')))
        expect(shown()).toEqual(['Beschluss eins', 'Beschluss zwei', 'Beschluss drei'])
        // The AI has found other words for it
        await change({ suggestions: [{ ...all[0], text: 'Anders' }, all[1], all[2]] })
        expect(shown()).toEqual(['Beschluss eins', 'Beschluss zwei', 'Beschluss drei'])
        // … or somebody else has taken it, and there are new ones
        await change({ suggestions: ['vier', 'fünf'].map((text, i) => ({ ...START, id: `m${i}`, text: `Beschluss ${text}` })) })
        expect(shown()).toEqual(['Beschluss eins', 'Beschluss vier', 'Beschluss fünf'])
    })

    it('what was said may come later, after a reload the document has to be read first', async () => {
        await change({ words: [] })
        await press('Change', cardOf('Der Umzug'))
        const field = root.querySelector('textarea')
        expect(flat(root)).not.toContain('Said at')
        await change({ words: SAID })
        expect(flat(root)).toContain('Said at 08:40: “Der Umzug ist also im Mai. Und das Budget reicht dafür.”')
        expect(root.querySelector('textarea')).toBe(field)
        // … and with it whoever has said it, if it becomes a task
        ;[...root.querySelectorAll('form fieldset label')].find(label => flat(label) === 'Task').click()
        await nextTick()
        expect(root.querySelector('.person-field input').value).toContain('Jonas Wolf')
    })

    it('or not after all', async () => {
        await press('Change', cardOf('Der Umzug'))
        await press('Cancel')
        expect(root.querySelector('form')).toBeNull()
        expect(cards()).toHaveLength(4)
    })

    it('keyboard users go on where they were', async () => {
        const button = [...cardOf('Der Umzug').querySelectorAll('button')].find(b => flat(b) === 'Accept')
        button.focus()
        button.click()
        await settle()
        expect(root.querySelector('.suggestions')).toBe(document.activeElement)
    })

    it('until none is left. Nothing jumps because of that.', async () => {
        await change({ suggestions: [] })
        expect(lines()).toEqual(['Suggestions of the AI'])
        expect(flat(root)).toContain('There are no open suggestions any more.')
        expect(block.value).toMatchObject({ isShown: true, count: 0 })
    })
})

describe('the AI reads what was said last', () => {
    it('and says so, and what has come of it', async () => {
        app.unmount()
        await show({ suggestions: [], aiState: 'working', hasRest: true })
        expect(flat(root)).toContain('The AI is still reading what was said last.')
        await press('Cancel')
        expect(events).toEqual([['skip']])
        await change({ suggestions: [MOVE, BUDGET], aiState: 'waiting', hasRest: false })
        expect(cards()).toHaveLength(2)
        expect(flat(root.querySelector('[role=status]'))).toBe('New suggestions: 2')
    })

    it('and also says so if it has found nothing: somebody who does not see the page waited for that', async () => {
        app.unmount()
        await show({ suggestions: [], aiState: 'working', hasRest: true })
        await change({ aiState: 'waiting', hasRest: false })
        expect(flat(root.querySelector('[role=status]'))).toBe('The AI has found nothing else.')
        // "Not any more" sounds as if there had been some
        expect(flat(root.querySelector('.suggestions__hint'))).toBe('The AI has found nothing else.')
        // Not if somebody has only stopped it
        app.unmount()
        await show({ suggestions: [], aiState: 'working', hasRest: true })
        await press('Cancel')
        await change({ aiState: 'waiting', hasRest: false })
        expect(flat(root.querySelector('[role=status]'))).toBe('')
        expect(flat(root.querySelector('.suggestions__hint'))).toBe('No open suggestions')
    })

    it('and counts what is new, also if somebody accepts one meanwhile', async () => {
        app.unmount()
        await show({ suggestions: [MOVE, OFFERS], aiState: 'working', hasRest: true })
        await change({ suggestions: [OFFERS] })
        await change({ suggestions: [OFFERS, BUDGET, START], aiState: 'waiting', hasRest: false })
        expect(flat(root.querySelector('[role=status]'))).toBe('New suggestions: 2')
    })

    it('or not yet, or without an answer', async () => {
        app.unmount()
        await show({ suggestions: [], hasRest: true })
        expect(flat(root)).toContain('The AI has not read yet what was said last.')
        await press('Let it read')
        await change({ aiState: 'failed' })
        expect(flat(root)).toContain('The AI did not answer.')
        await press('Try again')
        expect(events).toEqual([['read'], ['read']])
    })

    it('or the transcript could not be read', async () => {
        app.unmount()
        await show({ suggestions: [], hasRest: true, aiState: 'unreadable' })
        expect(flat(root)).toContain('The transcript of this call could not be opened.')
        await press('Try again')
        expect(events).toEqual([['read']])
    })

    it('and keyboard users stay there, although the buttons come and go', async () => {
        const focused = async (label, more) => {
            const button = [...root.querySelectorAll('button')].find(b => flat(b) === label)
            button.focus()
            button.click()
            await change(more)
            expect(document.activeElement).toBe(root.querySelector('.suggestions'))
        }
        await change({ hasRest: true })
        await focused('Let it read', { aiState: 'working' })
        await focused('Cancel', { aiState: 'waiting', hasRest: false })
        await change({ hasRest: true, aiState: 'working' })
        // The AI is done while "Cancel" has the focus
        await focused('Cancel', { suggestions: [MOVE], aiState: 'waiting', hasRest: false })
    })

    it('without disturbing somebody who writes', async () => {
        await press('Change', cardOf('Der Umzug'))
        await fill('Der Umzug ist am 3. Mai')
        const field = root.querySelector('textarea')
        await change({ suggestions: [OFFERS, BUDGET] })
        expect(root.querySelector('textarea')).toBe(field)
        expect(field.value).toBe('Der Umzug ist am 3. Mai')
    })
})

describe('somebody was still changing one when the call ended', () => {
    const typed = { ...MOVE, text: 'Der Umzug ist am' }

    it('goes on with it', async () => {
        app.unmount()
        await show({ unsaved: { note: typed, original: null, suggestion: MOVE } })
        expect(root.querySelector('textarea').value).toBe('Der Umzug ist am')
        expect(flat(root)).toContain('You were just writing this. It is not saved yet.')
        expect(cards()).toHaveLength(3)
        await fill('Der Umzug ist am 3. Mai')
        expect(events.at(-1)).toEqual(['unsaved', { note: { ...typed, text: 'Der Umzug ist am 3. Mai' }, original: null, suggestion: MOVE }])
        // It does not get lost by opening another one
        const [, change] = cardOf('Start im März').querySelectorAll('button')
        expect(change.disabled).toBe(true)
        await submit()
        expect(events.at(-1)).toEqual(['accept', MOVE, { ...typed, text: 'Der Umzug ist am 3. Mai' }])
        answer[0](true)
        await settle()
        expect(events.at(-1)).toEqual(['unsaved', null])
    })

    it('and leaves the words of the AI if they cancel', async () => {
        app.unmount()
        await show({ unsaved: { note: typed, original: null, suggestion: MOVE } })
        await press('Cancel')
        expect(events.at(-1)).toEqual(['unsaved', null])
        expect(cards()).toContain('Der Umzug ist im Mai')
    })
})

describe('after the AI has looked through the whole text', () => {
    it('one sentence says how to read what it has found', async () => {
        await show({ isLookedThrough: true })
        expect(root.textContent).toContain('take a proposal for a decision')
        expect(root.textContent).toContain('Only what you accept is kept.')
    })
    it('what does not fit stands above the buttons of that suggestion, with what was said', async () => {
        await show({ hintFor: ({ id }) => id === 'd' ? { reason: 'It sounds different.', passages: [{ name: 'Jonas Wolf', at: 300, text: 'Der Vorstand hat den Start beschlossen.' }] } : null })
        const [check, ...others] = root.querySelectorAll('.suggestions__check')
        expect(others).toEqual([])
        expect(check.textContent.replace(/\s+/g, ' ')).toContain('Please check: It sounds different. Jonas Wolf, 05:00: “Der Vorstand hat den Start beschlossen.”')
        expect(check.nextElementSibling.className).toContain('note__actions')
    })
})

it('opens the form of a suggestion with what was settled later, and is accepted as somebody saves it', async () => {
    const quote = { name: 'Jonas', at: 900, text: '', around: [{ name: 'Jonas', text: 'Im Juni bin ich auf Urlaub.', isIt: true }] }
    await change({ later: { of: ({ id }) => id === 'a' ? { note: MOVE, now: 'Der Umzug ist im Juni', at: 900, quote } : null } })
    await new Promise(resolve => setTimeout(resolve, 5)) // Vue ignores a click in the very millisecond in which a button appears below something that listens as well
    await press('Change …', cardOf('Umzug'))
    expect(root.querySelector('form textarea').value).toBe('Der Umzug ist im Juni')
    expect(flat(root)).toContain(`Until now: ${MOVE.text}`)
    expect(flat(root)).toContain('Jonas, 15:00: “Im Juni bin ich auf Urlaub.”')
    await press('Cancel')
    expect(flat(cardOf('Umzug'))).toContain('they may have said')
})

it('says so if something else was settled later than a suggestion says', async () => {
    const quote = { name: 'Jonas', at: 900, text: '', around: [{ name: 'Jonas', text: 'Dann doch im Juni.', isIt: true }] }
    const later = { of: ({ id }) => id === 'a' ? { note: MOVE, now: 'Der Umzug ist im Juni', at: 900, quote } : id === 'd' ? { note: START, now: null, at: 900, quote: { ...quote, text: 'Dann lassen wir den Start.' } } : null, leave: vi.fn(async () => {}) }
    await change({ later })
    expect(flat(cardOf('Umzug'))).toContain('Later in the conversation, they may have said: Der Umzug ist im Juni')
    await press('Leave as it is', cardOf('Umzug'))
    expect(later.leave).toHaveBeenCalledWith(MOVE)
    // Dropped: that is the same as dismissing it, with the way back
    await press('Remove', cardOf('Start im März'))
    expect(events.at(-1)).toEqual(['dismiss', START])
    expect(flat(root)).toContain('Dismissed: Start im März')
})
