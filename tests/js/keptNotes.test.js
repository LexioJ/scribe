import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'

vi.mock('../../src/utils/session.js', async original => ({ ...await original(), makeSure: async () => {} }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path, generateOcsUrl: path => path }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'anna' }), getRequestToken: () => 'x' }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showInfo: vi.fn() }))
const people = vi.hoisted(() => [{ actorType: 'users', actorId: 'ben', displayName: 'Ben Wolf' }])
const slow = vi.hoisted(() => ({ names: 0 }))
vi.mock('@nextcloud/axios', () => ({ default: { get: async () => {
    if (slow.names) await new Promise(resolve => setTimeout(resolve, slow.names))
    return { data: { ocs: { data: people } } }
} } }))
const ai = vi.hoisted(() => ({ run: null }))
const server = vi.hoisted(() => ({}))
vi.mock('../../src/composables/useTranscriptFiles.js', () => ({ useTranscriptFiles: () => ({ look: async () => ({ path: 'Scribe/x.md', content: server.read() }) }) }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: (...args) => ai.run(...args) }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const element = tag => (props, { slots }) => h(tag, props, slots.default?.())
    return { NcAvatar: element('i'), NcButton: element('button'), NcLoadingIcon: element('progress'), NcNoteCard: element('div'), NcPopover: { props: ['shown'], emits: ['update:shown'], render() { return h('div', [h('div', { onClick: () => this.$emit('update:shown', !this.shown) }, this.$slots.trigger()), this.shown ? this.$slots.default() : null]) } } }
})

import { callLook } from '../../src/talk/callLook.js'
import KeptNotes from '../../src/components/KeptNotes.vue'
import { findKeptNotes, saveNotes } from '../../src/talk/keptNotes.js'
import { addNote, readNotes } from '../../src/utils/notesDocument.js'
import { appendSection } from '../../src/utils/transcriptDocument.js'
import { createFakeTiptap } from './fakeTiptap.js'

const NOTE = { kind: 'task', text: 'zwei Angebote einholen', person: 'Ben Wolf', at: 3 }
const OTHERS = [{ kind: 'decision', text: 'Start im März', person: '', at: 9 }, { kind: 'question', text: 'Wer schult?', person: '', at: 12 }]
let inDocument
let documentNow // as it stands on the server
let loadMs
let isStorageFull
let spoken // at 10 minutes
let send
let app
let root
let posting
const text = () => root.textContent.replace(/\s+/g, ' ').trim()
const pass = (ms) => vi.advanceTimersByTimeAsync(ms)

function open() {
    root = document.createElement('div')
    posting = []
    app = createApp({ render: () => h(KeptNotes, { token: 'abc', transcript: { id: 7, title: 'Budgetrunde', documents: [{ fileId: 7, kind: 'transcript', isOwn: true, path: 'Scribe/Budgetrunde.md' }] }, kept: findKeptNotes(7), onBusy: work => posting.push(work) }) })
    app.mount(root)
}
const press = (label = 'Post in the chat (1)') => [...root.querySelectorAll('button')].find(b => b.textContent.trim() === label || b.getAttribute('aria-label') === label).click()
const lines = () => [...root.querySelectorAll('li')].map(li => li.textContent.replace(/\s+/g, ' ').trim())

beforeEach(() => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    sessionStorage.clear()
    saveNotes(7, { sharedId: null, notes: [NOTE], suggestions: [], sent: [], handled: [] })
    inDocument = [NOTE]
    loadMs = 100
    slow.names = 0
    isStorageFull = false
    server.read = () => isStorageFull ? '' : documentNow.getText()
    spoken = ''
    send = vi.fn(async () => ({ ok: true }))
    // Before a message is sent again, Scribe looks whether it stands in the chat already
    vi.stubGlobal('fetch', (address, options = {}) => options.method === 'GET' ? Promise.resolve({ ok: true, status: 200, json: async () => ({ ocs: { data: [] } }) }) : send(address, options))
    window.OCA = {
        Text: {
            createEditor: async ({ el, onLoaded }) => {
                const tiptap = documentNow = createFakeTiptap()
                tiptap.commands.setContent('<h1>Budgetrunde</h1>')
                inDocument.forEach(note => addNote(tiptap, note))
                if (spoken) appendSection(tiptap, { text: spoken, startTime: 600, endTime: 610 }, '@Anna')
                el.innerHTML = '<div class="ProseMirror"></div>'
                el.firstChild.editor = tiptap
                setTimeout(onLoaded, loadMs)
                return { save: async () => { if (isStorageFull) throw new Error('507') }, destroy() {} }
            },
        },
    }
    open()
})
afterEach(() => {
    app.unmount()
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    delete window.OCA
})
const sent = () => send.mock.calls.map(([, { body }]) => JSON.parse(body).message)

it('lead to the minutes at the end of a long list, not only at its beginning', async () => {
    const link = () => [...root.querySelectorAll('[href]')].find(({ textContent }) => textContent.includes('Create minutes'))
    expect(link()).toBeUndefined()
    app.unmount()
    saveNotes(7, { sharedId: null, notes: [NOTE, ...OTHERS], suggestions: [{ id: 'a', kind: 'point', text: 'Der Aufzug fährt wieder.', person: '', at: 20 }, { id: 'b', kind: 'point', text: 'Die Kantine öffnet um elf.', person: '', at: 30 }], sent: [], handled: [] })
    open()
    await nextTick()
    expect(link().getAttribute('href')).toBe('/apps/scribe/#transcript=7&minutes')
    expect(root.querySelector('.suggestions').compareDocumentPosition(link()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
})

it('are posted as they stand in the document now', async () => {
    expect(text()).toBe('OverviewOne entry is not in the chat yet.TasksBen Wolf: zwei Angebote einholen Post in the chat (1)Is something missing?DecisionTaskOpen questionNote')
    inDocument = [{ ...NOTE, text: 'drei Angebote einholen' }]
    press()
    press() // too quickly
    await pass(1000)
    expect(sent()).toEqual(['- [ ] @"ben" drei Angebote einholen'])
    expect(text()).toBe('OverviewEverything is in the chat.TasksBen Wolf: drei Angebote einholen in the chatEverything is in the chat.Is something missing?DecisionTaskOpen questionNote')
    expect(new Set(posting).size).toBe(1)
})

it('can be chosen one by one, without waiting for each other', async () => {
    app.unmount()
    inDocument = [...OTHERS, NOTE]
    saveNotes(7, { sharedId: null, notes: inDocument, suggestions: [], sent: [], handled: [] })
    open()
    expect(lines()).toEqual(['Start im März', 'Ben Wolf: zwei Angebote einholen', 'Wer schult?'])
    press('Post in the chat: Wer schult?')
    await pass(50) // the document is still loading
    press('Post in the chat: zwei Angebote einholen')
    await pass(1000)
    expect(sent()).toEqual(['**Open question:** Wer schult?', '- [ ] @"ben" zwei Angebote einholen'])
    expect(lines()).toEqual(['Start im März', 'Ben Wolf: zwei Angebote einholen in the chat', 'Wer schult? in the chat'])
    // On the way to another conversation both get the time they need
    let isDone = false
    Promise.all(posting).then(() => { isDone = true })
    await pass(0)
    expect(isDone).toBe(true)
    // The next time all are there, and only the last one is offered
    app.unmount()
    open()
    expect(lines()).toEqual(['Start im März', 'Ben Wolf: zwei Angebote einholen in the chat', 'Wer schult? in the chat'])
    press('Post in the chat (1)')
    await pass(1000)
    expect(sent()).toHaveLength(3)
    app.unmount()
    open()
    expect(text()).toContain('Everything is in the chat.')
    expect(lines()).toHaveLength(3)
})

it('tell which of them are in the chat with older words', async () => {
    app.unmount()
    const [start, school] = OTHERS
    inDocument = [{ ...start, text: 'Start im April' }, NOTE, school]
    saveNotes(7, { sharedId: null, notes: inDocument, suggestions: [], sent: [{ now: inDocument[0], then: start }, { now: school, then: school }], handled: [] })
    open()
    expect(lines()).toEqual(['Start im April · older version in the chat', 'Ben Wolf: zwei Angebote einholen', 'Wer schult? in the chat'])
    press('Post in the chat: Start im April')
    await pass(1000)
    expect(sent()).toEqual(['**Decision:** Start im April'])
    expect(lines()).toEqual(['Start im April in the chat', 'Ben Wolf: zwei Angebote einholen', 'Wer schult? in the chat'])
})

it('can be corrected and removed, and then go into the chat like that', async () => {
    app.unmount()
    inDocument = [...OTHERS, NOTE]
    saveNotes(7, { sharedId: null, notes: inDocument, suggestions: [], sent: [], handled: [] })
    open()
    press('Change: zwei Angebote einholen')
    await pass(100)
    root.querySelector('.person-field input').click()
    await pass(0)
    expect(root.querySelector('.person-field [role=listbox]').textContent).toContain('Ben Wolf')
    const field = root.querySelector('textarea')
    field.value = 'drei Angebote einholen'
    field.dispatchEvent(new Event('input'))
    root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
    await pass(1000)
    inDocument = readNotes(documentNow)
    expect(inDocument).toContainEqual({ ...NOTE, text: 'drei Angebote einholen', userId: 'ben' })
    expect(lines()).toEqual(['Start im März', 'Ben Wolf: drei Angebote einholen', 'Wer schult?'])
    press('Change: Wer schult?')
    await pass(0)
    press('Remove')
    await pass(1000)
    inDocument = readNotes(documentNow)
    expect(inDocument).toHaveLength(2)
    expect(lines()).toEqual(['Start im März', 'Ben Wolf: drei Angebote einholen', 'Removed: Wer schult?Undo'])
    // Whoever goes to another conversation leaves time for that
    expect(posting).toHaveLength(2)
    await Promise.all(posting)
    app.unmount()
    open()
    expect(lines()).toEqual(['Start im März', 'Ben Wolf: drei Angebote einholen'])
    press('Post all in the chat (2)')
    await pass(1000)
    expect(sent()).toEqual(['**Decisions**\n- Start im März\n\n**Tasks**\n- [ ] @"ben" drei Angebote einholen'])
})

describe('suggestions of the AI', () => {
    const MOVE = { id: 'a', kind: 'decision', text: 'Der Umzug ist im Mai', person: '', at: 520 }
    const BUDGET = { id: 'b', kind: 'point', text: 'Das Budget reicht', person: '', at: 530 }
    const keep = (more) => {
        app.unmount()
        saveNotes(7, { sharedId: null, notes: [NOTE], suggestions: [MOVE, BUDGET], sent: [], handled: [], ...more })
        open()
    }
    const cards = () => [...root.querySelectorAll('.note--suggested .note__text')].map(card => card.textContent.replace(/\s+/g, ' ').trim().replace(/ \d\d:\d\d$/, ''))
    const pressIn = (text, label) => [...root.querySelectorAll('.note--suggested')].find(card => card.textContent.includes(text)).querySelectorAll('button').forEach(b => { if (b.textContent.trim() === label) b.click() })

    it('are still there, and can be accepted and dismissed', async () => {
        keep()
        await nextTick()
        expect(cards()).toEqual(['Der Umzug ist im Mai', 'Das Budget reicht'])
        expect(text()).toContain('Suggestions of the AI (2)')
        slow.names = 5000 // nobody waits for them here
        pressIn('Der Umzug', 'Accept')
        await pass(50)
        expect(cards()).toEqual(['Das Budget reicht'])
        await pass(2000)
        expect(readNotes(documentNow).map(note => note.text)).toEqual(['Der Umzug ist im Mai', NOTE.text])
        expect(lines()).toEqual(['Der Umzug ist im Mai', 'Ben Wolf: zwei Angebote einholen'])
        expect(posting).toHaveLength(1) // leaving the conversation waits for it
        pressIn('Das Budget', 'Dismiss')
        await pass(1000)
        expect(cards()).toEqual([])
        expect(findKeptNotes(7)).toMatchObject({ suggestions: [], notes: [{}, {}] })
    })

    it('are changed with the words from the document, which has to be read first', async () => {
        spoken = 'Dann ist das nächste Treffen also im Jänner, wieder um zehn Uhr hier im Videoraum.'
        keep({ suggestions: [{ ...MOVE, text: 'Das nächste Treffen ist im Jänner', at: 600 }] })
        await nextTick()
        pressIn('Das nächste Treffen', 'Change')
        await nextTick()
        const field = root.querySelector('textarea')
        field.value = 'Das nächste Treffen ist am 19. Jänner'
        field.dispatchEvent(new Event('input'))
        expect(text()).not.toContain('Said at')
        await pass(1000)
        expect(text()).toContain('Said at 10:00: “Dann ist das nächste Treffen also im Jänner, wieder um zehn Uhr hier im Videoraum.”')
        expect(root.querySelector('textarea')).toBe(field)
        expect(field.value).toBe('Das nächste Treffen ist am 19. Jänner')
    })

    it('also if nothing was accepted during the call', async () => {
        inDocument = []
        keep({ notes: [] })
        await nextTick()
        expect(cards()).toHaveLength(2)
        expect(text()).not.toContain('in the chat')
        app.unmount()
        sessionStorage.clear()
        saveNotes(7, { sharedId: null, notes: [], suggestions: [], sent: [], handled: [] })
        expect(findKeptNotes(7)).toBeNull()
        saveNotes(7, { sharedId: null, notes: [NOTE], suggestions: [], sent: [], handled: [] })
        open()
    })

    it('leave out what somebody has written down in the same words', () => {
        const { id, ...accepted } = MOVE
        saveNotes(7, { sharedId: null, notes: [accepted], suggestions: [MOVE, BUDGET], sent: [], handled: [] })
        expect(findKeptNotes(7).suggestions).toEqual([BUDGET])
    })

    it('are completed on demand if the AI has not read everything', async () => {
        ai.run = vi.fn(async () => '### 1 Decisions\nDas nächste Treffen ist im Jänner [00:10:00]')
        spoken = 'Dann ist das nächste Treffen also im Jänner, wieder um zehn Uhr hier im Videoraum.'
        keep({ suggestions: [MOVE], hasRest: true, answeredUntil: 530 })
        expect(text()).toContain('The AI has not read yet what was said last.')
        expect(ai.run).not.toHaveBeenCalled()
        slow.names = 5000 // nobody waits for them here
        press('Let it read')
        await nextTick()
        expect(text()).toContain('The AI is still reading what was said last.')
        await pass(2000)
        expect(ai.run.mock.calls[0][0]).toContain('wieder um zehn Uhr hier im Videoraum')
        expect(cards()).toEqual(['Der Umzug ist im Mai', 'Das nächste Treffen ist im Jänner'])
        expect(text()).not.toContain('has not read yet')
    })
})

it('tell if a correction could not be stored', async () => {
    const correct = async (words) => {
        press(`Change: ${inDocument[0].text}`)
        await pass(1000)
        root.querySelector('textarea').value = words
        root.querySelector('textarea').dispatchEvent(new Event('input'))
        root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
        await pass(6000)
        inDocument = readNotes(documentNow)
    }
    isStorageFull = true
    await correct('drei Angebote einholen')
    expect(text()).toContain('drei Angebote einholen')
    expect(text()).toContain('The transcript could not be saved completely.')
    isStorageFull = false
    await correct('vier Angebote einholen')
    expect(text()).not.toContain('The transcript could not be saved completely.')
})

it('are posted once, also if somebody leaves the conversation and comes back meanwhile', async () => {
    loadMs = 8000 // a slow server
    press()
    await pass(1000)
    app.unmount()
    open()
    press()
    await pass(30_000)
    expect(sent()).toHaveLength(1)
})

it('are offered again if it did not work', async () => {
    send.mockResolvedValueOnce({ ok: false, status: 500 })
    press()
    await pass(1000)
    expect(text()).toContain('The message could not be sent.')
    expect(findKeptNotes(7).notes).toEqual([NOTE])
    press()
    await pass(1000)
    expect(text()).toContain('Everything is in the chat.')
    expect(send).toHaveBeenCalledTimes(2)
})

it('are posted as they are known here if the document cannot be opened', async () => {
    window.OCA.Text.createEditor = async () => { throw new Error('locked') }
    press()
    await pass(1000)
    expect(sent()).toEqual(['- [ ] @"ben" zwei Angebote einholen'])
})

it('are nothing to talk about if somebody has deleted them', async () => {
    inDocument = []
    press()
    await pass(1000)
    await nextTick()
    expect(send).not.toHaveBeenCalled()
    expect(text()).toBe('OverviewAll entries were removed.Is something missing?DecisionTaskOpen questionNote')
})

describe('the AI looks through an earlier transcript', () => {
    const SAID = 'Der Umzug ist also im Mai, das machen wir so, und das Budget beträgt 45.000 Euro. '.repeat(3).trim()
    const FOUND = '### 1 Decisions\nDer Umzug ist im Mai [00:10:00]\n### 3 Key points\nDas Budget beträgt 45.000 Euro [00:10:00]'
    const all = () => [...root.querySelectorAll('section.look')].map(own => own.textContent.replace(/\s+/g, ' ').trim())
    const openTwo = () => {
        app.unmount()
        root = document.createElement('div')
        posting = []
        app = createApp({ render: () => [7, 8].map(id => h('div', { id: `t${id}` }, h(KeptNotes, { token: 'abc', hasAi: true, transcript: { id, title: `Runde ${id}`, started: 1, documents: [] }, kept: findKeptNotes(id, true), onBusy: work => posting.push(work) }))) })
        app.mount(root)
    }
    const pressIn = (id, label) => [...root.querySelectorAll(`#t${id} button`)].find(b => b.textContent.trim() === label).click()
    afterEach(() => { callLook().cancel(7); callLook().cancel(8) })
    it('only this one gets the answers, also after the page was left meanwhile, and nothing is sent before', async () => {
        const waiting = []
        ai.run = vi.fn(prompt => new Promise(resolve => waiting.push([prompt, resolve])))
        spoken = SAID
        saveNotes(8, { sharedId: null, notes: [], suggestions: [], sent: [], handled: [] })
        openTwo()
        await pass(2000)
        expect([ai.run.mock.calls.length, all().length]).toEqual([0, 2])
        pressIn(7, 'Look through the text')
        expect(posting).toHaveLength(1)
        await pass(2000)
        expect(ai.run.mock.calls.length).toBeGreaterThan(0)
        app.unmount()
        for (const [, resolve] of waiting.splice(0)) resolve(FOUND)
        await pass(3000)
        for (const [, resolve] of waiting.splice(0)) resolve('')
        await pass(3000)
        expect([callLook().find(7).state, callLook().find(8)]).toEqual(['ready', null])
        openTwo()
        await pass(3000)
        expect(callLook().find(7).state).toBe('done')
        expect([findKeptNotes(7, true).suggestions.length > 0, findKeptNotes(8, true).suggestions]).toEqual([true, []])
        expect(root.querySelector('#t8 .suggestions__item, #t8 .suggestions li')).toBe(null)
    })
    it('loaded anew while it reads: it goes on only when somebody presses, and only with the rest', async () => {
        ai.run = vi.fn(async () => '')
        spoken = SAID
        sessionStorage.setItem('scribe-notes-look-8', JSON.stringify({ state: 'reading', title: 'Runde 8', done: 1, total: 3, missing: 0, answers: { '1 2': '' }, userId: 'anna', openedAt: Date.now() }))
        saveNotes(8, { sharedId: null, notes: [], suggestions: [], sent: [], handled: [] })
        openTwo()
        await pass(20_000)
        expect([ai.run.mock.calls.length, all()[1]]).toEqual([0, expect.stringContaining('The reading was interrupted')])
        pressIn(8, 'Go on reading')
        await pass(5000)
        expect([ai.run.mock.calls.length > 0, callLook().find(8).state, callLook().find(7)]).toEqual([true, 'done', null])
    })
})
