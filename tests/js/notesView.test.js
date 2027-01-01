import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, h, nextTick, ref, shallowReactive } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({ platformName: 'Cloud' }) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'jonas', displayName: 'Jonas Wolf' }) }))
vi.mock('@nextcloud/axios', () => ({ default: { post: async () => ({ data: { contacts: [] } }) } }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: vi.fn() }))
vi.mock('@nextcloud/vue', async () => {
    const { defineComponent, h } = await import('vue')
    const element = tag => defineComponent({ setup: (props, { slots, attrs }) => () => h(tag, attrs, Object.values(slots).map(slot => slot())) })
    const NcButton = defineComponent({ setup: (props, { slots, attrs }) => () => h('button', { type: 'button', ...attrs }, Object.values(slots).map(slot => slot())) })
    return { NcAvatar: element('i'), NcButton, NcLoadingIcon: element('i'), NcNoteCard: element('div'), NcPopover: { props: ['shown'], emits: ['update:shown'], render() { return h('div', [h('div', { onClick: () => this.$emit('update:shown', !this.shown) }, this.$slots.trigger()), this.shown ? this.$slots.default() : null]) } } }
})

import { createFakeTiptap } from './fakeTiptap.js'
import NotesView from '../../src/components/NotesView.vue'
import { useLiveNotes } from '../../src/composables/useLiveNotes.js'
import { addNote, readNotes, removeNote } from '../../src/utils/notesDocument.js'
import { appendSection } from '../../src/utils/transcriptDocument.js'

let app
let root
let editor
const instance = { value: null, __v_isRef: true }
let live
let answer
let props
let running // what people are saying right now
const events = []

const text = () => root.textContent.replace(/\s+/g, ' ')
const button = (label) => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === label || b.getAttribute('aria-label') === label)
const click = async (label) => { expect(button(label), label).toBeTruthy(); button(label).click(); await nextTick() }
const field = (label) => document.getElementById([...root.querySelectorAll('label')].find(l => l.htmlFor && l.textContent.trim() === label).htmlFor)
/** What the note is; the chosen one with a star */
const kinds = () => [...root.querySelectorAll('form fieldset label')].map(l => `${l.querySelector('input').checked ? '*' : ''}${l.textContent.trim()}`)
const chooseKind = async (name) => { [...root.querySelectorAll('form fieldset label')].find(l => l.textContent.trim() === name).click(); await nextTick() }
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
const arrive = async (reply) => { live.refresh(); answer(reply); await new Promise(r => setTimeout(r)); await nextTick() }
/** … and somebody has a look at the new ones, with the mouse */
const suggest = async (reply) => {
    await arrive(reply)
    root.querySelector('.notes__new')?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await nextTick()
    await nextTick()
}

beforeEach(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 14, 9) }) // a Monday
    const storage = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) } }
    vi.stubGlobal('localStorage', storage())
    vi.stubGlobal('sessionStorage', storage())
    running = []
    editor = createFakeTiptap()
    editor.commands.setContent('<h1>Budgetrunde</h1><hr>')
    appendSection(editor, { text: 'Uns fehlen zwei Angebote. Die hole ich bis Mittwoch ein. Gut.', startTime: 740, endTime: 750 }, '@Miriam Kaya')
    live = useLiveNotes({ inDocument: (change, ...args) => change(editor, ...args), listRunning: () => running, runTask: () => new Promise((resolve) => { answer = resolve }) })
    live.hasAi.value = true
    live.open(7)
    events.length = 0
    props = shallowReactive({ live, people: ['Miriam Kaya', 'Jonas Wolf'].map(name => ({ key: name, name, user: null })), summaryBot: null, isClosing: false, isPosting: false, hasPostFailed: false })
    root = document.body.appendChild(document.createElement('div'))
    app = createApp({ render: () => h(NotesView, { ...props, ref: instance, onPost: list => events.push(list ? list.map(note => note.text) : 'post'), onFinish: () => events.push('finish'), onBack: () => events.push('back'), onGoto: at => events.push(at) }) })
    app.mount(root)
    await nextTick()
})
afterEach(() => {
    app.unmount()
    root.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

it('leaves the cursor in the form, whatever the AI answers meanwhile: otherwise the keys would control Talk', async () => {
    const answers = (...texts) => `### 1 Decisions\n${texts.map(text => `${text} [00:12:20]`).join('\n')}`
    await suggest(answers('Zwei Angebote fehlen uns', 'Gute Stimmung herrscht', 'Mittwoch ist der Termin'))
    await click('Change')
    await fill('Decision', 'Es fehlen zwei')
    field('Decision').focus()
    const textarea = field('Decision')
    const shown = () => [...root.querySelectorAll('.note')].map(card => card.querySelector('textarea')?.value ?? [...card.querySelector('.note__text').childNodes].find(({ nodeType, data }) => nodeType === 3 && data.trim()).data.trim())
    expect(shown()).toEqual(['Es fehlen zwei', 'Gute Stimmung herrscht', 'Mittwoch ist der Termin'])
    // Other words for it, and one is new
    await suggest(answers('Wir haben ein Problem mit den Angeboten', 'Die Stimmung ist gut', 'Am Mittwoch ist es so weit'))
    expect(document.activeElement).toBe(textarea)
    // … and now without it
    await suggest(answers('Gute Laune überall', 'Mittwoch passt allen'))
    expect(document.activeElement).toBe(textarea)
    expect(textarea.value).toBe('Es fehlen zwei')
    expect(shown()[0]).toBe('Es fehlen zwei')
})

describe('a name that is still being typed is kept, whatever becomes of the form', () => {
    const typeName = async (name) => { const who = root.querySelector('.person-field input'); who.focus(); who.value = name; who.dispatchEvent(new Event('input')); await nextTick(); await nextTick() }

    it('not the proposed person', async () => {
        await click('Task')
        expect(person()).toBe('Miriam Kaya')
        await typeName('Omar Haddad')
        expect(instance.value.unsaved().note).toMatchObject({ person: 'Omar Haddad', text: expect.stringContaining('Die hole ich ein.') })
        // Another button leads back to the form instead of taking its place
        await instance.value.capture('decision')
        expect(person()).toBe('Omar Haddad')
    })

    it('also without a task so far, and it stands in the form afterwards', async () => {
        await click('Task')
        await fill('Task', '')
        expect(instance.value.unsaved()).toBeNull() // Miriam was only proposed
        await typeName('Omar')
        const unsaved = instance.value.unsaved()
        expect(unsaved.note).toMatchObject({ kind: 'task', person: 'Omar', text: '' })
        await instance.value.resume(unsaved)
        expect([person(), field('Task').value]).toEqual(['Omar', ''])
    })

    it('and so is a date without a task, which leaves nothing behind once it is saved', async () => {
        await click('Task')
        await fill('Task', '')
        await fill('By when (optional)', '2027-03-15')
        const unsaved = instance.value.unsaved()
        expect(unsaved.note).toMatchObject({ kind: 'task', text: '', due: '2027-03-15' })
        await instance.value.resume(unsaved)
        expect(field('By when (optional)').value).toBe('2027-03-15')
        await fill('Task', 'Kuchen backen')
        await submit()
        const saved = live.notes.value.find(({ text }) => text.includes('Kuchen'))
        expect(saved.text).toMatch(/^Kuchen backen \(by .*15.*2027\)$/)
        expect(instance.value.unsaved()).toBeNull()
        expect('due' in saved).toBe(false)
    })

    it('tells where the cursor was, but not if it was in the text', async () => {
        await click('Task')
        await typeName('Omar')
        expect(instance.value.unsaved().field).toBe('person')
        field('Task').focus()
        await nextTick()
        expect(instance.value.unsaved().field).toBeUndefined()
    })

    it('as nobody, if somebody has emptied the field', async () => {
        await click('Task')
        await typeName('')
        expect(instance.value.unsaved().note.person).toBe('')
    })

    it('others do not read half a name, only whom it was for before', async () => {
        const told = vi.spyOn(live, 'tellWriting')
        await click('Task')
        await typeName('Oma')
        expect(told.mock.lastCall[0]).toEqual({ kind: 'task', person: 'Miriam Kaya' })
    })
})

it('every entry stays the same element, whatever comes or goes above: it may be under the mouse', async () => {
    const cardOf = (words) => [...root.querySelectorAll('.note')].find(card => card.textContent.includes(words))
    live.add({ kind: 'point', text: 'Der Aufzug ist kaputt', person: '', at: 745 })
    live.setAi(true)
    await suggest('### 3 Key points\nDas Budget reicht [00:12:20]')
    const [note, suggestion] = [cardOf('Der Aufzug'), cardOf('Das Budget')]
    addNote(editor, { kind: 'point', text: 'Die Kantine ist zu', person: '', at: 100 })
    addNote(editor, { kind: 'decision', text: 'Start im März', person: '', at: 740 })
    live.tick()
    await suggest('### 1 Decisions\nHomeoffice bleibt [00:12:20]\n### 3 Key points\nDas Budget reicht [00:12:20]')
    expect(text()).toContain('Homeoffice bleibt')
    expect([cardOf('Der Aufzug') === note, cardOf('Das Budget') === suggestion]).toEqual([true, true])
    // … also with other words
    live.change(live.notes.value.find(({ text }) => text.includes('Aufzug')), { kind: 'point', text: 'Der Aufzug ist seit Montag kaputt', person: '', at: 745 })
    await nextTick()
    expect(cardOf('Der Aufzug ist seit Montag kaputt')).toBe(note)
})

describe('writing down by hand', () => {
    it('takes the last sentence, which can be changed before others see it', async () => {
        expect(text()).toContain('Nothing has been written down yet')
        await click('Task')
        expect(person()).toContain('Miriam Kaya')
        expect(field('Task').value).toBe('Die hole ich ein.')
        expect(field('By when (optional)').value).toBe('2026-12-16')
        expect(document.activeElement).toBe(field('Task'))
        expect(text()).toContain('Said at 12:20: “Die hole ich bis Mittwoch ein. Gut.”')
        expect(readNotes(editor)).toEqual([])
        await fill('Task', 'zwei Angebote\neinholen')
        await choosePerson('Jonas Wolf')
        await submit()
        expect(readNotes(editor)).toEqual([{ kind: 'task', text: 'zwei Angebote einholen (by Wed, Dec 16, 2026)', person: 'Jonas Wolf', userId: 'jonas', at: 740 }])
        expect(text()).toMatch(/Tasks\s*Jonas Wolf: zwei Angebote einholen/)
        expect(root.querySelector('form')).toBeNull()
        // Keyboard users do not start over at the top of the page
        expect(root.contains(document.activeElement)).toBe(true)
    })

    it('knows until when a task has to be done', async () => {
        await click('Task')
        await fill('Task', 'zwei Angebote einholen')
        await fill('By when (optional)', '2026-12-30')
        await submit()
        const text = 'zwei Angebote einholen (by Wed, Dec 30, 2026)'
        expect(readNotes(editor)).toEqual([{ kind: 'task', text, person: 'Miriam Kaya', at: 740 }])
        await click(`Change: ${text}`)
        expect(field('Task').value).toBe('zwei Angebote einholen')
        expect(field('By when (optional)').value).toBe('2026-12-30')
        await fill('By when (optional)', '')
        await submit()
        expect(readNotes(editor)[0].text).toBe('zwei Angebote einholen')
        await click('Decision')
        expect(root.querySelector('.person-field')).toBeNull()
        expect(root.querySelector('form input[type=date]')).toBeNull()
    })

    it('also if somebody types it: nobody has to look up which day Friday is', async () => {
        await click('Task')
        await fill('Task', 'Räume buchen bis Freitag')
        await submit()
        expect(readNotes(editor).at(-1).text).toBe('Räume buchen (by Fri, Dec 18, 2026)')
        // … unless they have chosen a date, or the words have no single meaning
        await click('Task')
        await fill('Task', 'Angebote vergleichen bis Freitag')
        await fill('By when (optional)', '2026-12-21')
        await submit()
        expect(readNotes(editor).at(-1).text).toContain('Dec 21, 2026')
        await click('Task')
        await fill('By when (optional)', '')
        await fill('Task', 'Plan zeichnen bis nächste Woche')
        await submit()
        expect(readNotes(editor).at(-1).text).toBe('Plan zeichnen bis nächste Woche (KW 52)')
    })

    it('“next week” gets its number, so that the minutes still tell which one it was, and whoever does not want it can take it away', async () => {
        await click('Decision')
        await fill('Decision', 'Die Schulung ist nächste Woche')
        await submit()
        const written = 'Die Schulung ist nächste Woche (KW 52)'
        expect(readNotes(editor).at(-1).text).toBe(written)
        await click(`Change: ${written}`)
        await fill('Decision', 'Die Schulung ist nächste Woche')
        await submit()
        expect(readNotes(editor).at(-1).text).toBe('Die Schulung ist nächste Woche')
    })

    it('… but not between the words and a date somebody has chosen, otherwise nobody finds the date again', async () => {
        await click('Task')
        await fill('Task', 'Angebote einholen, spätestens nächste Woche')
        await fill('By when (optional)', '2026-12-23')
        await submit()
        const written = 'Angebote einholen, spätestens nächste Woche (by Wed, Dec 23, 2026)'
        expect(readNotes(editor).at(-1).text).toBe(written)
        await click(`Change: ${written}`)
        expect(field('By when (optional)').value).toBe('2026-12-23')
    })

    it('… but whoever only corrects a letter keeps the date, whatever else the text says about days', async () => {
        const words = 'Klären, ob der Sal bis Freitag frei ist'
        live.add({ kind: 'task', text: `${words} (by Tue, Dec 15, 2026)`, person: '', at: 740 })
        await nextTick()
        await click(`Change: ${words} (by Tue, Dec 15, 2026)`)
        expect(field('By when (optional)').value).toBe('2026-12-15')
        await fill('Task', words.replace('Sal', 'Saal'))
        await submit()
        expect(readNotes(editor).at(-1).text).toBe('Klären, ob der Saal bis Freitag frei ist (by Tue, Dec 15, 2026)')
        // Another day is meant
        await click('Change: Klären, ob der Saal bis Freitag frei ist (by Tue, Dec 15, 2026)')
        await fill('Task', 'Klären, ob der Saal frei ist, bis Mittwoch')
        await submit()
        expect(readNotes(editor).at(-1).text).toBe('Klären, ob der Saal frei ist (by Wed, Dec 16, 2026)')
    })

    it('and the same for whoever writes the name in front, as people do', async () => {
        await click('Task')
        expect(person()).toContain('Miriam Kaya')
        await fill('Task', 'Jonas Wolf: Räume buchen')
        await submit()
        expect(readNotes(editor).at(-1)).toMatchObject({ person: 'Jonas Wolf', text: expect.stringMatching(/^Räume buchen/) })
    })

    it('keeps two tasks apart that have the same date', async () => {
        for (const task of ['Raum buchen', 'Einladung schicken']) {
            await click('Task')
            await fill('Task', task)
            await fill('By when (optional)', '2026-12-30')
            await submit()
        }
        const [room, invitation] = readNotes(editor)
        expect([room.text, invitation?.text]).toEqual(['Raum buchen (by Wed, Dec 30, 2026)', 'Einladung schicken (by Wed, Dec 30, 2026)'])
        await live.claim([room])
        removeNote(editor, room)
        live.tick()
        await nextTick()
        expect(live.chatState(live.notes.value[0])).toBeNull()
    })

    it('leaves a date as somebody else has written it, unless it changes', async () => {
        addNote(editor, { kind: 'task', text: 'Raum buchen (bis 30.12.2026)', person: '', at: 740 })
        live.tick()
        await nextTick()
        await click('Change: Raum buchen (bis 30.12.2026)')
        expect(field('By when (optional)').value).toBe('2026-12-30')
        await fill('Task', 'Raum für 20 Personen buchen')
        await submit()
        expect(readNotes(editor)[0].text).toBe('Raum für 20 Personen buchen (bis 30.12.2026)')
        await click('Change: Raum für 20 Personen buchen (bis 30.12.2026)')
        await fill('By when (optional)', '2027-01-08')
        await submit()
        expect(readNotes(editor)[0].text).toBe('Raum für 20 Personen buchen (by Fri, Jan 8, 2027)')
    })

    it('has a place for what is neither a decision nor a task nor a question', async () => {
        const kinds = () => [...root.querySelectorAll('[role=group] button')].map(b => b.textContent.trim())
        expect(kinds()).toEqual(['Decision', 'Task', 'Open question', 'Note'])
        await click('Note')
        // "Die hole ich bis Mittwoch ein" is a task
        expect(field('Note').value).toBe('Uns fehlen zwei Angebote.')
        expect(root.querySelector('.person-field')).toBeNull() // nobody has to do anything
        await fill('Note', 'Das Budget beträgt 40.000 Euro')
        await submit()
        expect(readNotes(editor)).toEqual([{ kind: 'point', text: 'Das Budget beträgt 40.000 Euro', person: '', at: 740 }])
        expect(text()).toMatch(/Notes\s*Das Budget beträgt 40\.000 Euro/)
    })

    it('invites to write: the sentence is only a proposal that goes with the first letter', async () => {
        const selected = (label) => field(label).value.slice(field(label).selectionStart, field(label).selectionEnd)
        expect(text()).toContain('Write down the following:')
        await click('Note')
        expect(selected('Note')).toBe('Uns fehlen zwei Angebote.')
        await submit()
        // Whoever changes something goes on at its end
        await click('Change: Uns fehlen zwei Angebote.')
        expect(selected('Note')).toBe('')
        expect(field('Note').selectionStart).toBe(field('Note').value.length)
    })

    it('needs a text, and can be cancelled', async () => {
        await click('Decision')
        await fill('Decision', '  ')
        await submit()
        expect(readNotes(editor)).toEqual([])
        root.querySelector('form').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await nextTick()
        expect(root.querySelector('form')).toBeNull()
        expect(readNotes(editor)).toEqual([])
    })
})

/** The finished text comes a second or two after the voice, but people press the button at once */
it('whoever does not see the form gets to know in the field for the text who has the task: the field for that is in front of it', async () => {
    await click('Task')
    const hint = (label) => field(label).getAttribute('aria-describedby').split(' ').map(id => document.getElementById(id).textContent).join(' ').trim()
    expect(hint('Task')).toBe('Who: Miriam Kaya')
    await click('Remove Miriam Kaya')
    expect(hint('Task')).toBe('Who: nobody so far')
    await chooseKind('Note')
    expect(hint('Note')).toBe('')
})

it('below the form stands what was said about it, also for somebody who writes down something else than was proposed', async () => {
    appendSection(editor, { text: 'Dann sage ich der Leasingfirma Bescheid.', startTime: 800, endTime: 806 }, '@Jonas Wolf')
    appendSection(editor, { text: 'Die neue Adresse schicke ich an die Druckerei.', startTime: 820, endTime: 826 }, '@Miriam Kaya')
    live.tick()
    await click('Task')
    expect(text()).toContain('Said at 13:40: “Die neue Adresse')
    await fill('Task', 'Leasingfirma wegen des Kopierers Bescheid geben')
    await vi.waitFor(() => expect(text()).toContain('Said at 13:20: “Dann sage ich der Leasingfirma Bescheid.”'))
    // The buttons do not move for that: they stand above it
    const form = root.querySelector('form')
    expect(form.querySelector('.note__actions').compareDocumentPosition(form.querySelector('.note__quote'))).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    await submit()
    expect(readNotes(editor).at(-1)).toMatchObject({ text: 'Leasingfirma wegen des Kopierers Bescheid geben', at: 800 })
})

it('the same button proposes the next one, not what was just written down with it', async () => {
    appendSection(editor, { text: 'Ich reserviere den großen Saal für beide Tage.', startTime: 800, endTime: 806 }, '@Jonas Wolf')
    appendSection(editor, { text: 'Ich verschicke noch heute die Einladungen an alle.', startTime: 820, endTime: 826 }, '@Miriam Kaya')
    live.tick()
    await click('Task')
    expect(field('Task').value).toContain('Einladungen')
    await fill('Task', 'Einladungen zu den Schulungen verschicken') // in one's own words
    await submit()
    await click('Task')
    expect([person(), field('Task').value]).toEqual([expect.stringContaining('Jonas Wolf'), expect.stringContaining('Saal')])
    // The other one can still be chosen: two things may have been said in one sentence
    expect(root.querySelector('.note__others').textContent).toContain('Einladungen')
    await submit()
    // A decision about it is something else
    await click('Decision')
    expect(root.querySelector('.note__others').textContent).toContain('Einladungen')
})

it('the proposal tells at once which week it is: what somebody sees is what they save', async () => {
    appendSection(editor, { text: 'Gut, dann beschließen wir, dass die Schulung nächste Woche beginnt.', startTime: 800, endTime: 806 }, '@Jonas Wolf')
    live.tick()
    await click('Decision')
    const proposed = field('Decision').value
    expect(proposed).toContain('die Schulung nächste Woche (KW 52) beginnt')
    // Most people replace it with their own words, about the same week
    await fill('Decision', 'Beginn der Schulung: nächste Woche')
    await submit()
    expect(readNotes(editor).at(-1).text).toBe('Beginn der Schulung: nächste Woche (KW 52)')
    // The same button proposes the next one, so it is known although the number was never said
    await click('Decision')
    expect(field('Decision').value).not.toContain('Schulung')
})

it('until when a task has to be done often stands in the answer, and the form knows it', async () => {
    appendSection(editor, { text: 'Miriam, schickst du bitte die neue Adresse an die Druckerei?', startTime: 800, endTime: 806 }, '@Jonas Wolf')
    appendSection(editor, { text: 'Ja, das mache ich bis Freitag.', startTime: 808, endTime: 811 }, '@Miriam Kaya')
    live.tick()
    await click('Task')
    expect([person(), field('Task').value, field('By when (optional)').value]).toEqual([expect.stringContaining('Miriam Kaya'), 'Die neue Adresse an die Druckerei schicken', '2026-12-18'])
})

describe('somebody is in the middle of writing', () => {
    beforeEach(async () => {
        live.add({ kind: 'decision', text: 'Umzug im Juni', person: '', at: 740 })
        live.setAi(true)
        await suggest('### 1 Decisions\nGute Stimmung herrscht [00:12:20]\nMittwoch ist der Termin [00:12:20]')
        await click('Note')
        await fill('Note', 'Das Budget re')
    })
    const cardOf = words => [...root.querySelectorAll('.note--suggested')].find(card => card.textContent.includes(words))
    const press = async (card, label) => { [...card.querySelectorAll('button')].find(b => b.textContent.trim() === label).click(); await nextTick(); await nextTick() }

    it('and accepts or dismisses a suggestion meanwhile: nothing typed gets lost, and the cursor is back', async () => {
        await press(cardOf('Gute Stimmung'), 'Accept')
        expect(field('Note').value).toBe('Das Budget re')
        expect(document.activeElement).toBe(field('Note'))
        await press(cardOf('Mittwoch'), 'Dismiss')
        expect(field('Note').value).toBe('Das Budget re')
        expect(readNotes(editor).map(note => note.text)).toContain('Gute Stimmung herrscht')
    })

    it('then another entry cannot take the place of the form', async () => {
        expect(button('Change: Umzug im Juni').disabled).toBe(true)
        await click('Cancel')
        expect(button('Change: Umzug im Juni').disabled).toBe(false)
        // Whoever has only looked at the proposal loses nothing
        await click('Note')
        expect(button('Change: Umzug im Juni').disabled).toBe(false)
    })
})

describe('without a mouse, or without seeing the screen', () => {
    const status = () => root.querySelector('.notes > [role=status]').textContent
    const focused = () => { const e = document.activeElement; return (e.getAttribute('aria-label') || e.textContent).replace(/\s+/g, ' ').trim() }
    const wait = () => new Promise(resolve => setTimeout(resolve))

    it('it is said that an entry was written down, and the next one can follow at once', async () => {
        button('Task').focus()
        await click('Task')
        await fill('Task', 'Angebote einholen')
        await submit()
        await wait()
        expect(status()).toMatch(/^Written down: Miriam Kaya: Angebote einholen/)
        expect(focused()).toBe('Task')
        await click('Task')
        await fill('Task', 'Angebote einholen')
        await submit()
        await wait()
        expect(status()).toMatch(/^Written down: /)
        await click('Note')
        await click('Cancel')
        await wait()
        expect(focused()).toBe('Note')
    })

    it('switching on the suggestions is confirmed, and the focus does not get lost with the button', async () => {
        button('Switch on suggestions').focus()
        await click('Switch on suggestions')
        await wait()
        expect(status()).toBe('Suggestions are switched on.')
        expect(focused()).toBe('Switch off the suggestions of the AI')
        await click('Switch off the suggestions of the AI')
        await wait()
        expect(status()).toBe('Suggestions are switched off.')
        expect(focused()).toBe('Switch on suggestions')
    })

    it('it is said that something is in the chat now', async () => {
        live.add({ kind: 'decision', text: 'Umzug im Juni', person: '', at: 740 })
        props.isPosting = true
        await nextTick()
        props.isPosting = false
        await wait()
        expect(status()).toBe('It is in the chat now.')
        props.isPosting = true
        await nextTick()
        Object.assign(props, { isPosting: false, hasPostFailed: true }) // that has an alert of its own
        await wait()
        expect(status()).not.toBe('The message could not be sent.')
    })

    it('whoever has changed an entry is back at it', async () => {
        live.add({ kind: 'decision', text: 'Umzug im Juni', person: '', at: 740 })
        await nextTick()
        await click('Change: Umzug im Juni')
        await fill('Decision', 'Umzug im Juli')
        await submit()
        await wait()
        expect(focused()).toBe('Change: Umzug im Juli')
        await click('Change: Umzug im Juli')
        await click('Cancel')
        await wait()
        expect(focused()).toBe('Change: Umzug im Juli')
    })

    it('going through the suggestions leads from one to the next', async () => {
        live.setAi(true)
        await suggest('### 1 Decisions\nZwei Angebote fehlen [00:12:20]\nMittwoch ist der Termin [00:12:20]\nGute Stimmung herrscht [00:12:20]')
        const cards = () => [...root.querySelectorAll('.note--suggested')]
        const texts = cards().map(card => card.querySelector('.note__text').textContent.trim())
        const inCard = (words) => cards().find(card => card.textContent.includes(words))?.contains(document.activeElement)
        cards()[0].querySelectorAll('button')[1].focus()
        await click('Dismiss')
        await wait()
        expect(inCard(texts[1].slice(0, 12))).toBe(true)
        cards()[0].querySelector('.note__actions button').click()
        await wait()
        expect(status()).toMatch(/^Written down: /)
        expect(inCard(texts[2].slice(0, 12))).toBe(true)
    })
})

it('people find their own tasks at once', async () => {
    live.add({ kind: 'task', text: 'Angebote einholen', person: 'Jonas Wolf', at: 740 })
    live.add({ kind: 'task', text: 'Räume buchen', person: 'Miriam Kaya', at: 745 })
    live.add({ kind: 'decision', text: 'Umzug im Juni', person: '', at: 746 })
    await nextTick()
    const mine = [...root.querySelectorAll('.note')].filter(card => card.textContent.includes('for you'))
    expect(mine.map(card => card.querySelector('.note__text').textContent.includes('Angebote einholen'))).toEqual([true])
})

describe('the proposal is not what somebody means', () => {
    const others = () => [...root.querySelectorAll('.note__others button')].map(b => b.textContent.replace(/\s+/g, ' ').trim())
    beforeEach(() => {
        appendSection(editor, { text: 'Für den Umzug sind 5.000 Euro reserviert.', startTime: 760, endTime: 766 }, 'Jonas Wolf')
        appendSection(editor, { text: 'Was machen wir mit dem alten Kopierer?', startTime: 768, endTime: 771 }, 'Miriam Kaya')
    })

    it('it is written as people write it down, and what was really said stands below', async () => {
        appendSection(editor, { text: 'Ja, ich bestelle die Tische bis spätestens fünfzehnten Jänner.', startTime: 775, endTime: 780 }, 'Jonas Wolf')
        await click('Task')
        expect(field('Task').value).toBe('Die Tische bestellen')
        expect([person(), field('By when (optional)').value]).toEqual([expect.stringContaining('Jonas Wolf'), '2027-01-15'])
        expect(root.querySelector('.note__quote').textContent).toContain('Ja, ich bestelle die Tische bis spätestens fünfzehnten Jänner.')
        await click('Cancel')
        await click('Note')
        expect(field('Note').value).toBe('Für den Umzug sind 5.000 Euro reserviert.')
    })

    it('what else was just said is one click away', async () => {
        await click('Note')
        expect(field('Note').value).toBe('Für den Umzug sind 5.000 Euro reserviert.')
        expect(others()).toEqual([
            'Miriam Kaya: Was machen wir mit dem alten Kopierer?',
            'Miriam Kaya: Die hole ich bis Mittwoch ein.',
            'Miriam Kaya: Uns fehlen zwei Angebote.',
        ])
        root.querySelector('.note__others button').click()
        await new Promise(resolve => setTimeout(resolve))
        expect(field('Note').value).toBe('Was machen wir mit dem alten Kopierer?')
        expect(document.activeElement).toBe(field('Note'))
        await submit()
        expect(readNotes(editor).at(-1)).toMatchObject({ kind: 'point', text: 'Was machen wir mit dem alten Kopierer?', at: 768 })
    })

    it('a task takes its person and its date along', async () => {
        await click('Task')
        ;[...root.querySelectorAll('.note__others button')].find(b => b.textContent.includes('bis Mittwoch'))?.click()
        await nextTick()
        expect(person()).toContain('Miriam Kaya')
        expect(field('By when (optional)').value).toBe('2026-12-16')
    })

    it('nothing of it for whoever has begun to write, or corrects an entry', async () => {
        await click('Note')
        await fill('Note', 'Etwas Eigenes')
        expect(others()).toEqual([])
        await submit()
        await click('Change: Etwas Eigenes')
        expect(others()).toEqual([])
    })
})

describe('several people write things down', () => {
    const PETRA = { id: 'p', by: 'Petra Wallner', kind: 'task', person: 'Jonas Wolf', beat: 1 }

    it('what somebody else is writing stands right above the buttons, before both write the same', async () => {
        expect(root.querySelector('.others')).toBeNull()
        live.others.value = [PETRA, { id: 'k', by: 'Karim Haddad', kind: 'question', person: '', beat: 1 }]
        await nextTick()
        const footer = root.querySelector('.notes__footer')
        expect(footer.textContent.replace(/\s+/g, ' ')).toMatch(/Petra Wallner is writing down a task for Jonas Wolf.*Karim Haddad is writing down an open question.*Write down the following:/)
        live.others.value = []
        await nextTick()
        expect(root.querySelector('.others')).toBeNull()
    })

    it('what somebody else has just added stands out for a moment, one\'s own does not', async () => {
        const fresh = () => [...root.querySelectorAll('.note--fresh')].map(card => card.querySelector('.note__text').textContent.trim())
        await click('Note')
        await fill('Note', 'Das Budget reicht')
        await submit()
        await new Promise(resolve => setTimeout(resolve))
        addNote(editor, { kind: 'decision', text: 'Start im März', person: '', at: null })
        live.tick()
        await nextTick()
        expect(fresh()).toEqual(['Start im März'])
    })

    it('nothing stands out for somebody who has just come: for them everything is new', async () => {
        addNote(editor, { kind: 'decision', text: 'Start im März', person: '', at: null })
        addNote(editor, { kind: 'point', text: 'Das Budget reicht', person: '', at: null })
        live.tick()
        await nextTick()
        expect(root.querySelectorAll('.note')).toHaveLength(2)
        expect(root.querySelector('.note--fresh')).toBeNull()
    })

    it('and also whoever has a form open sees it beside the buttons, before saving the same once more', async () => {
        const KARIM = { id: 'k', by: 'Karim Haddad', kind: 'question', person: '', beat: 1 }
        const ANNA = { id: 'a', by: 'Anna Berger', kind: 'task', person: 'Miriam Kaya', beat: 1 }
        props.isShared = true
        await click('Task')
        // Its place is there from the beginning, so the buttons stay where they are
        const place = root.querySelector('form .note__actions [role=status]')
        const tells = async (...others) => { live.others.value = others; await nextTick(); return place.textContent.trim() }
        expect(place.className).not.toContain('hidden-visually')
        // Something else is no reason to look up
        expect(await tells(KARIM, PETRA)).toBe('')
        expect(await tells(KARIM, PETRA, ANNA)).toBe('Anna Berger is probably writing this down as well')
        await choosePerson('Jonas Wolf')
        expect(place.textContent.trim()).toBe('Petra Wallner is probably writing this down as well')
        // Nobody knows for whom it is
        expect(await tells({ ...PETRA, person: '' })).toBe('Petra Wallner is writing down a task')
        await tells(KARIM, PETRA)
        await chooseKind('Open question')
        expect(place.textContent.trim()).toBe('Karim Haddad is probably writing this down as well')
        expect(root.querySelector('form [role=status]')).toBe(place)
        await chooseKind('Decision')
        expect(place.textContent.trim()).toBe('')
        // What stands there already matters more: at once with its words. The way out may stand further below, so it says what it is about as well.
        await tells({ ...KARIM, kind: 'decision' })
        addNote(editor, { kind: 'decision', text: 'Zwei Angebote für die Tische einholen', person: '', at: 741 })
        live.tick()
        await fill('Decision', 'Angebote einholen')
        expect(place.textContent.trim()).toBe('This seems to stand there already: “Zwei Angebote für die Tische einholen”')
        expect(root.querySelector('form .note__hint').textContent.replace(/\s+/g, ' ').trim()).toBe('This seems to stand there already: “Zwei Angebote für die Tische einholen” Discard mine')
    })

    it('… and without anybody else the form needs no room for that, but a screen reader tells it', async () => {
        addNote(editor, { kind: 'decision', text: 'Zwei Angebote für die Tische einholen', person: '', at: 741 })
        live.tick()
        await click('Decision')
        const place = root.querySelector('form .note__actions [role=status]')
        expect(place.className).toContain('hidden-visually')
        expect(place.textContent.trim()).toBe('')
        await fill('Decision', 'Angebote einholen')
        expect(place.textContent.trim()).toBe('This seems to stand there already: “Zwei Angebote für die Tische einholen”')
        expect(root.querySelector('form .note__hint').textContent.replace(/\s+/g, ' ').trim()).toBe('This seems to stand there already: “Zwei Angebote für die Tische einholen” Discard mine')
    })

    it('the others get to know what this user is writing, until the form is closed', async () => {
        const told = vi.spyOn(live, 'tellWriting')
        const last = () => { const note = told.mock.lastCall[0]; return note && [note.kind, note.person] }
        await click('Task')
        expect(last()).toEqual(['task', 'Miriam Kaya'])
        await choosePerson('Jonas Wolf')
        expect(last()).toEqual(['task', 'Jonas Wolf'])
        await fill('Task', '') // nothing to save yet, but still busy with it
        expect(last()).toEqual(['task', 'Jonas Wolf'])
        await chooseKind('Decision')
        expect(last()[0]).toBe('decision')
        await click('Cancel')
        expect(last()).toBeNull()
    })

    it('whoever writes down what stands there already is told so, and can leave it', async () => {
        addNote(editor, { kind: 'task', text: 'Zwei Angebote für die Tische einholen', person: 'Jonas Wolf', at: 741 })
        live.tick()
        await click('Task')
        await fill('Task', 'Angebote einholen')
        const hint = root.querySelector('form .note__hint')
        expect(hint.textContent.replace(/\s+/g, ' ')).toContain('This seems to stand there already: “Jonas Wolf: Zwei Angebote für die Tische einholen”')
        await fill('Task', 'Räume für die Schulung suchen')
        expect(text()).not.toContain('This seems to stand there already')
        await fill('Task', 'Angebote einholen')
        await click('Discard mine')
        expect(root.querySelector('form')).toBeNull()
        expect(readNotes(editor)).toHaveLength(1)
    })

    it('… also if it comes while the form is open, but not about the entry itself', async () => {
        await click('Task')
        await fill('Task', 'Angebote einholen')
        expect(text()).not.toContain('This seems to stand there already')
        addNote(editor, { kind: 'task', text: 'Zwei Angebote für die Tische einholen', person: 'Jonas Wolf', at: 741 })
        live.tick()
        await nextTick()
        expect(text()).toContain('This seems to stand there already')
        await click('Discard mine')
        await click('Change: Zwei Angebote für die Tische einholen')
        expect(text()).not.toContain('This seems to stand there already')
    })
})

it('own words are saved, only suggestions are accepted', async () => {
    const buttons = () => [...root.querySelectorAll('form .note__actions button')].map(b => b.textContent.trim())
    await click('Decision')
    expect(buttons()).toEqual(['Save', 'Cancel'])
    await click('Cancel')
    live.setAi(true)
    await suggest('### 1 Decisions\nHomeoffice bleibt [00:12:20]')
    await click('Change')
    expect(buttons()).toEqual(['Accept', 'Cancel'])
})

describe('the call may end while somebody is writing', () => {
    let view
    beforeEach(async () => {
        view = ref(null)
        app.unmount()
        app = createApp({ render: () => h(NotesView, { ...props, ref: view }) })
        app.mount(root)
        await nextTick()
    })

    it('then the form tells what stands in it, and what it was about', async () => {
        expect(view.value.unsaved()).toBeNull()
        await click('Decision')
        expect(view.value.unsaved()).toBeNull() // only a proposal
        await fill('Decision', 'Start im April')
        expect(view.value.unsaved()).toEqual({ note: { kind: 'decision', text: 'Start im April', person: '', at: 740 }, original: null, suggestion: null })
        await submit()
        const [saved] = live.notes.value
        await click('Change: Start im April')
        await fill('Decision', 'Start im Mai')
        expect(view.value.unsaved()).toEqual({ note: { ...saved, text: 'Start im Mai' }, original: saved, suggestion: null })
        await click('Cancel')
        expect(view.value.unsaved()).toBeNull()
        await suggest('### 1 Decisions\nHomeoffice bleibt [00:12:20]')
        const [suggestion] = live.suggestions.value
        await click('Change')
        await fill('Decision', 'Homeoffice bleibt bei zwei Tagen')
        expect(view.value.unsaved()).toEqual({ note: { ...suggestion, text: 'Homeoffice bleibt bei zwei Tagen' }, original: null, suggestion })
    })
})

describe('right after a sentence', () => {
    const pass = async (ms) => { await vi.advanceTimersByTimeAsync(ms); await nextTick() }
    const finish = (sentence, startTime) => { running = []; appendSection(editor, { text: sentence, startTime, endTime: startTime + 4 }, '@Jonas Wolf') }

    beforeEach(() => {
        vi.useFakeTimers({ now: new Date(2026, 11, 14, 9) })
        running = [{ name: 'Jonas Wolf', text: 'gut dann ist das beschlossen wir nehmen den siebzehnten', start: 760, end: 764, isOver: true }]
    })

    it('it is proposed as it was heard, and then with its finished text', async () => {
        await click('Decision')
        expect(field('Decision').value).toBe('Dann ist das beschlossen wir nehmen den siebzehnten')
        expect(text()).toContain('Said at 12:40: “gut dann ist das beschlossen wir nehmen den siebzehnten”')
        await pass(1200)
        finish('Gut, dann ist das beschlossen. Wir nehmen den siebzehnten April.', 760)
        await pass(300)
        expect(field('Decision').value).toBe('Wir nehmen den 17. April.')
        expect(document.activeElement).toBe(field('Decision'))
        expect(field('Decision').selectionStart).toBe(0) // The first letter still replaces it
        finish('Dann kommen wir zum Umzug im März.', 770)
        await pass(5000)
        expect(field('Decision').value).toBe('Wir nehmen den 17. April.')
        await submit()
        expect(readNotes(editor)).toEqual([{ kind: 'decision', text: 'Wir nehmen den 17. April.', person: '', at: 760 }])
    })

    it('the rest of the same sentence is added however late it comes, and the form says that there is more to come', async () => {
        await click('Decision')
        await pass(10)
        expect(text()).toContain('The text is just being finished …')
        const hint = [...root.querySelectorAll('.note__quote span')].at(-1)
        expect(hint.style.visibility).toBe('')
        await pass(2600)
        // Its room stays: somebody may be about to click one of the sentences below
        expect(hint.isConnected).toBe(true)
        expect(hint.style.visibility).toBe('hidden')
        // With many people the captions need longer
        await pass(2000)
        finish('Gut, dann ist das beschlossen. Wir nehmen den siebzehnten April.', 760)
        await pass(300)
        expect(field('Decision').value).toBe('Wir nehmen den 17. April.')
    })

    it('a sentence that is finished says nothing of the kind', async () => {
        finish('Wir nehmen den siebzehnten April.', 760)
        live.tick()
        await click('Decision')
        expect(text()).not.toContain('The text is just being finished …')
    })

    it('somebody else is late: that does not change it, but its own finished text does', async () => {
        await click('Decision')
        appendSection(editor, { text: 'Da bin ich mir noch nicht ganz sicher.', startTime: 755, endTime: 758 }, '@Miriam Kaya')
        await pass(600)
        expect(field('Decision').value).toBe('Dann ist das beschlossen wir nehmen den siebzehnten')
        finish('Gut, dann ist das beschlossen. Wir nehmen den siebzehnten April.', 760)
        await pass(600)
        expect(field('Decision').value).toBe('Wir nehmen den 17. April.')
    })

    it('… unless nothing has sounded like it so far, and now something does: the captions of several people arrive in any order', async () => {
        running = [{ name: 'Miriam Kaya', text: 'das passt auch besser zu den Lieferterminen', start: 755, end: 758, isOver: true }]
        await click('Decision')
        expect(field('Decision').value).toBe('')
        finish('Wir nehmen den siebzehnten April.', 760)
        await pass(600)
        expect(field('Decision').value).toBe('Wir nehmen den 17. April.')
    })

    it('without running text, the next finished sentence is the one', async () => {
        running = [] // whoever helps does not have it
        await click('Decision')
        expect(field('Decision').value).toBe('')
        finish('Wir nehmen den siebzehnten April.', 760)
        await pass(600)
        expect(field('Decision').value).toBe('Wir nehmen den 17. April.')
    })

    describe('Enter in the middle of a sentence', () => {
        const HALF = 'gut dann beschließen wir die Eröffnung ist am 27. Februar um'
        const speak = (text, isOver = false) => { running = [{ name: 'Jonas Wolf', text, start: 760, end: 764, isOver }] }
        const saved = () => readNotes(editor).map(({ text }) => text)
        beforeEach(async () => {
            speak(HALF)
            await click('Decision')
            expect(field('Decision').value).toBe('Die Eröffnung ist am 27. Februar um')
            await submit()
        })

        it('waits for the rest, and then saves all of it', async () => {
            expect(saved()).toEqual([])
            expect(root.querySelector('form').textContent).toContain('Waiting for the end of the sentence')
            speak(HALF, true) // somebody hesitates
            await pass(3000)
            expect(saved()).toEqual([])
            speak(`${HALF} 14 Uhr`, true)
            await pass(400)
            expect(saved()).toEqual([])
            await pass(2800) // nobody goes on speaking
            expect(saved()).toEqual(['Die Eröffnung ist am 27. Februar um 14 Uhr'])
            expect(root.querySelector('form')).toBeNull()
        })

        it('also if speech recognition takes the pause for the end', async () => {
            finish('Gut, dann beschließen wir, die Eröffnung ist am 27. Februar um', 760)
            await pass(1000)
            expect(saved()).toEqual([])
        })

        it('or takes the finished text', async () => {
            finish('Gut, dann beschließen wir, die Eröffnung ist am 27. Februar um 14 Uhr.', 760)
            await pass(400)
            expect(saved()).toEqual(['Die Eröffnung ist am 27. Februar um 14 Uhr.'])
        })

        it('is not proposed once more: the next form was filled with it as soon as its finished text was there', async () => {
            speak(`${HALF} 14 Uhr`, true)
            await pass(3200)
            expect(saved()).toHaveLength(1)
            await click('Decision')
            expect(field('Decision').value).toBe('')
            finish('Gut, dann beschließen wir, die Eröffnung ist am 27. Februar um 14 Uhr.', 760)
            await pass(3000)
            expect(field('Decision').value).toBe('')
        })

        it('asks if nothing more comes, and a second Enter saves it', async () => {
            await pass(9000)
            expect(saved()).toEqual([])
            expect(root.querySelector('form').textContent).toContain('The sentence goes on. Save it like this?')
            expect(instance.value.unsaved()?.note.text).toBe('Die Eröffnung ist am 27. Februar um')
            await submit()
            expect(saved()).toEqual(['Die Eröffnung ist am 27. Februar um'])
        })

        describe('an entry that waits is written when they go on with something else', () => {
            const WAITING = 'Die Eröffnung ist am 27. Februar um'
            const OTHER = 'Der Umzug ist im Mai'
            it.each([['while it waits', 100], ['when it has given up and asks', 9000]])('another button, beside the full text, %s', async (when, ms) => {
                await pass(ms)
                instance.value.capture('question')
                await pass(10)
                expect(saved()).toEqual([WAITING])
                expect(field('Open question')).toBeTruthy()
                await pass(9000)
                expect(saved()).toEqual([WAITING])
            })
            it('with what has come of it until then, and not a second time', async () => {
                speak(`${HALF} 14 Uhr`)
                instance.value.capture('task')
                await pass(10)
                finish('Gut, dann beschließen wir, die Eröffnung ist am 27. Februar um 14 Uhr.', 760)
                await pass(9000)
                expect(saved()).toEqual([`${WAITING} 14 Uhr`])
            })
            it.each(['Accept', 'Dismiss', 'Change'])('“%s” at a suggestion', async (action) => {
                await click('Cancel')
                live.refresh()
                answer(`### 1 Decisions\n${OTHER} [00:12:20]`)
                await pass(10)
                button('Show the new suggestion')?.click()
                await pass(10)
                await click('Decision')
                await submit()
                await click(`${action}: ${OTHER}`)
                await pass(10)
                expect(saved()).toContain(WAITING)
                expect(saved().includes(OTHER)).toBe(action === 'Accept')
                expect(root.querySelector('form') !== null).toBe(action === 'Change')
            })
            it('without a connection it stays open, and closing the page asks', async () => {
                const { isEditable } = editor
                Object.defineProperty(editor, 'isEditable', { value: false, configurable: true, writable: true })
                instance.value.capture('question')
                await pass(10)
                expect(field('Decision').value).toBe(WAITING)
                await pass(9000)
                await submit() // "Save it like this?"
                expect(saved()).toEqual([])
                expect(instance.value.unsaved()?.note.text).toBe(WAITING)
                editor.isEditable = isEditable
                instance.value.capture('question')
                await pass(10)
                expect(saved()).toEqual([WAITING])
            })
            it('if the overview is folded in, it is written by itself', async () => {
                props.isShown = false
                speak(`${HALF} 14 Uhr`, true)
                await pass(4000)
                expect(saved()).toEqual([`${WAITING} 14 Uhr`])
            })
        })

        it('Escape gives it up', async () => {
            await click('Cancel')
            speak(`${HALF} 14 Uhr`, true)
            await pass(1000)
            expect([saved(), root.querySelector('form')]).toEqual([[], null])
        })
    })

    it('a day is no end of a sentence either: "bis zum 8." without its month was saved as if it was finished', async () => {
        const speak = (text) => { running = [{ name: 'Jonas Wolf', text, start: 760, end: 764, isOver: true }] }
        speak('Ich rufe den Elektriker an, das mache ich bis zum 8.')
        await click('Task')
        await submit()
        await pass(2600) // longer than a pause, but the finished text is still on its way
        expect(readNotes(editor)).toEqual([])
        finish('Ich rufe den Elektriker an, das mache ich bis zum 8. Jänner.', 760)
        await pass(400)
        const [{ text }] = readNotes(editor)
        expect(text).toContain('Elektriker')
        expect(text).toMatch(/8\. Jän|Jan(uary)? 8/)
    })

    it('… but a finished text may end with such a number', async () => {
        running = [{ name: 'Jonas Wolf', text: 'Wir nehmen den Raum 8.', start: 760, end: 764, isOver: true }]
        await click('Decision')
        await submit()
        expect(readNotes(editor)).toEqual([])
        running = []
        finish('Wir nehmen den Raum 8.', 760)
        await pass(400)
        expect(readNotes(editor)).toHaveLength(1)
    })

    it('own words are saved at once, whoever is speaking', async () => {
        running = [{ name: 'Jonas Wolf', text: 'gut dann beschließen wir die Eröffnung ist am', start: 760, end: 764, isOver: false }]
        await click('Decision')
        await fill('Decision', 'Eröffnung im Februar')
        await submit()
        expect(readNotes(editor).map(({ text }) => text)).toEqual(['Eröffnung im Februar'])
    })

    it('whoever has written down one sentence and presses again gets the next one, as soon as it is there', async () => {
        running = []
        await click('Task')
        await submit()
        await click('Task')
        expect(field('Task').value).toBe('') // that one stands there already
        finish('Ich bestelle die Tische bis Freitag.', 760)
        await pass(400)
        expect(field('Task').value).toBe('Die Tische bestellen')
        expect(person()).toContain('Jonas Wolf')
    })

    it('for an open question it is the question, however late its text or the answer comes', async () => {
        running = [{ name: 'Jonas Wolf', text: 'und wer hält die rede', start: 760, end: 763, isOver: true }]
        await click('Open question')
        expect(field('Open question').value).toBe('Wer hält die rede?')
        finish('Und wer hält die Rede?', 760)
        await pass(400)
        expect(field('Open question').value).toBe('Wer hält die Rede?')
        await click('Cancel')
        running = [{ name: 'Miriam Kaya', text: 'das wissen wir noch nicht', start: 768, end: 770, isOver: true }]
        await click('Open question')
        expect(field('Open question').value).toBe('Wer hält die Rede?')
        running = []
        appendSection(editor, { text: 'Das wissen wir noch nicht.', startTime: 768, endTime: 830 }, '@Miriam Kaya')
        await pass(3000)
        expect(field('Open question').value).toBe('Wer hält die Rede?')
    })

    it('whoever presses in the middle of a decision gets its end, and what was decided can be chosen', async () => {
        running = [{ name: 'Jonas Wolf', text: 'gut dann machen wir das so', start: 760.7, end: 762, isOver: false }]
        await click('Decision')
        expect(field('Decision').value).toBe('Wir machen das so')
        finish('Gut, dann machen wir das so. Die alten Sessel bleiben, wir kaufen nur neue Tische.', 760)
        await pass(400)
        expect(field('Decision').value).toBe('Wir machen das so.')
        const other = [...root.querySelectorAll('.note__others button')].find(({ textContent }) => textContent.includes('Die alten Sessel'))
        other.click()
        await nextTick()
        expect(field('Decision').value).toBe('Die alten Sessel bleiben, wir kaufen nur neue Tische.')
    })

    it('for a task it is the promise, whoever goes on speaking', async () => {
        running = []
        finish('Ich bestelle die Tische bis Freitag.', 760)
        await pass(3000)
        running = [{ name: 'Miriam Kaya', text: 'und was ist mit dem Kaffee', start: 770, end: 773, isOver: true }]
        await click('Task')
        expect(field('Task').value).toBe('Die Tische bestellen')
        expect(person()).toContain('Jonas Wolf')
        running = []
        appendSection(editor, { text: 'Und was ist mit dem Kaffee?', startTime: 770, endTime: 773 }, '@Miriam Kaya')
        await pass(3000)
        expect(field('Task').value).toBe('Die Tische bestellen')
        expect(person()).toContain('Jonas Wolf')
    })

    it('… also without running text', async () => {
        running = []
        await click('Open question')
        expect(field('Open question').value).toBe('')
        expect(root.querySelector('.note__others').textContent).toContain('Die hole ich bis Mittwoch ein.')
        finish('Und wer hält die Rede?', 760)
        await pass(400)
        expect(field('Open question').value).toBe('Wer hält die Rede?')
    })

    it('if the text is far behind, the form is empty and stays so', async () => {
        live.setLate(true)
        await click('Task')
        expect(field('Task').value).toBe('')
        expect(person()).not.toContain('Jonas')
        expect(text()).not.toContain('Said at')
        finish('Ich bestelle die Tische.', 760)
        await pass(3000)
        expect(field('Task').value).toBe('')
        await fill('Task', 'Lüftung reparieren lassen')
        await submit()
        expect(readNotes(editor)).toMatchObject([{ kind: 'task', text: 'Lüftung reparieren lassen', person: '' }])
    })

    it('what comes later has nothing to do with it', async () => {
        await click('Decision')
        await pass(4000)
        finish('Dann kommen wir zum Umzug im März.', 770)
        await pass(1000)
        expect(field('Decision').value).toBe('Dann ist das beschlossen wir nehmen den siebzehnten')
    })

    it.each([
        ['writes', async () => { await fill('Decision', 'Es bleibt beim siebzehnten') }, 'Es bleibt beim siebzehnten'],
        ['clicks into the text', async () => { field('Decision').dispatchEvent(new Event('pointerdown', { bubbles: true })) }, 'Dann ist das beschlossen wir nehmen den siebzehnten'],
        ['moves in the text', async () => { field('Decision').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })) }, 'Dann ist das beschlossen wir nehmen den siebzehnten'],
        ['has gone on to the chat', async () => { field('Decision').blur() }, 'Dann ist das beschlossen wir nehmen den siebzehnten'],
    ])('nothing changes any more once somebody %s', async (what, act, expected) => {
        await click('Decision')
        await pass(10)
        await act()
        finish('Gut, dann ist das beschlossen. Wir nehmen den siebzehnten April.', 760)
        await pass(3000)
        expect(field('Decision').value).toBe(expected)
    })

    it('a sentence that is finished already stays', async () => {
        finish('Wir nehmen den siebzehnten April.', 760)
        live.tick()
        await click('Decision')
        expect(field('Decision').value).toBe('Wir nehmen den 17. April.')
        finish('Dann kommen wir zum Umzug im März.', 770)
        await pass(3000)
        expect(field('Decision').value).toBe('Wir nehmen den 17. April.')
    })

    it('closing the form is the end of it', async () => {
        await click('Decision')
        await click('Cancel')
        finish('Wir nehmen den siebzehnten April.', 760)
        await pass(3000)
        expect(root.querySelector('form')).toBeNull()
    })
})

describe('what is accepted', () => {
    beforeEach(async () => { live.add({ kind: 'decision', text: 'Start im März', person: '', at: 740 }); await nextTick() })

    it('can be changed and removed', async () => {
        await click('Change: Start im März')
        await fill('Decision', 'Start im April')
        await submit()
        expect(readNotes(editor)[0].text).toBe('Start im April')
        await click('Change: Start im April')
        await click('Remove')
        expect(readNotes(editor)).toEqual([])
    })

    it('and if it was the wrong one, it comes back with one click, where it stood', async () => {
        live.add({ kind: 'decision', text: 'Umzug im Juni', person: '', at: 700 })
        live.add({ kind: 'decision', text: 'Fest im Juli', person: '', at: 760 })
        await nextTick()
        const shown = () => [...root.querySelectorAll('.notes__list .note, .notes__removed')].map(card => card.textContent.replace(/\s+/g, ' ').trim())
        const before = shown()
        const index = before.findIndex(words => words.startsWith('Umzug im Juni'))
        await click('Change: Umzug im Juni')
        await click('Remove')
        await nextTick()
        expect(readNotes(editor).map(note => note.text)).not.toContain('Umzug im Juni')
        expect(shown()[index]).toBe('Removed: Umzug im Juni Undo')
        expect(shown().toSpliced(index, 1)).toEqual(before.toSpliced(index, 1))
        expect(document.activeElement.textContent).toContain('Removed: Umzug im Juni')
        await click('Undo')
        await nextTick()
        expect(shown()).toEqual(before)
        expect(readNotes(editor).find(note => note.text === 'Umzug im Juni')).toMatchObject({ kind: 'decision', at: 700 })
        expect(root.contains(document.activeElement)).toBe(true)
    })

    it('what somebody else has removed does not vanish without a word, and comes back just as easily', async () => {
        props.isShared = true
        live.add({ kind: 'decision', text: 'Umzug im Juni', person: '', at: 700 })
        live.add({ kind: 'decision', text: 'Fest im Juli', person: '', at: 760 })
        await nextTick()
        const shown = () => [...root.querySelectorAll('.notes__list .note, .notes__removed')].map(card => card.textContent.replace(/\s+/g, ' ').trim())
        const before = shown()
        const index = before.findIndex(words => words.startsWith('Umzug im Juni'))
        const others = button('Post in the chat: Start im März')
        others.focus()
        const vanish = async () => {
            const [note] = live.notes.value.filter(({ text }) => text === 'Umzug im Juni')
            removeNote(editor, note)
            live.lost.value = note
            live.tick()
            await nextTick()
            await nextTick()
        }
        await vanish()
        // Somebody else has brought it back: then nobody shall hear that it is gone
        addNote(editor, { kind: 'decision', text: 'Umzug im Juni', person: '', at: 700 })
        live.tick()
        await nextTick()
        await nextTick()
        expect(shown()).toEqual(before)
        expect(root.textContent).not.toContain('Has just been removed')
        await vanish()
        expect(shown()[index]).toBe('Has just been removed: Umzug im Juni Undo')
        expect(shown().toSpliced(index, 1)).toEqual(before.toSpliced(index, 1))
        expect(root.querySelector('[role=status]').textContent).toBe('Has just been removed: Umzug im Juni')
        // Whoever works on something else stays there
        expect(document.activeElement).toBe(others)
        await click('Undo')
        await nextTick()
        expect(shown()).toEqual(before)

        // While its form is open, that is what stands there
        await click('Change: Umzug im Juni')
        await vanish()
        expect(root.querySelector('.notes__removed')).toBeNull()
        expect(field('Decision').value).toBe('Umzug im Juni')
        await click('Cancel')
        expect(root.querySelector('.notes__removed').textContent).toContain('Has just been removed: Umzug im Juni')
        await click('Note')
        await click('Cancel')
        expect(root.querySelector('.notes__removed')).toBeNull()
    })

    it('nothing typed gets lost while the document takes no changes, and nobody is told that it was written down', async () => {
        const alert = () => root.querySelector('[role=alert]')?.textContent
        const said = () => root.querySelector('[role=status]').textContent
        editor.isEditable = false // e.g. because the connection is lost
        await click('Decision')
        await fill('Decision', 'Wir übersiedeln im Juni')
        await submit()
        expect(field('Decision').value).toBe('Wir übersiedeln im Juni')
        expect(alert()).toContain('This did not work just now.')
        expect(said()).not.toContain('Written down')
        editor.isEditable = true
        await submit()
        expect(root.querySelector('form')).toBeNull()
        expect(alert()).toBeUndefined()
        expect(readNotes(editor).map(({ text }) => text)).toContain('Wir übersiedeln im Juni')

        // The same with what stands there already
        editor.isEditable = false
        for (const round of [1, 2]) {
            await click('Change: Start im März')
            await fill('Decision', `Start im April ${round}`)
            await submit()
            expect(field('Decision').value).toBe(`Start im April ${round}`)
            await click('Remove')
            expect(root.querySelector('.notes__removed')).toBeNull()
            await click('Cancel')
        }
        expect(readNotes(editor).map(({ text }) => text)).toContain('Start im März')
        // … and with what the AI has suggested
        live.setAi(true)
        await suggest('### 1 Decisions\nHomeoffice bleibt [00:12:20]')
        await click('Accept: Homeoffice bleibt')
        expect(said()).not.toContain('Written down')
        expect(alert()).toContain('This did not work just now.')
        expect(live.suggestions.value).toHaveLength(1)
    })

    it('what stood in the chat still does after the undo', async () => {
        await live.claim(live.notes.value)
        await nextTick()
        expect(text()).toContain('in the chat')
        await click('Change: Start im März')
        await click('Remove')
        await nextTick()
        await click('Undo')
        await nextTick()
        expect(live.chatState(live.notes.value[0])).toBe('sent')
        expect(button('Post in the chat: Start im März')).toBeUndefined()
    })

    it('… also while somebody is typing something else: that stays, and so does the cursor', async () => {
        live.add({ kind: 'decision', text: 'Umzug im Juni', person: '', at: 700 })
        await nextTick()
        await click('Note')
        await fill('Note', 'Der Aufzug ist')
        const [note] = live.notes.value.filter(({ text }) => text === 'Umzug im Juni')
        removeNote(editor, note)
        live.lost.value = note
        live.tick()
        await nextTick()
        await click('Undo')
        await nextTick()
        expect(readNotes(editor).map(({ text }) => text)).toContain('Umzug im Juni')
        expect(field('Note').value).toBe('Der Aufzug ist')
        expect(document.activeElement).toBe(field('Note'))
    })

    it('… and if somebody else brings it back, it does not count as removed any more', async () => {
        await click('Change: Start im März')
        await click('Remove')
        await nextTick()
        expect(root.querySelector('.notes__removed')).toBeTruthy()
        addNote(editor, { kind: 'decision', text: 'Start im März', person: '', at: 740 })
        live.tick()
        await nextTick()
        expect(root.querySelector('.notes__removed')).toBeNull()
        expect(root.querySelectorAll('.note')).toHaveLength(1)
    })

    it('… until something else is done: during a call the list is no place for what is gone', async () => {
        live.add({ kind: 'decision', text: 'Umzug im Juni', person: '', at: 700 })
        await nextTick()
        await click('Change: Umzug im Juni')
        await click('Remove')
        await nextTick()
        expect(button('Undo')).toBeTruthy()
        await click('Note')
        await click('Cancel')
        expect(button('Undo')).toBeUndefined()
    })

    it('leads to what was said', async () => {
        await click('12:20')
        await click('Change: Start im März')
        root.querySelector('.note__quote button').click()
        expect(events).toEqual([740, 740])
        expect(root.querySelector('form')).toBeTruthy()
    })

    it('may stand there twice', async () => {
        live.add({ kind: 'decision', text: 'Start im März', person: '', at: 740 })
        await nextTick()
        expect(text().match(/Start im März/g)).toHaveLength(2)
        await click('Change: Start im März')
        await click('Remove')
        expect([...root.querySelectorAll('.note')].map(card => card.textContent).join().match(/Start im März/g)).toHaveLength(1)
        expect(readNotes(editor)).toHaveLength(1)
    })

    it('goes into the chat on demand', async () => {
        expect(text()).not.toContain('is active here')
        await click('Post in the chat (1)')
        expect(events).toEqual(['post'])
        props.summaryBot = 'Protokoll'
        props.hasPostFailed = true
        await nextTick()
        expect(text()).toContain('The bot “Protokoll” is active here')
        expect(text()).toContain('The message could not be sent.')
        live.claim(live.notes.value)
        await nextTick()
        expect(button('Post in the chat (1)')).toBeUndefined()
        expect(text()).toContain('Everything is in the chat.')
    })

    it('can go into the chat one by one, and shows what is there already', async () => {
        live.add({ kind: 'decision', text: 'Homeoffice bleibt', person: '', at: 900 })
        await nextTick()
        const lines = () => [...root.querySelectorAll('.note__text')].map(p => p.textContent.replace(/\s+/g, ' ').trim())
        expect(lines()).toEqual(['Start im März 12:20', 'Homeoffice bleibt 15:00'])
        expect(button('Post all in the chat (2)')).toBeTruthy()
        await click('Post in the chat: Homeoffice bleibt')
        expect(events).toEqual([['Homeoffice bleibt']])
        live.claim([live.notes.value[1]])
        await nextTick()
        // At the end of the line, as in the list after the call. In front of every entry, a check mark looked like "done".
        expect([...root.querySelectorAll('.note')].map(card => card.querySelector('.in-chat')?.textContent.trim() ?? '')).toEqual(['', 'in the chat'])
        expect(root.querySelectorAll('.check-icon')).toHaveLength(1)
        expect(button('Post in the chat: Homeoffice bleibt')).toBeUndefined()
        // The button below only takes the rest
        expect(button('Post in the chat (1)')).toBeTruthy()

        await click('Change: Homeoffice bleibt')
        await fill('Decision', 'Homeoffice bleibt bei zwei Tagen')
        await submit()
        expect(lines()[1]).toBe('Homeoffice bleibt bei zwei Tagen 15:00 · older version in the chat')
        expect(button('Post in the chat: Homeoffice bleibt bei zwei Tagen')).toBeTruthy()
        expect(button('Post in the chat (1)')).toBeTruthy()
        live.claim([live.notes.value[0]])
        await nextTick()
        expect(text()).toContain('Everything is in the chat, some of it in an older version.')
        props.isClosing = true
        await nextTick()
        expect(root.querySelector('footer').textContent).toContain('Everything is in the chat, some of it in an older version.')
    })

    it('is not disabled while it is on its way, that would take the focus away: the queue takes care that it goes out once', async () => {
        const own = button('Post in the chat: Start im März')
        own.focus()
        props.isPosting = true
        props.isUnderWay = note => note.text === 'Start im März'
        await nextTick()
        expect([own.disabled, own.getAttribute('aria-busy'), button('Post in the chat (1)').disabled]).toEqual([false, 'true', false])
        expect(document.activeElement).toBe(own)
    })

    it('leaves the focus with the entry: its button becomes a mark, and people did not know where they were', async () => {
        live.add({ kind: 'decision', text: 'Homeoffice bleibt', person: '', at: 900 })
        await nextTick()
        button('Post in the chat: Start im März').focus()
        live.claim([live.notes.value[0]])
        await nextTick()
        expect(document.activeElement.className).toContain('in-chat')
        expect(document.activeElement.closest('.note').textContent).toContain('Start im März')
        button('Post in the chat (1)').focus()
        live.claim(live.notes.value)
        await nextTick()
        expect(document.activeElement.textContent).toBe('Everything is in the chat.')
    })

    it('is not forgotten at the end', async () => {
        props.isClosing = true
        await nextTick()
        expect(text()).toContain('Some entries are not in the chat yet. Read them out briefly: does everyone agree?')
        await click('Post in the chat and finish')
        await click('Only finish')
        await click('Back')
        expect(events).toEqual(['post', 'finish', 'back'])
        // Posted one by one meanwhile: nothing left to ask
        live.claim(live.notes.value)
        await nextTick()
        expect(text()).not.toContain('Some entries are not in the chat yet.')
        expect(button('Post in the chat and finish')).toBeUndefined()
        await click('Finish')
        expect(events.at(-1)).toBe('finish')
    })
})

describe('somebody corrects what a note is', () => {
    const change = async (answer) => { await suggest(answer); await click('Change') }

    it('in a suggestion of the AI', async () => {
        await change('### 1 Decisions\nStart im März [00:12:20]')
        expect(kinds()).toEqual(['*Decision', 'Task', 'Open question', 'Note'])
        await chooseKind('Note')
        expect(kinds()).toEqual(['Decision', 'Task', 'Open question', '*Note'])
        expect(field('Note').value).toBe('Start im März')
        // Nothing jumps away from under the mouse
        expect(root.querySelector('section h4').textContent).toBe('Decisions')
        await submit()
        expect(readNotes(editor)).toEqual([{ kind: 'point', text: 'Start im März', person: '', at: 740 }])
        expect(live.suggestions.value).toEqual([])
        expect(text()).toMatch(/Notes\s*Start im März/)
        expect(text()).not.toContain('Decisions')
    })

    it('in something that was accepted, and gets to see where it is now', async () => {
        const seen = []
        Element.prototype.scrollIntoView = function () { seen.push(this.textContent.replace(/\s+/g, ' ').trim()) }
        for (const note of ['Start im März', 'Homeoffice bleibt']) live.add({ kind: 'decision', text: note, person: '', at: 740 })
        await nextTick()
        await click('Change: Homeoffice bleibt')
        await chooseKind('Open question')
        seen.length = 0
        await submit()
        await nextTick()
        expect(readNotes(editor).map(({ kind, text }) => [kind, text])).toEqual([['decision', 'Start im März'], ['question', 'Homeoffice bleibt']])
        expect(seen[0]).toBe('Homeoffice bleibt 12:20')
        delete Element.prototype.scrollIntoView
    })

    it('and what a task had besides goes into the text, and back again', async () => {
        await change('### 2 Tasks\nMiriam Kaya: zwei Angebote einholen [00:12:20]')
        await fill('By when (optional)', '2026-12-30')
        await chooseKind('Open question')
        expect(field('Open question').value).toBe('Miriam Kaya: zwei Angebote einholen (by Wed, Dec 30, 2026)')
        expect(root.querySelector('.person-field')).toBeNull()
        expect(root.querySelector('form input[type=date]')).toBeNull()
        await chooseKind('Task')
        expect(person()).toContain('Miriam Kaya')
        expect(field('Task').value).toBe('zwei Angebote einholen')
        expect(field('By when (optional)').value).toBe('2026-12-30')
        await chooseKind('Open question')
        await fill('Open question', 'Wer holt die Angebote ein?')
        await submit()
        expect(readNotes(editor)).toEqual([{ kind: 'question', text: 'Wer holt die Angebote ein?', person: '', at: 740 }])
    })

    it.each(['Raum buchen (bis 30.12.2026)', 'Raum bis Mittwoch buchen'])('and changes their mind: nothing is different (%s)', async (words) => {
        const task = { kind: 'task', text: words, person: '', at: 740 }
        addNote(editor, task)
        live.tick()
        await nextTick()
        await click(`Change: ${words}`)
        for (const kind of ['Note', 'Decision', 'Task', 'Note', 'Task']) await chooseKind(kind)
        expect(person()).toBe('') // nobody had it before
        await submit()
        expect(readNotes(editor)).toEqual([task])
    })

    it('and a new task proposes who has said it', async () => {
        await change('### 1 Decisions\nZwei Angebote einholen [00:12:20]')
        await chooseKind('Task')
        expect(person()).toContain('Miriam Kaya')
        expect(field('Task').value).toBe('Zwei Angebote einholen')
        await submit()
        expect(readNotes(editor)).toEqual([{ kind: 'task', text: 'Zwei Angebote einholen', person: 'Miriam Kaya', at: 740 }])
    })

    it('and a new task takes the name that stands in front, but not every word with a colon', async () => {
        await change('### 1 Decisions\nJonas: übernimmt die Räume [00:12:20]')
        await chooseKind('Task')
        expect(person()).toContain('Jonas Wolf')
        expect(field('Task').value).toBe('übernimmt die Räume')
        await chooseKind('Note')
        await fill('Note', 'Schulungen: zwei Termine')
        await chooseKind('Task')
        expect(field('Task').value).toBe('Schulungen: zwei Termine')
        expect(person()).toContain('Miriam Kaya') // who has said it
    })

    it('and a new task has the date somebody has named', async () => {
        await change('### 1 Decisions\nZwei Angebote bis Mittwoch einholen [00:12:20]')
        expect(field('Decision').value).toBe('Zwei Angebote bis Mittwoch einholen')
        await chooseKind('Task')
        expect([field('Task').value, field('By when (optional)').value]).toEqual(['Zwei Angebote einholen', '2026-12-16'])
        // It was only a look: everything is as before
        await chooseKind('Decision')
        expect(field('Decision').value).toBe('Zwei Angebote bis Mittwoch einholen')
        await chooseKind('Task')
        expect(person()).toContain('Miriam Kaya')
        await choosePerson('Jonas Wolf')
        await chooseKind('Decision')
        expect(field('Decision').value).toBe('Jonas Wolf: Zwei Angebote einholen (by Wed, Dec 16, 2026)')
    })

    it('while writing it down', async () => {
        await click('Note')
        await chooseKind('Task')
        expect(person()).toContain('Miriam Kaya')
        await submit()
        expect(readNotes(editor)).toEqual([{ kind: 'task', text: 'Uns fehlen zwei Angebote.', person: 'Miriam Kaya', at: 740 }])
    })
})

describe('new suggestions wait until somebody wants to see them: in two rounds of tests the list slipped away under the mouse', () => {
    const NOTE = { kind: 'decision', text: 'Start im März', person: '', at: 740 }
    const [MONEY, MOVE] = ['### 3 Key points\nDas Budget reicht [00:12:20]', '### 1 Decisions\nDer Umzug ist im Mai [00:12:20]\n### 3 Key points\nDas Budget reicht [00:12:20]\nDer Aufzug fährt wieder [00:12:20]']
    const cards = () => [...root.querySelectorAll('.note--suggested .note__text')].map(card => card.textContent.replace(/\s*\d\d:\d\d\s*$/, '').trim())
    const said = () => root.querySelector('[role=status]').textContent
    beforeEach(() => {
        live.setAi(true)
        vi.setSystemTime(Date.now() + 10_000) // the list has been open for a while
    })

    it('the first ones are there at once: nothing can move', async () => {
        await arrive(MONEY)
        expect(cards()).toEqual(['Das Budget reicht'])
        expect(said()).toBe('New suggestions: 1')
        expect(button('Show the new suggestion')).toBeUndefined()
    })

    it('later ones stand behind a button, and it leads to them', async () => {
        live.add(NOTE)
        await arrive(MONEY)
        expect(cards()).toEqual([])
        // Who only hears the page gets to know it as well
        expect(said()).toBe('New suggestions: 1')
        // Right above the four buttons: what comes and goes in between, as "Petra is writing …", pushed it away from under the mouse
        expect(root.querySelector('.notes__new').nextElementSibling.className).toContain('kinds')
        await click('Show the new suggestion')
        expect(cards()).toEqual(['Das Budget reicht'])
        expect(button('Show the new suggestion')).toBeUndefined()
        await arrive(MOVE)
        expect(cards()).toEqual(['Das Budget reicht'])
        expect(said()).toBe('New suggestions: 2')
        const seen = []
        Element.prototype.scrollIntoView = function () { seen.push(this.textContent) }
        button('Show 2 new suggestions').dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
        await nextTick()
        await nextTick()
        delete Element.prototype.scrollIntoView
        expect(cards()).toEqual(['Der Umzug ist im Mai', 'Das Budget reicht', 'Der Aufzug fährt wieder'])
        // To the first of the new ones, also without a mouse
        expect(seen[0]).toContain('Der Umzug ist im Mai')
        expect(seen.at(-1)).toBe('Accept')
        expect(document.activeElement.getAttribute('aria-label')).toBe('Accept: Der Umzug ist im Mai')
        expect([...root.querySelectorAll('.note--fresh')].map(card => card.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Der Umzug'), expect.stringContaining('Der Aufzug')]))
    })

    it('whoever has just opened the overview sees all that are there: nobody is about to click anything yet, and the server needs a moment', async () => {
        live.add(NOTE)
        await arrive(MONEY)
        app.unmount()
        root.replaceChildren()
        app = createApp({ render: () => h(NotesView, props) })
        app.mount(root)
        await nextTick()
        expect(cards()).toEqual(['Das Budget reicht'])
        vi.setSystemTime(Date.now() + 1000)
        await arrive(MOVE)
        expect(cards()).toHaveLength(3)
        vi.setSystemTime(Date.now() + 5000)
        await arrive(`${MOVE}\nDer Saal im Erdgeschoß ist frei [00:12:20]`)
        expect(cards()).toHaveLength(3)
        expect(button('Show the new suggestion')).toBeTruthy()
    })

    it('one that somebody else has dealt with meanwhile does not wait any more', async () => {
        live.add(NOTE)
        await arrive(MOVE)
        expect(button('Show 3 new suggestions')).toBeTruthy()
        live.dismiss(live.suggestions.value[0])
        await nextTick()
        expect(button('Show 2 new suggestions')).toBeTruthy()
    })

    it('where nobody looks, nothing has to wait', async () => {
        live.add(NOTE)
        props.isShown = false
        await arrive(MONEY)
        expect(cards()).toEqual(['Das Budget reicht'])
        props.isShown = true
        await nextTick()
        await arrive(MOVE)
        expect(cards()).toEqual(['Das Budget reicht'])
        // Whoever comes back later wants to see everything
        props.isShown = false
        await nextTick()
        props.isShown = true
        await nextTick()
        expect(cards()).toHaveLength(3)
    })

    it('whoever has dealt with the last one goes on with the new ones', async () => {
        const dismiss = async () => { button('Dismiss: Das Budget reicht').focus(); button('Dismiss: Das Budget reicht').click(); await nextTick(); await nextTick() }
        live.add(NOTE)
        await arrive(MONEY)
        await click('Show the new suggestion')
        await arrive(MOVE)
        await dismiss()
        expect(cards()).toEqual([])
        expect(document.activeElement).toBe(button('Show 2 new suggestions'))
    })

    it('… and if nothing else stands there, they are there', async () => {
        await arrive(MONEY)
        await arrive(MOVE)
        button('Dismiss: Das Budget reicht').focus()
        await click('Dismiss: Das Budget reicht')
        await nextTick()
        expect(cards()).toEqual(['Der Umzug ist im Mai', 'Der Aufzug fährt wieder'])
        expect(document.activeElement.getAttribute('aria-label')).toBe('Accept: Der Umzug ist im Mai')
    })
})

describe('somebody else has dismissed a suggestion', () => {
    const hint = () => root.querySelector('.notes__dropped')?.textContent.replace(/\s+/g, ' ').trim()
    const cards = () => root.querySelectorAll('.note--suggested').length
    beforeEach(async () => {
        live.setAi(true)
        await suggest('### 1 Decisions\nDer Umzug ist im Mai [00:12:20]\n### 3 Key points\nDas Budget reicht [00:12:20]\nDer Aufzug fährt wieder [00:12:20]')
        expect(cards()).toBe(3)
    })

    it('that stands in its place, as high as before: otherwise it vanishes without a word, and the list moves', async () => {
        const card = [...root.querySelectorAll('.note--suggested')][1]
        Object.defineProperty(card, 'offsetHeight', { value: 87 })
        live.dismiss(live.suggestions.value.find(({ text }) => text === 'Das Budget reicht')) // as if it came from another browser
        await nextTick()
        expect(cards()).toBe(2)
        expect(hint()).toBe('Has just been dismissed: Das Budget reicht')
        expect(root.querySelector('.notes__dropped').style.minHeight).toBe('87px')
        expect(root.querySelector('.notes__dropped').nextElementSibling.textContent).toContain('Der Aufzug fährt wieder')
        expect(root.querySelector('.notes__dropped button')).toBeNull()
        // Until this user goes on
        await click('Dismiss: Der Aufzug fährt wieder')
        expect(hint()).toBe('Dismissed: Der Aufzug fährt wieder Undo')
        expect(cards()).toBe(1)
    })

    it('but nobody has to be told what was accepted', async () => {
        live.accept(live.suggestions.value.find(({ text }) => text === 'Der Umzug ist im Mai'))
        await nextTick()
        expect(hint()).toBeUndefined()
        expect(text()).toContain('Der Umzug ist im Mai')
    })

    it('by mistake: it can be brought back, in its place, until something else is done', async () => {
        const order = () => [...root.querySelectorAll('.note--suggested .note__text')].map(card => card.textContent.replace(/\s*\d\d:\d\d\s*$/, '').trim())
        const before = order()
        root.querySelector('[aria-label="Dismiss: Das Budget reicht"]').focus()
        await click('Dismiss: Das Budget reicht')
        await nextTick()
        expect(root.querySelector('[role=status]').textContent).toBe('Dismissed: Das Budget reicht')
        // Without a mouse people are at the next one, and the way back stands right in front of it
        expect(document.activeElement.getAttribute('aria-label')).toBe('Accept: Der Aufzug fährt wieder')
        await click('Undo')
        await nextTick()
        expect(order()).toEqual(before)
        expect(hint()).toBeUndefined()
        expect(document.activeElement.getAttribute('aria-label')).toBe('Accept: Das Budget reicht')
        // It can be dismissed once more, and then stays away
        await click('Dismiss: Das Budget reicht')
        await click('Accept: Der Aufzug fährt wieder')
        expect(hint()).toBeUndefined()
        expect(order()).not.toContain('Das Budget reicht')
    })

    it('nor about the one they are correcting themselves: their own words stand there afterwards', async () => {
        await click('Change: Das Budget reicht')
        live.dismiss(live.suggestions.value.find(({ text }) => text === 'Das Budget reicht'))
        await nextTick()
        // The form says it, beside its buttons
        expect(root.querySelector('form [role=status]').textContent).toContain('Somebody else has just dismissed this.')
        expect(hint()).toBeUndefined()
        await fill('Note', 'Das Budget reicht bis März')
        await submit()
        await nextTick()
        expect(hint()).toBeUndefined()
        expect(readNotes(editor).map(note => note.text)).toEqual(['Das Budget reicht bis März'])
    })

    it('… also if the news comes a moment after they have saved it', async () => {
        const suggestion = live.suggestions.value.find(({ text }) => text === 'Das Budget reicht')
        await click('Change: Das Budget reicht')
        await fill('Note', 'Das Budget reicht bis März')
        // The server has taken the other click first
        vi.spyOn(live, 'accept').mockImplementation(() => live.dismiss(suggestion))
        await submit()
        await nextTick()
        expect(hint()).toBeUndefined()
    })

    it('nor about one they have not seen yet, or in a list they have left', async () => {
        vi.setSystemTime(Date.now() + 10_000)
        await arrive('### 3 Key points\nDas Budget reicht [00:12:20]\nDer Saal ist gebucht [00:12:20]')
        live.dismiss(live.suggestions.value.find(({ text }) => text === 'Der Saal ist gebucht'))
        await nextTick()
        expect(hint()).toBeUndefined()
        live.dismiss(live.suggestions.value.find(({ text }) => text === 'Das Budget reicht'))
        await nextTick()
        expect(hint()).toContain('Das Budget reicht')
        props.isShown = false
        await nextTick()
        expect(hint()).toBeUndefined()
    })
})

describe('suggestions of the AI', () => {
    const ANSWER = '### 1 Decisions\nStart im März [00:12:20]\n### 2 Tasks\nMiriam Kaya: zwei Angebote einholen [00:12:20]'

    it('need a yes, after saying what happens with the text', async () => {
        expect(text()).toContain('The AI set up in Cloud can suggest decisions, tasks and notes. It gets the text every few minutes, and once more after the call. Others only see what you accept.')
        await click('Switch on suggestions')
        expect(live.aiState.value).toBe('waiting')
        expect(text()).toContain('The first suggestions come after a few minutes of conversation.')
        await click('Switch off')
        expect(live.aiState.value).toBe('off')
    })

    it('are looked for by a button that says so: three of four people did not know what "new ones" are', async () => {
        await click('Switch on suggestions')
        expect(button('Look for suggestions now')).toBeTruthy()
        expect(button('Look for new suggestions')).toBeFalsy()
        await suggest('### 1 Decisions\n-')
        expect(button('Look for new suggestions')).toBeTruthy()
        expect(button('Look for suggestions now')).toBeFalsy()
    })

    it('are not mentioned without an AI', async () => {
        live.hasAi.value = false
        await nextTick()
        expect(text()).not.toContain('AI')
    })

    it('can be accepted, changed and dismissed', async () => {
        await suggest(ANSWER)
        expect(root.querySelector('[role=status]').textContent).toBe('New suggestions: 2')
        expect(readNotes(editor)).toEqual([])
        const cards = () => [...root.querySelectorAll('.note--suggested')]
        expect(cards()).toHaveLength(2)
        const press = async (card, label) => { [...card.querySelectorAll('button')].find(b => b.textContent.trim() === label).click(); await nextTick() }
        await press(cards()[0], 'Accept')
        expect(readNotes(editor).map(n => n.text)).toEqual(['Start im März'])
        await press(cards()[0], 'Change')
        await fill('Task', 'drei Angebote einholen')
        await submit()
        expect(readNotes(editor).map(n => n.text)).toEqual(['Start im März', 'drei Angebote einholen'])
        expect(cards()).toHaveLength(0)
    })

    it('can be told from what was accepted, not only by the border', async () => {
        await suggest('### 1 Decisions\nHomeoffice bleibt [00:12:20]')
        expect(root.querySelectorAll('.note--suggested [aria-label="Suggestion of the AI"]')).toHaveLength(1)
        await click('Accept')
        expect(root.querySelector('[aria-label="Suggestion of the AI"]')).toBeNull()
    })

    it('are counted in words, and one click away', async () => {
        live.setAi(true)
        await suggest('### 3 Key points\nHomeoffice bleibt [00:12:20]\nDas Budget reicht [00:12:20]')
        const shown = []
        for (const note of root.querySelectorAll('.note')) note.scrollIntoView = () => shown.push(note.textContent)
        expect(button('2 suggestions of the AI')).toBeTruthy()
        await click('2 suggestions of the AI')
        expect(shown.every(text => text.includes('Homeoffice bleibt'))).toBe(true)
        expect(shown).not.toHaveLength(0)
        // Without a mouse as well
        expect(document.activeElement.getAttribute('aria-label')).toBe('Accept: Homeoffice bleibt')
    })

    it('are not worth typing if somebody else was faster', async () => {
        live.setAi(true)
        await suggest('### 1 Decisions\nHomeoffice bleibt [00:12:20]')
        const [suggestion] = live.suggestions.value
        await click('Change')
        expect(root.querySelector('form [role=status]').textContent).toBe('')
        // As if it came from the browser of somebody else
        live.accept(suggestion)
        await nextTick()
        expect(root.querySelector('form [role=status]').textContent).toContain('Somebody else has just accepted this.')
        await click('Cancel')
        expect(live.notes.value.map(note => note.text)).toEqual(['Homeoffice bleibt'])
    })

    it('have a date if somebody has named one', async () => {
        await suggest('### 2 Tasks\nMiriam Kaya: zwei Angebote bis Mittwoch einholen [00:12:20]')
        expect(text()).toContain('Miriam Kaya: zwei Angebote einholen (by Wed, Dec 16, 2026) 12:20')
        await click('Change')
        expect([field('Task').value, field('By when (optional)').value]).toEqual(['zwei Angebote einholen', '2026-12-16'])
    })

    it('do not disturb while somebody is writing', async () => {
        await suggest(ANSWER)
        const card = root.querySelectorAll('.note--suggested')[1]
        ;[...card.querySelectorAll('button')].find(b => b.textContent.trim() === 'Change').click()
        await nextTick()
        await fill('Task', 'halb getippt')
        await suggest('### 2 Tasks\nMiriam Kaya: zwei Angebote der Lieferanten einholen [00:12:20]')
        expect(field('Task').value).toBe('halb getippt')
        await submit()
        expect(readNotes(editor).map(n => n.text)).toEqual(['halb getippt'])
        expect(live.suggestions.value).toEqual([])
    })
})

describe('many notes of the AI', () => {
    const facts = ['Der Hund heißt Rocco', 'Die Garage ist voll', 'Das Konto hat 41.300 Euro', 'Im Keller stehen Aquarien', 'Die Paten zahlen 15 Euro']
    const reply = `### 1 Decisions\n-\n### 2 Tasks\n-\n### 3 Key points\n${facts.map(text => `${text} [00:12:20]`).join('\n')}`
    const cards = () => [...root.querySelectorAll('.note--suggested .note__text')].map(card => facts.find(text => card.textContent.includes(text)))

    it('shows a few, and the others behind them on a click, not behind the button for new ones', async () => {
        await suggest(reply)
        expect(cards()).toHaveLength(3)
        const before = cards()
        await click('2 more notes from the AI')
        await nextTick()
        expect(cards()).toHaveLength(5)
        expect(cards().slice(0, 3)).toEqual(before)
        expect(root.querySelector('.notes__new')).toBeNull()
        expect(root.querySelector('[data-held]')).toBeNull()
        expect(cards()).toContain(facts.find(text => document.activeElement.closest('.note').textContent.includes(text)))
    })

    it('does not say at the bottom that nothing is open as long as some wait', async () => {
        await suggest(reply)
        for (const note of live.suggestions.value) live.dismiss(note)
        await nextTick()
        await nextTick()
        expect(text()).not.toContain('No open suggestions')
        expect(root.querySelector('footer').textContent).toContain('2 more notes from the AI')
    })

    it('leaves the line to the suggestions below once the recording is over', async () => {
        await suggest(reply)
        props.isOver = true
        await nextTick()
        expect(root.querySelector('[data-held]')).toBeNull()
    })
})
