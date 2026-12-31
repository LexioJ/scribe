import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'

const ai = vi.hoisted(() => ({ run: null }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: (...args) => ai.run(...args) }))
vi.mock('../../src/utils/platform.js', () => ({ platformName: () => 'Wolke' }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, values = {}) => text.replace(/\{(\w+)\}/g, (all, name) => values?.[name] ?? all) }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return {
        NcDialog: { props: ['name'], emits: ['closing'], render() { return h('div', { role: 'dialog' }, [this.$slots.default(), h('footer', this.$slots.actions()), h('button', { class: 'x', onClick: () => this.$emit('closing') }, 'X')]) } },
        NcButton: { props: ['disabled'], render() { return h('button', { disabled: this.disabled }, this.$slots.default()) } },
        NcNoteCard: { props: ['type'], render() { return h('div', { 'data-type': this.type }, this.$slots.default()) } },
        NcLoadingIcon: { render: () => h('i') },
    }
})
import { waitForAnswer } from '../../src/composables/useReachable.js'
import TidyDialog from '../../src/components/TidyDialog.vue'

const flush = async () => { for (let i = 0; i < 20; i++) await nextTick() }
const TEXT = 'Gedanken\n\nScribe - 27.12.2026, 08:30:37 – 08:32:10\n\nÄhm, ich muss noch die Bühne bestellen, das kostet 500 Euro.'
let fileId = 0
let app
async function open({ text = TEXT, title = 'Gedanken', create = vi.fn(async (name) => ({ fileId: 99, title: name })), id = ++fileId } = {}) {
    const root = document.createElement('div')
    document.body.append(root)
    const events = { close: vi.fn(), saved: vi.fn() }
    app = createApp({ render: () => h(TidyDialog, { file: { fileId: id }, title, text, create, onClose: events.close, onSaved: events.saved }) })
    app.mount(root)
    await flush()
    const button = (name) => [...root.querySelectorAll('button')].find(e => e.textContent.trim() === name)
    return { root, events, create, id, button, text: () => root.textContent, 
        // Vue ignores a click in the very millisecond in which the button has appeared, if something above it listens as well
        press: async (name) => { await new Promise(resolve => setTimeout(resolve, 2)); button(name).click(); await flush() },
     }
}
beforeEach(() => {
    document.body.innerHTML = ''
    ai.run = vi.fn(async () => '- [ ] Die Bühne bestellen, das kostet 500 Euro.')
})

describe('tidying up a dictation', () => {
    it('sends nothing before somebody wants it, and says who reads it', async () => {
        const page = await open()
        expect(ai.run).not.toHaveBeenCalled()
        expect(page.text()).toContain('The AI set up in Wolke reads the dictation')
        await page.press('Tidy up')
        expect(ai.run.mock.calls[0][0]).toContain('ich muss noch die Bühne bestellen')
        // Neither title nor time belong to it
        expect(ai.run.mock.calls[0][0]).not.toContain('Gedanken')
        expect(ai.run.mock.calls[0][0]).not.toContain('08:30')
    })

    it('shows the result, and saves it only then, as a file of its own', async () => {
        const page = await open()
        await page.press('Tidy up')
        expect(page.root.querySelector('.preview li').textContent).toContain('Die Bühne bestellen')
        expect(page.create).not.toHaveBeenCalled()
        await page.press('Save as a new file')
        expect(page.create).toHaveBeenCalledWith('Gedanken (tidied)', '- [ ] Die Bühne bestellen, das kostet 500 Euro.\n')
        expect(page.events.saved).toHaveBeenCalledWith({ fileId: 99, title: 'Gedanken (tidied)' })
    })

    it('says beside a mark what was said, and puts it in with one click', async () => {
        ai.run = vi.fn(async () => 'Die Bühne kostet 900 Euro.')
        const page = await open()
        await page.press('Tidy up')
        expect(page.root.querySelector('mark').textContent).toBe('900 Euro')
        expect(page.text()).toContain('It says “900 Euro” here, but you said: “Ähm, ich muss noch die Bühne bestellen, das kostet 500 Euro.”')
        expect(page.text()).toContain('Marked in the text, please check: 1')
        // It belongs to the mark, so it does not stand among what is missing
        expect(page.root.querySelector('.tidy__missing')).toBeNull()
        await page.press('Put in “500 Euro”')
        expect(page.root.querySelector('mark')).toBeNull()
        expect(page.root.querySelector('.preview').textContent).toContain('Die Bühne kostet 500 Euro.')
        expect(page.root.querySelector('.preview').textContent).toContain('Checked by you')
        await page.press('Save as a new file')
        expect(page.create.mock.calls[0][1]).toContain('Die Bühne kostet 500 Euro.')
    })

    it('mark, hint and button mean the same place, also if the same digits stand in a right number', async () => {
        const text = 'Die Rechnung über 1450 Euro ist bezahlt. Frau Huber bekommt noch 540 Euro zurück.'
        ai.run = vi.fn(async () => '- Die Rechnung über 1450 Euro ist bezahlt.\n- Frau Huber bekommt noch 450 Euro zurück.')
        const page = await open({ text })
        await page.press('Tidy up')
        const [right, wrong] = page.root.querySelectorAll('.preview li')
        expect(right.querySelector('mark, button')).toBeNull()
        expect([...wrong.querySelectorAll('mark')].map(mark => mark.textContent)).toEqual(['450 Euro'])
        await page.press('Put in “540 Euro”')
        await page.press('Save as a new file')
        expect(page.create.mock.calls[0][1]).toContain('- Die Rechnung über 1450 Euro ist bezahlt.\n- Frau Huber bekommt noch 540 Euro zurück.')
    })

    describe('a sentence nobody has dictated', () => {
        const LETTER = 'Sehr geehrte Frau Huber, die Fliesen im Badezimmer sind fertig verlegt. Der Installateur montiert morgen das Waschbecken.'
        const invent = async () => {
            ai.run = vi.fn(async () => `${LETTER} Bitte schicken Sie uns außerdem ein Foto.`)
            const page = await open({ text: LETTER })
            await page.press('Tidy up')
            return page
        }
        const saved = (page) => page.create.mock.calls[0][1]

        it('is marked, and one click leaves it out', async () => {
            const page = await invent()
            expect([...page.root.querySelectorAll('mark')].map(mark => mark.textContent)).toEqual(['Bitte schicken Sie uns außerdem ein Foto.'])
            expect(page.text()).toContain('The marked sentence could not be found in the dictation.')
            expect(page.text()).toContain('Marked in the text, please check: 1')
            await page.press('Remove')
            // It stays in its place until it is saved, so nothing moves, and whoever has no mouse is at the way back
            expect(page.root.querySelector('del').textContent).toContain('Foto')
            expect(page.text()).toContain('Will not be saved.')
            // Nothing left to check, and the line keeps its place
            expect(page.root.querySelector('.tidy__open').classList).toContain('tidy__open--done')
            expect(document.activeElement.textContent).toBe('Undo')
            await page.press('Save as a new file')
            expect(saved(page)).toBe(`${LETTER}\n`)
        })

        it('comes back with "Undo", also after the dialog was closed', async () => {
            const page = await invent()
            await page.press('Remove')
            app.unmount()
            const again = await open({ id: page.id, text: LETTER })
            expect(again.root.querySelector('del')).toBeTruthy()
            await again.press('Undo')
            expect(again.root.querySelector('mark')).toBeTruthy()
            expect(document.activeElement.textContent).toBe('Remove')
            await again.press('Leave as it is')
            expect(again.root.querySelector('mark')).toBeNull()
            await again.press('Save as a new file')
            expect(saved(again)).toContain('Foto')
        })
    })

    it('a number can stay as it is, and that is not forgotten when the dialog was closed', async () => {
        ai.run = vi.fn(async () => 'Die Bühne kostet 900 Euro.')
        const page = await open()
        await page.press('Tidy up')
        await page.press('Leave as it is')
        expect(page.root.querySelector('mark')).toBeNull()
        await page.press('X')
        app.unmount()
        const again = await open({ id: page.id })
        expect(again.root.querySelector('.preview').textContent).toContain('900 Euro')
        expect(again.root.querySelector('mark')).toBeNull()
    })

    it('names three missing places at most, above the text', async () => {
        const names = ['Bibliothek', 'Turnhalle', 'Werkstatt', 'Kindergarten', 'Schwimmbad', 'Bahnhof', 'Rathaus']
        const page = await open({ text: names.map((name, i) => `${name} braucht dringend ${'neuen,anderen,zweiten,starken,sauberen,schönen,großen'.split(',')[i]} Fußboden${i} gegenüber Eingang${name}.`).join(' ') })
        await page.press('Tidy up')
        const lines = [...page.root.querySelectorAll('.tidy__missing li')]
        expect(lines).toHaveLength(4)
        expect(lines[1].textContent).toMatch(/^“Turnhalle .*\.”$/)
        expect(lines.at(-1).textContent).toContain('7 places in all')
        expect(page.root.querySelector('.tidy__missing').compareDocumentPosition(page.root.querySelector('.preview')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })

    it('says nothing where nothing has to be checked', async () => {
        const page = await open()
        await page.press('Tidy up')
        expect(page.root.querySelector('mark, .tidy__open, .tidy__missing, .check')).toBeNull()
    })

    it('never shows HTML of a model', async () => {
        ai.run = vi.fn(async () => '<img src=x onerror=alert(1)>Die Bühne &lt;b&gt; kostet 500 Euro')
        const page = await open()
        await page.press('Tidy up')
        expect(page.root.querySelector('.preview img, .preview b')).toBeNull()
        expect(page.root.querySelector('.preview').textContent).toContain('Die Bühne &lt;b&gt; kostet')
    })

    it.each([['an error', async () => { throw new Error('failed') }], ['nothing usable', async () => '```\n```']])('can be tried again after %s', async (name, answer) => {
        ai.run = vi.fn(answer)
        const page = await open()
        await page.press('Tidy up')
        expect(page.text()).toContain('Your dictation stays as it is.')
        ai.run = vi.fn(async () => 'Die Bühne bestellen.')
        await page.press('Try again')
        expect(page.root.querySelector('.preview').textContent).toContain('Die Bühne bestellen.')
    })

    it('says that there is no connection while it waits, and that goes when it is back', async () => {
        ai.run = vi.fn(() => new Promise(() => {}))
        const page = await open()
        await page.press('Tidy up')
        const line = page.root.querySelector('.no-connection')
        expect([line.getAttribute('role'), line.textContent.trim()]).toEqual(['status', ''])
        vi.useFakeTimers()
        const isBack = waitForAnswer(new AbortController().signal)
        await vi.advanceTimersByTimeAsync(10_000)
        vi.useRealTimers()
        expect(line.textContent).toContain('Wolke cannot be reached at the moment')
        isBack()
        await nextTick()
        expect(line.textContent.trim()).toBe('')
    })

    it.each(['Cancel', 'X'])('gives the task up with %s', async (name) => {
        let signal
        ai.run = vi.fn((prompt, options) => new Promise((resolve, reject) => { signal = options.signal; signal.addEventListener('abort', () => reject(signal.reason)) }))
        const page = await open()
        await page.press('Tidy up')
        await page.press(name)
        expect(signal.aborted).toBe(true)
        expect(page.events.close).toHaveBeenCalledOnce()
        expect(page.root.querySelector('[data-type=warning]')).toBeNull()
    })

    it('has the result again after closing, as long as the dictation is the same', async () => {
        const page = await open()
        await page.press('Tidy up')
        await page.press('X')
        app.unmount()
        ai.run.mockClear()
        expect((await open({ id: page.id })).root.querySelector('.preview')).not.toBeNull()
        app.unmount()
        expect((await open({ id: page.id, text: `${TEXT} Und mehr.` })).root.querySelector('.preview')).toBeNull()
        expect(ai.run).not.toHaveBeenCalled()
    })

    it('asks for a long one in parts, because answers are as long as the dictation', async () => {
        ai.run = vi.fn(async (prompt) => prompt.includes('Anfang') ? 'Erster Teil.' : 'Zweiter Teil.')
        const page = await open({ text: `Anfang ${'wort '.repeat(1500)}\n\n${'mehr '.repeat(1500)}` })
        await page.press('Tidy up')
        expect(ai.run).toHaveBeenCalledTimes(2)
        expect([...page.root.querySelectorAll('.preview p')].map(e => e.textContent)).toEqual(['Erster Teil.', 'Zweiter Teil.'])
    })

    it('stays open with the text if it could not be saved', async () => {
        const page = await open({ create: vi.fn(async () => { throw new Error('full') }) })
        await page.press('Tidy up')
        await page.press('Save as a new file')
        expect(page.root.querySelector('[role=alert]')).not.toBeNull()
        expect(page.root.querySelector('.preview')).not.toBeNull()
        expect(page.events.saved).not.toHaveBeenCalled()
    })

    it('does not add its word to the title twice, and keeps it for a long one', async () => {
        const again = await open({ title: 'Gedanken (tidied)' })
        await again.press('Tidy up')
        await again.press('Save as a new file')
        expect(again.create.mock.calls[0][0]).toBe('Gedanken (tidied)')
        const long = await open({ title: 'ä'.repeat(140) })
        await long.press('Tidy up')
        await long.press('Save as a new file')
        expect(long.create.mock.calls[0][0]).toMatch(/^ä{90} \(tidied\)$/)
    })
})
