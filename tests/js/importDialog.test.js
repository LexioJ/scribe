import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'

const env = vi.hoisted(() => ({ config: {} }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => env.config }))
vi.mock('@nextcloud/dialogs', () => ({ getFilePickerBuilder: vi.fn() }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const box = tag => ({ render() { return h(tag, Object.values(this.$slots).map(slot => slot())) } })
    return { NcButton: box('button'), NcCheckboxRadioSwitch: box('label'), NcDialog: box('div'), NcNoteCard: box('aside'), NcProgressBar: box('i') }
})
import ImportDialog from '../../src/components/ImportDialog.vue'

let app
const open = (transcriptionMode) => {
    env.config = { transcriptionMode }
    const root = document.createElement('div')
    app = createApp({ render: () => h(ImportDialog, { importRecording: async () => ({}) }) })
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
