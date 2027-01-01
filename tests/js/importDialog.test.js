import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'

const env = vi.hoisted(() => ({ config: {} }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => env.config }))
const picker = vi.hoisted(() => ({ nodes: [], filter: null }))
vi.mock('@nextcloud/dialogs', () => ({
    getFilePickerBuilder: () => {
        const builder = { setMultiSelect: () => builder, setFilter: (filter) => { picker.filter = filter; return builder }, addButton: () => builder, build: () => ({ pickNodes: async () => picker.nodes }) }
        return builder
    },
}))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const box = tag => ({ render() { return h(tag, Object.values(this.$slots).map(slot => slot())) } })
    return { NcButton: box('button'), NcCheckboxRadioSwitch: { props: ['modelValue'], emits: ['update:modelValue'], render() { return h('label', { onClick: () => this.$emit('update:modelValue', !this.modelValue) }, this.$slots.default()) } }, NcDialog: box('div'), NcNoteCard: box('aside'), NcProgressBar: box('i') }
})
import ImportDialog from '../../src/components/ImportDialog.vue'
import { buzz } from './buzz.js'

let app
const open = (transcriptionMode, props = {}) => {
    env.config = { transcriptionMode }
    const root = document.createElement('div')
    app = createApp({ render: () => h(ImportDialog, { importRecording: async () => ({}), importText: async () => ({}), download: async () => new Uint8Array(), canImportSound: true, ...props }) })
    app.mount(root)
    return root
}
afterEach(() => app.unmount())
const EXCEPTION = 'This is an exception to your setting “Only on this device”: the recording goes to the speech recognition chosen by your administration.'

describe('whoever wants speech recognized only on this device', () => {
    it('gets to know before the start that this recording goes to a server, above everything else', () => {
        const root = open('offline')
        const note = root.querySelector('aside')
        expect(note.textContent.trim()).toBe(EXCEPTION)
        expect(note.compareDocumentPosition(root.querySelector('fieldset')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        // For whoever only hears the button
        const start = [...root.querySelectorAll('button')].find(b => b.textContent.includes('Turn into text'))
        expect(start.getAttribute('aria-describedby')).toBe(note.id)
    })
    it('sees it from the first moment, and it stays when a file is chosen', async () => {
        const root = open('offline')
        const input = root.querySelector('input[type=file]')
        Object.defineProperty(input, 'files', { value: [new File(['x'], 'Meeting.mp3')] })
        input.dispatchEvent(new Event('change'))
        await nextTick()
        expect(root.textContent).toContain('Meeting.mp3')
        expect(root.querySelector('aside').textContent.trim()).toBe(EXCEPTION)
    })
    it.each(['auto', 'server', undefined])('nobody else gets this sentence (%s)', (mode) => {
        const root = open(mode)
        expect(root.querySelector('aside')).toBeNull()
        expect(root.textContent).not.toContain('exception')
    })
})

describe('a transcript from another program', () => {
    const talk = [{ start: 0, end: 2000, speaker: 'Speaker 0', text: 'Guten Morgen.' }, { start: 2100, end: 65_000, speaker: 'Speaker 1', text: 'Es geht um den Zaun.' }]
    const file = (name, text, type = '') => new File([text], name, { type })
    const srt = file('Sitzung.srt', buzz(talk, 'srt'))
    const sound = file('Sitzung.mp3', 'x', 'audio/mpeg')
    const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setTimeout(resolve)); await nextTick() }
    const pick = async (root, chosen, which = 0) => {
        const input = root.querySelectorAll('input[type=file]')[which]
        Object.defineProperty(input, 'files', { value: [chosen], configurable: true })
        input.dispatchEvent(new Event('change'))
        await settle()
    }
    const drop = async (root, ...files) => {
        const event = new Event('drop', { bubbles: true, cancelable: true })
        event.dataTransfer = { files }
        root.querySelector('.import').dispatchEvent(event)
        await settle()
        return event
    }
    const button = (root, name) => [...root.querySelectorAll('button')].find(b => b.textContent.includes(name))
    const start = props => { const importText = vi.fn(async () => ({ fileId: 1 })), onDone = vi.fn(); return { root: open('offline', { startsWithText: true, importText, onDone, ...props }), importText, onDone } }

    it('shows who speaks before anything is written, and asks nothing the file has said', async () => {
        const { root, importText, onDone } = start()
        expect(button(root, 'Create transcript').hasAttribute('disabled')).toBe(true)
        await pick(root, srt)
        expect(root.textContent).toContain('2 voices without a name. You name them afterwards.')
        expect(root.textContent).toContain('01:05')
        expect(root.querySelector('q').textContent).toBe('Guten Morgen. Es geht um den Zaun.')
        expect(root.textContent).not.toContain('Who is speaking?')
        expect(root.textContent).not.toContain('Language:')
        // No sound goes anywhere
        expect(root.textContent).not.toContain('exception')
        button(root, 'Create transcript').click()
        await settle()
        expect(importText).toHaveBeenCalledWith(expect.objectContaining({ source: srt, hasHeadings: true, sound: null }))
        expect(onDone).toHaveBeenCalledWith({ fileId: 1 })
    })
    it('shows names, not all of many', async () => {
        const { root } = start()
        await pick(root, file('a.vtt', `WEBVTT\n\n${Array.from({ length: 16 }, (_, i) => `00:${10 + i}.000 --> 00:${10 + i}.900\n<v Person${'ABCDEFGH'[i % 8]}>Ja.\n`).join('\n')}`))
        expect(root.textContent).toContain('PersonA, PersonB, PersonC, PersonD, PersonE, PersonF and 2 more')
    })
    it('lets people say what is no name', async () => {
        const { root, importText } = start()
        const lines = ['Achtung: Stufe.', 'Und weiter.', 'Achtung: Tür.', 'Anna: Gut.', 'Anna: Ja.']
        await pick(root, file('a.srt', buzz(lines.map((text, i) => ({ start: i * 1000, end: i * 1000 + 900, text })), 'srt')))
        const names = () => [...root.querySelectorAll('.import__names label')]
        expect(names().map(label => label.textContent.trim())).toEqual(['Achtung', 'Anna'])
        names()[0].click()
        await settle()
        // The box stays, for whoever has hit the wrong one
        expect(names()).toHaveLength(2)
        button(root, 'Create transcript').click()
        await settle()
        expect(importText.mock.calls[0][0].subtitles.names).toEqual(['Anna'])
        names()[0].click()
        names()[1].click()
        await settle()
        names()[0].click()
        await settle()
        expect(root.textContent).toContain('The file does not say who is speaking')
        expect(root.textContent).toContain('Who is speaking?')
    })
    it('asks nothing about numbers of voices', async () => {
        const { root } = start()
        await pick(root, srt)
        expect(root.querySelector('.import__names')).toBeNull()
    })
    it('lets people choose where nobody is named', async () => {
        const { root } = start()
        await pick(root, file('a.srt', buzz(talk.map(one => ({ ...one, speaker: '' })), 'srt')))
        expect(root.textContent).toContain('The file does not say who is speaking')
        expect(root.textContent).toContain('Who is speaking?')
    })
    it('says what becomes of a text without times', async () => {
        const { root, importText } = start()
        await pick(root, file('a.txt', buzz(talk, 'txt')))
        expect(root.textContent).toContain('This file has no times')
        button(root, 'Create transcript').click()
        await settle()
        expect(importText.mock.calls[0][0].hasHeadings).toBe(false)
    })
    it('takes text and recording together, in any order', async () => {
        const { root, importText } = start()
        expect((await drop(root, sound, srt)).defaultPrevented).toBe(true)
        expect(root.textContent).toContain('Sitzung.mp3')
        button(root, 'Create transcript').click()
        await settle()
        expect(importText).toHaveBeenCalledWith(expect.objectContaining({ source: srt, sound }))
    })
    it('names the buttons for the recording as what they are, and says what was chosen', async () => {
        const { root } = start()
        await pick(root, srt)
        const names = [...root.querySelectorAll('.import__sources button')].map(b => b.textContent.trim())
        expect(new Set(names).size).toBe(4)
        await pick(root, sound, 1)
        expect([...root.querySelectorAll('[role=status]')].some(status => status.textContent.includes('Sitzung.mp3'))).toBe(true)
    })
    it('without a speech service a recording waits for its text', async () => {
        const { root } = start({ canImportSound: false, startsWithText: false })
        expect(root.textContent).toContain('Best is SRT or VTT')
        await drop(root, sound)
        expect(root.querySelector('aside').textContent.trim()).toBe('This is a recording. Now choose the text that belongs to it.')
        await drop(root, srt)
        expect(root.querySelector('aside')).toBeNull()
        expect(root.textContent).toContain('Sitzung.mp3')
    })
    it('becomes the other dialog if somebody chooses a recording, and back', async () => {
        const { root } = start()
        await pick(root, sound)
        expect(button(root, 'Turn into text')).toBeTruthy()
        expect(root.textContent).toContain('exception')
        await pick(root, srt)
        expect(button(root, 'Create transcript')).toBeTruthy()
    })
    // Only names in the title: vitest would write down the whole of a File
    it.each([
        ['Protokoll.docx', 'PK\u0003\u0004', 'Scribe finds no subtitles in this file.'], ['a.srt', '{"a": 1}', 'Scribe finds no subtitles in this file.'],
        ['a.txt', ' ', 'There is no text in this file.'], ['a.vtt', 'WEBVTT\n\n', 'this can come from “Word-level timings”'], ['large.srt', 'x'.repeat(5_000_001), 'This file is too large for a transcript.'],
    ])('says what is wrong with $0', async (name, text, message) => {
        const { root } = start()
        await pick(root, file(name, text))
        expect(root.querySelector('aside').textContent).toContain(message)
        expect(button(root, 'Create transcript').hasAttribute('disabled')).toBe(true)
    })
    it('takes both from Files, where hardly any server knows subtitles', async () => {
        const download = vi.fn(async () => new TextEncoder().encode(buzz(talk, 'srt')))
        const { root } = start({ download })
        picker.nodes = [{ id: 7, basename: 'Sitzung.srt', path: '/Buzz/Sitzung.srt', mime: 'application/octet-stream', size: 90, mtime: new Date(0) }]
        button(root, 'Choose from Nextcloud').click()
        await settle()
        expect(download).toHaveBeenCalledWith('/Buzz/Sitzung.srt')
        expect(root.textContent).toContain('2 voices without a name')
        expect(['a.srt', 'a.txt', 'a.mp3', 'a.md', 'a.pdf'].map(basename => picker.filter({ type: 'file', basename, mime: { md: 'text/markdown' }[basename.slice(2)] ?? 'application/octet-stream' }))).toEqual([true, true, true, false, false])
        expect(picker.filter({ type: 'folder', basename: 'x' })).toBe(true)
    })
    it('stays open if the transcript could not be saved', async () => {
        const { root, onDone } = start({ importText: async () => { throw new Error('500') } })
        await pick(root, srt)
        button(root, 'Create transcript').click()
        await settle()
        expect(root.querySelector('aside').textContent).toContain('The transcript could not be saved.')
        expect(button(root, 'Create transcript').hasAttribute('disabled')).toBe(false)
        expect(onDone).not.toHaveBeenCalled()
    })
})
