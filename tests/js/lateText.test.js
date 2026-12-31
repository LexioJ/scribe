import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({ platformName: 'Cloud' }) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/axios', () => ({ default: { post: async () => ({ data: { contacts: [] } }) } }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'anna', displayName: 'Anna' }) }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: vi.fn() }))
vi.mock('../../src/composables/useAudioUpload.js', () => ({ startAudioUpload: vi.fn() }))
vi.mock('@nextcloud/vue', async () => {
    const { defineComponent, h } = await import('vue')
    const element = tag => defineComponent({ setup: (props, { slots, attrs }) => () => h(tag, attrs, Object.values(slots).map(slot => slot())) })
    const NcButton = defineComponent({ setup: (props, { slots, attrs }) => () => h('button', { type: 'button', ...attrs }, Object.values(slots).map(slot => slot())) })
    return { NcAvatar: element('i'), NcButton, NcLoadingIcon: element('i'), NcNoteCard: element('div'), NcPopover: element('div') }
})
const fake = vi.hoisted(() => ({}))
vi.mock('../../src/composables/useTranscriptionEngine.js', async (original) => ({ ...await original(), useTranscriptionEngine: () => fake.engine }))
vi.mock('../../src/composables/useAudioCapture.js', () => ({ useAudioCapture: () => fake.capture }))

import { createFakeTiptap } from './fakeTiptap.js'
import NotesView from '../../src/components/NotesView.vue'
import { useSession } from '../../src/composables/useSession.js'
import { readNotes } from '../../src/utils/notesDocument.js'
import { listSections } from '../../src/utils/transcriptDocument.js'

/** What people say: [from, voice, sentence]. A word takes 0.35 seconds. */
const WORD_S = 0.35
const GREETING = [2, 1, 'Guten Morgen zusammen, schön dass alle da sind.']
const HALL = 'Wir nehmen den Turnsaal am 23. Jänner, von zehn bis vierzehn Uhr.'

let app, root, session, handlers, tiptap, talk, lag, timer
const textarea = () => root.querySelector('textarea')
const press = async (label) => { [...root.querySelectorAll('button')].find(b => b.textContent.trim() === label).click(); await nextTick(); await nextTick() }
const submit = async () => { root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true })); await nextTick() }
const now = () => fake.capture.elapsedSeconds.value
const until = async (seconds) => { while (now() < seconds) await vi.advanceTimersByTimeAsync(100) }
const saved = () => readNotes(tiptap)[0]
const sectionOf = words => listSections(tiptap).find(({ text }) => text.includes(words))

/** Like WhisperLiveKit: everything it has heard so far, and how far it is behind */
function answer() {
    fake.capture.elapsedSeconds.value = Math.round(now() * 10 + 1) / 10
    const lines = talk.map(([from, speaker, sentence]) => ({
        type: 'segment', speaker: String.fromCharCode(64 + speaker),
        text: ` ${sentence.split(' ').filter((_, i) => from + (i + 1) * WORD_S <= now() - lag).join(' ')}`,
    })).filter(({ text }) => text.trim())
    fake.engine.transcriptionLag.value = lag
    handlers.onSegments(lines)
}

async function record(delay, ...sentences) {
    lag = delay
    talk = [GREETING, ...sentences]
    const started = session.start({ purpose: 'meeting', source: 'microphone', keep: 'text', language: 'de', container: document.createElement('div') })
    await vi.advanceTimersByTimeAsync(500)
    await started
    timer = setInterval(answer, 100)
}

beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2026-12-28T10:00:00') })
    const storage = () => { const values = new Map(); return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key), get length() { return values.size }, key: i => [...values.keys()][i] } }
    vi.stubGlobal('localStorage', storage())
    vi.stubGlobal('sessionStorage', storage())
    fake.engine = {
        connectionState: ref('connected'), hasStopped: ref(false), connectStep: ref('idle'), activeProvider: ref('whisperlivekit'), transcriptionLag: ref(0),
        getProviderInfo: () => ({ supportsDiarization: true }),
        connect: async (options) => { handlers = options }, finish: async () => true, disconnect() {}, pause() {}, resume() {}, sendAudio() {},
    }
    fake.capture = {
        isRecording: ref(false), micLevel: ref(0), screenLevel: ref(0), elapsedSeconds: ref(0), exactSeconds() { return this.elapsedSeconds.value }, formattedTime: ref('00:00'),
        startCapture: async () => { fake.capture.isRecording.value = true }, stopCapture() {}, discardPrepared() {}, pauseCapture() {}, resumeCapture() {}, getStream: () => null, changeFormat: async () => {},
    }
    window.OCA = { Text: { createEditor: async ({ el, onLoaded }) => {
        tiptap = createFakeTiptap()
        el.innerHTML = '<div class="ProseMirror"></div>'
        el.firstChild.editor = tiptap
        setTimeout(onLoaded, 0)
        return { save: async () => {}, destroy() { el.innerHTML = '' } }
    } } }
    const files = { create: async title => ({ fileId: 7, title, path: '/x.md' }), remove: async () => {}, whenUnlocked: change => change(), look: async () => ({ path: '/x.md', content: tiptap.getText() }), discard: async () => {} }
    root = document.body.appendChild(document.createElement('div'))
    app = createApp({ setup() {
        session = useSession({ user: { uid: 'anna', displayName: 'Anna' }, files })
        return () => h(NotesView, { live: session.notes, inApp: true, people: [], day: new Date(2026, 11, 28) })
    } })
    app.mount(root)
})
afterEach(() => {
    clearInterval(timer)
    app.unmount()
    root.remove()
    delete window.OCA
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

// 9 to 13 seconds: the sentence. After "von zehn" somebody presses the button.
describe.each([0, 1.5, 4, 8])('the text comes %s seconds late', (delay) => {
    const HEARD_HALF = 9 + 9 * WORD_S + delay + 0.1

    it('half a sentence in the form gets its end', async () => {
        await record(delay, [9, 2, HALL], [16, 1, 'Gut, dann kommen wir zum nächsten Punkt.'])
        await until(HEARD_HALF)
        await press('Decision')
        expect(textarea().value).toMatch(/23\. Jänner, von/)
        expect(textarea().value).not.toContain('vierzehn')
        await until(HEARD_HALF + 14 + delay)
        expect(textarea().value).toMatch(/bis (?:vierzehn|14) Uhr/)
    })

    it('… also if the same person has said something before: then it stands in the middle of a section', async () => {
        await record(delay, [5, 2, 'Ich habe gestern mit der Schule gesprochen.'], [9, 2, HALL], [16, 1, 'Gut, dann kommen wir zum nächsten Punkt.'])
        await until(HEARD_HALF)
        await press('Decision')
        await until(HEARD_HALF + 14 + delay)
        expect(sectionOf('Turnsaal').text).toContain('Schule')
        expect(textarea().value).toMatch(/bis (?:vierzehn|14) Uhr/)
    })

    it('… and if nobody says anything after it', async () => {
        await record(delay, [9, 2, HALL])
        await until(HEARD_HALF)
        await press('Decision')
        await until(HEARD_HALF + 14 + delay)
        expect(textarea().value).toMatch(/bis (?:vierzehn|14) Uhr/)
    })

    it('the entry has the time at which it was said', async () => {
        await record(delay, [9, 2, HALL], [16, 1, 'Gut, dann kommen wir zum nächsten Punkt.'])
        await until(HEARD_HALF)
        await press('Decision')
        await until(HEARD_HALF + 14 + delay)
        await submit()
        expect(Math.abs(saved().at - 9)).toBeLessThanOrEqual(1.5)
        expect(saved().at).toBeCloseTo(sectionOf('Turnsaal').start, 0)
    })

    it('Enter in the middle waits for the end, and keeps that time', async () => {
        await record(delay, [9, 2, HALL], [16, 1, 'Gut, dann kommen wir zum nächsten Punkt.'])
        await until(HEARD_HALF)
        await press('Decision')
        await submit()
        expect(saved()).toBeUndefined()
        await until(HEARD_HALF + 14 + delay)
        expect(saved().text).toMatch(/bis (?:vierzehn|14) Uhr/)
        expect(Math.abs(saved().at - 9)).toBeLessThanOrEqual(1.5)
    })

    it('what is said later does not get into it', async () => {
        await record(delay, [9, 2, HALL], [16, 1, 'Dann beschließen wir noch: Das Zelt bleibt stehen.'])
        await until(HEARD_HALF)
        await press('Decision')
        await until(HEARD_HALF + 20 + 2 * delay)
        expect(textarea().value).toContain('Turnsaal')
        expect(textarea().value).not.toContain('Zelt')
    })

    describe('another sentence of the same person is not taken for it', () => {
        const SCHOOL = [5, 2, 'Ich habe gestern mit der Schule gesprochen.']
        /** Pressed after so many words of the sentence that begins at 9 */
        const pressAfter = async (words) => { await until(9 + words * WORD_S + delay + 0.1); await press('Decision') }
        const LATER = 30 + 2 * delay

        it('two short ones right after each other', async () => {
            await record(delay, SCHOOL, [9, 2, 'Wir nehmen den großen Saal.'], [10.8, 2, 'Wir nehmen auch den Zaun.'], [18, 1, 'Gut, danke.'])
            await pressAfter(5)
            await until(LATER)
            expect(textarea().value).toMatch(/^Wir nehmen den großen Saal/)
        })

        it('the same words twice, with another end', async () => {
            await record(delay, SCHOOL, [9, 2, 'Wir nehmen den Turnsaal am Montag um zehn.'], [12, 2, 'Wir nehmen den Turnsaal am Dienstag um elf.'], [18, 1, 'Gut, danke.'])
            await pressAfter(6)
            await until(LATER)
            expect(textarea().value).toMatch(/Montag um (?:zehn|10)/)
        })

        it('the same words before it: the second one is meant', async () => {
            await record(delay, [3.5, 2, 'Wir nehmen den Turnsaal am Montag.'], [9, 2, 'Wir nehmen den Turnsaal am Dienstag um elf.'], [18, 1, 'Gut, danke.'])
            await pressAfter(6)
            await until(LATER)
            expect(textarea().value).toMatch(/Dienstag um (?:elf|11)/)
        })

        it.each([['the form is only open', false], ['Enter waits for the end', true]])('somebody goes on speaking for long, and %s', async (what, isSent) => {
            await record(delay, SCHOOL, [9, 2, HALL], [13.7, 2, 'Wir nehmen auch das Zelt vom Verein am 24. Jänner.'], [17.5, 2, 'Wir beschließen den Preis von zehn Euro.'], [25, 1, 'Gut, danke.'])
            await pressAfter(9)
            if (isSent) await submit()
            await until(LATER + 5)
            const { value } = isSent ? { value: saved().text } : textarea()
            expect(value).toMatch(/^Wir nehmen den Turnsaal am 23\. Jänner, von (?:zehn|10) bis (?:vierzehn|14) Uhr/)
            expect(value).not.toMatch(/Zelt|Preis/)
        })
    })
})

describe.each([0, 4])('another sentence that arrives while the form is open, %s seconds late', (delay) => {
    const POWER = 'Der Strom im Turnsaal reicht für vier Lötkolben.'
    const others = () => [...root.querySelectorAll('.note__others button')].map(button => button.textContent.trim())
    const status = () => root.querySelector('.notes > [role=status]').textContent
    /** @returns {Promise<string[]>} everything that has stood in the form until then */
    async function watchForm(seconds) {
        const seen = [textarea().value]
        const end = now() + seconds
        while (now() < end) {
            await vi.advanceTimersByTimeAsync(100)
            if (textarea().value !== seen.at(-1)) seen.push(textarea().value)
        }
        return seen
    }

    it.each([0.5, 1, 1.5, 2, 3, 5])('never takes the place of a finished one, begun %s seconds before the press', async (before) => {
        // The first one stands in the text, the second one is on its way as the button is pressed
        const second = 24
        await record(delay, [9, 2, POWER], [second, 1, 'Du, Hedwig, das Geschäft hat bis zum 13. zu.'], [second + 5, 2, 'Dann hole ich die Plakate.'], [second + 9, 1, 'Danke.'])
        await until(second + before)
        await press('Note')
        const seen = await watchForm(16)
        // Before that, only what stood there from the beginning, or its own end
        expect(seen.every(words => words === seen.at(-1) || seen.at(-1).startsWith(words.replace(/[.,]$/, '')))).toBe(true)
        if (delay) expect(seen.at(-1)).toContain('Strom im Turnsaal')
    })

    it('stands below the form then, behind the others: nothing moves away from under the mouse', async () => {
        await record(delay, [4, 1, 'Wir haben noch zwei Räume frei.'], [9, 2, POWER], [20, 1, 'Das Geschäft hat bis zum 13. Jänner zu.'], [25, 2, 'Danke.'])
        await until(19 + delay)
        await press('Note')
        const before = others()
        expect(before.length).toBeGreaterThan(0)
        expect(textarea().value).toContain('Strom')
        await watchForm(2)
        if (delay) await watchForm(6)
        expect(textarea().value).toContain('Strom')
        if (delay) expect(others()).toEqual([...before, expect.stringContaining('Das Geschäft hat')])
    })

    it('the focus stays on "Save" when the end of the sentence comes, and a screen reader hears it', async () => {
        await record(delay, [9, 2, HALL], [16, 1, 'Gut, dann kommen wir zum nächsten Punkt.'])
        await until(9 + 9 * WORD_S + delay + 0.1)
        await press('Decision')
        textarea().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
        root.querySelector('form [type=submit]').focus()
        await watchForm(14 + delay)
        expect(textarea().value).toMatch(/bis (?:vierzehn|14) Uhr/)
        expect(document.activeElement).toBe(root.querySelector('form [type=submit]'))
        expect(status()).toContain(textarea().value)
    })

    it.each(['[role=combobox]', 'input[type=date]'])('… and so it does on %s: from the text, Tab leads there first', async (field) => {
        await record(delay, [9, 2, 'Ich reserviere den Turnsaal bis vierzehn Uhr.'], [16, 1, 'Gut, dann kommen wir zum nächsten Punkt.'])
        await until(9 + 5 * WORD_S + delay + 0.1)
        await press('Task')
        const before = textarea().value
        textarea().dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
        root.querySelector(field).focus()
        await watchForm(14 + delay)
        expect(textarea().value).not.toBe(before)
        expect(document.activeElement).toBe(root.querySelector(field))
    })
})

it('whoever presses the button before the voice has arrived as text gets that sentence, once it is there', async () => {
    await record(4, [9, 2, HALL], [16, 1, 'Gut, dann kommen wir zum nächsten Punkt.'])
    await until(9 + 12 * WORD_S + 0.3) // just said, and nothing of it stands there
    await press('Decision')
    expect(textarea().value).toBe('')
    await until(28)
    expect(textarea().value).toContain('Turnsaal')
})
