import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'

vi.mock('@nextcloud/l10n', () => ({
    translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all),
}))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return {
        NcDialog: { render() { return h('div', Object.values(this.$slots).map(slot => slot())) } },
        NcCheckboxRadioSwitch: { props: ['modelValue'], emits: ['update:modelValue'], render() { return h('label', { 'data-on': String(this.modelValue), onClick: () => this.$emit('update:modelValue', !this.modelValue) }, this.$slots.default?.()) } },
        NcButton: { render() { return h('button', this.$slots.default?.()) } },
        NcTextField: {
            props: ['modelValue', 'helperText'],
            emits: ['update:modelValue'],
            methods: { focus() {} },
            render() { return h('label', [h('input', { value: this.modelValue, onInput: event => this.$emit('update:modelValue', event.target.value) }), this.helperText]) },
        },
    }
})

import WordList from '../../src/components/WordList.vue'
import CorrectionDialog from '../../src/components/CorrectionDialog.vue'
import { appendSection, countWord, replaceWord, selectedWord } from '../../src/utils/transcriptDocument.js'
import { createFakeTiptap } from './fakeTiptap.js'
import { createCorrection, splitHeard, wordAt, isTerm } from '../../src/utils/words.js'
import { cases, words } from '../words.json'

describe('createCorrection', () => {
    it.each(cases)('%s', (text, expected) => {
        expect(createCorrection(words)(text)).toBe(expected)
    })
    it('changes nothing without words', () => {
        expect(createCorrection()('Hallo')).toBe('Hallo')
    })
})

it('splits spellings', () => {
    expect(splitHeard(' Czepanski, Schipanski,, Czepanski')).toEqual(['Czepanski', 'Schipanski'])
})

describe('WordList', () => {
    const list = [{ word: 'Jelinek', heard: ['Jelineks'] }, { word: 'BHAG', heard: [] }]
    const flush = async () => { for (let i = 0; i < 5; i++) await nextTick() }
    const open = (save = vi.fn(async () => true)) => {
        const page = document.createElement('div')
        createApp(WordList, { words: list, save }).mount(page)
        return { page, save }
    }
    const fill = async (page, ...values) => {
        page.querySelectorAll('input').forEach((input, i) => {
            input.value = values[i]
            input.dispatchEvent(new Event('input'))
        })
        page.querySelector('form').dispatchEvent(new Event('submit'))
        await flush()
    }
    const click = async (page, label) => {
        page.querySelector(`[aria-label="${label}"]`).click()
        await flush()
    }

    it('adds a word and empties the fields', async () => {
        const { page, save } = open()
        await fill(page, ' Zirmeto ', 'Zirmetow, zur Metro')
        expect(save).toHaveBeenCalledWith([...list, { word: 'Zirmeto', heard: ['Zirmetow', 'zur Metro'] }])
        expect(page.querySelector('input').value).toBe('')
    })
    it('keeps known spellings when a word is added again', async () => {
        const { page, save } = open()
        await fill(page, 'Jelinek', 'Jelinck')
        expect(save).toHaveBeenCalledWith([list[1], { word: 'Jelinek', heard: ['Jelineks', 'Jelinck'] }])
    })
    it('changes and removes words', async () => {
        const { page, save } = open()
        await click(page, 'Change Jelinek')
        await fill(page, 'Aşkın', '')
        expect(save).toHaveBeenCalledWith([list[1], { word: 'Aşkın', heard: [] }])
        await click(page, 'Remove BHAG')
        expect(save).toHaveBeenLastCalledWith([list[0]])
    })
    it('keeps the input if saving failed', async () => {
        const { page } = open(vi.fn(async () => false))
        await fill(page, 'Zirmeto', '')
        expect(page.querySelector('input').value).toBe('Zirmeto')
    })
})

describe('correcting a word in a transcript', () => {
    const create = () => {
        const editor = createFakeTiptap()
        editor.commands.setContent('<h1>Czepanski</h1><p>Scribe - 25.12.2026</p><hr>')
        const say = (heading, text, startTime) => appendSection(editor, { text, startTime, endTime: startTime + 5 }, heading)
        say('Czepanski', 'Frau Czepanski und czepanski.', 0)
        say('Ben', 'Czepanskis Büro, nicht Szczepanski. Czepanski!', 10)
        return editor
    }
    const at = (editor, search) => {
        let found
        editor.state.doc.forEach((block, pos) => { const i = block.textContent.indexOf(search); if (i >= 0) found = pos + 1 + i })
        return found
    }

    it('replaces it everywhere, but not in title and names, in one step', () => {
        const editor = create()
        const steps = editor.transactions.length
        expect(countWord(editor, 'Czepanski', 'Szczepanski')).toBe(3)
        replaceWord(editor, 'Czepanski', 'Szczepanski')
        expect(editor.transactions.length).toBe(steps + 1)
        expect(editor.getText()).toBe('Czepanski\n\nScribe - 25.12.2026\n\n\n\nCzepanski (00:00:00 - 00:00:05)\n\nFrau Szczepanski und Szczepanski.\n\nBen (00:00:10 - 00:00:15)\n\nCzepanskis Büro, nicht Szczepanski. Szczepanski!\n\n')
    })
    it('counts only what would change', () => {
        expect(countWord(create(), 'czepanski', 'Czepanski')).toBe(1)
        expect(countWord(create(), '', 'x')).toBe(0)
    })
    it('takes the selection or the word at the cursor', () => {
        const editor = create()
        const start = at(editor, 'Büro')
        editor.select(start + 2)
        expect(selectedWord(editor)).toBe('Büro')
        editor.select(start, start + 11)
        expect(selectedWord(editor)).toBe('Büro, nicht')
        editor.select(start, start + 5)
        expect(selectedWord(editor)).toBe('Büro')
        editor.select(1)
        expect(selectedWord(editor)).toBe('')
    })
    it('finds words with hyphens', () => {
        expect(wordAt('Die E-Mail-Adresse fehlt', 7)).toBe('E-Mail-Adresse')
        expect(wordAt('a , b', 2)).toBe('')
    })
    it('shows how often the word occurs and passes on the correction', async () => {
        const correct = vi.fn()
        const page = document.createElement('div')
        createApp(CorrectionDialog, { selected: 'Czepanski', countWord: (wrong, right) => wrong === right ? 0 : 3, onCorrect: correct }).mount(page)
        await nextTick()
        expect(page.textContent).toContain('Found in the text: 3')
        page.querySelector('form').dispatchEvent(new Event('submit'))
        expect(correct).not.toHaveBeenCalled()
        const input = page.querySelectorAll('input')[1]
        input.value = ' Szczepanski '
        input.dispatchEvent(new Event('input'))
        await nextTick()
        page.querySelector('form').dispatchEvent(new Event('submit'))
        expect(correct).toHaveBeenCalledWith({ wrong: 'Czepanski', right: 'Szczepanski', count: 3, remembers: true, goesOn: false })
    })

    describe('several words in one go', () => {
        let correct, page, app
        const flat = element => element.textContent.replace(/\s+/g, ' ').trim()
        const button = label => [...page.querySelectorAll('button')].find(b => flat(b) === label)
        const fill = async (index, value) => { const input = page.querySelectorAll('input')[index]; input.value = value; input.dispatchEvent(new Event('input')); await nextTick() }
        const open = async () => {
            page = document.createElement('div')
            app = createApp(CorrectionDialog, { selected: '', countWord: (wrong, right) => wrong && wrong !== right ? 2 : 0, onCorrect: correct })
            app.mount(page)
            await nextTick()
        }
        beforeEach(() => {
            correct = vi.fn()
            const stored = new Map()
            vi.stubGlobal('localStorage', { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) })
            return open()
        })
        afterEach(() => vi.unstubAllGlobals())

        it('the dialog stays, says what has happened, and waits for the next word', async () => {
            await fill(0, 'Kaja')
            await fill(1, 'Kaya')
            button('Replace and go on').click()
            await nextTick()
            expect(correct).toHaveBeenCalledExactlyOnceWith({ wrong: 'Kaja', right: 'Kaya', count: 2, remembers: true, goesOn: true })
            expect(flat(page.querySelector('[role=status]'))).toBe('“Kaja” replaced with “Kaya”. Places: 2. Scribe remembers it for new recordings.')
            expect([...page.querySelectorAll('input')].map(({ value }) => value)).toEqual(['', ''])
        })

        it('a whole sentence can be put right as well: it was cut off without a word, and then not found. But nobody remembers a sentence.', async () => {
            const wrong = 'Aber den Outsuch sind 5000 Euro pay-as-a-viewed worden, und das reicht'
            expect(Number(page.querySelector('[maxlength]').getAttribute('maxlength'))).toBeGreaterThanOrEqual(300)
            await fill(0, wrong)
            await fill(1, 'Für den Umzug sind 5000 Euro reserviert, und das reicht')
            expect(page.querySelector('[data-on]')).toBeNull()
            button('Replace and go on').click()
            await nextTick()
            expect(correct.mock.lastCall[0]).toMatchObject({ wrong, remembers: false })
            expect(flat(page.querySelector('[role=status]'))).toBe('“Aber den Outsuch sind 5000 Euro …” replaced with “Für den Umzug sind 5000 Euro …”. Places: 2')
            // The next word is remembered again
            await fill(0, 'Kaja')
            await fill(1, 'Kaya')
            expect(page.querySelector('[data-on]').dataset.on).toBe('true')
        })

        it('nothing is chosen before anybody knows what it is about: somebody who only hears the page believed that it counts for every word', async () => {
            const isOn = () => page.querySelector('[data-on]').dataset.on === 'true'
            expect(isOn()).toBe(false)
            await fill(0, 'Kaja')
            expect(isOn()).toBe(false)
            await fill(1, 'Kaya')
            expect(isOn()).toBe(true)
            // It says so, and why: a box that changes by itself was a riddle in three rounds of tests
            const status = () => flat(page.querySelector('[role=status]'))
            expect(status()).toBe('This looks like a name or a term, so Scribe remembers it for new recordings.')
            page.querySelector('[data-on]').click()
            await nextTick()
            expect([isOn(), status()]).toEqual([false, ''])
            // Whoever has decided knows
            page.querySelector('[data-on]').click()
            await nextTick()
            expect([isOn(), status()]).toEqual([true, ''])
        })

        it('only names and terms are remembered without being asked: otherwise every “sehen” would become “ziehen” from now on', async () => {
            const isOn = () => page.querySelector('[data-on]').dataset.on === 'true'
            const pair = async (wrong, right) => { await fill(0, wrong); await fill(1, right); return isOn() }
            expect(await pair('Lehrseinfirma', 'Leasingfirma')).toBe(true)
            expect(await pair('Kaja', 'Kaya')).toBe(true)
            expect(await pair('RM-verstellbare', 'höhenverstellbare')).toBe(true) // no word at all
            expect(await pair('sehen', 'ziehen')).toBe(false)
            expect(await pair('Ich bin der Telefonat', 'Ich bin am Telefon')).toBe(false)
            // Another form of the same word is right in other places
            expect(await pair('Kollegen', 'Kolleginnen')).toBe(false)
            // Whoever wants it can have it, and sees what that means
            page.querySelector('[data-on]').click()
            await nextTick()
            expect(isOn()).toBe(true)
            expect(page.querySelector('[data-on]').getAttribute('description')).toContain('In new recordings, “Kollegen” then always becomes “Kolleginnen”.')
            button('Replace and go on').click()
            await nextTick()
            expect(correct.mock.lastCall[0]).toMatchObject({ wrong: 'Kollegen', remembers: true })
            expect(await pair('sehen', 'ziehen')).toBe(false)
        })

        it('nobody has to say every time that a word is not meant for the future', async () => {
            const enter = async () => { await fill(0, 'Kaja'); await fill(1, 'Kaya') }
            await enter()
            expect(page.querySelector('[data-on]').dataset.on).toBe('true')
            page.querySelector('[data-on]').click()
            await nextTick()
            app.unmount()
            await open()
            await enter()
            expect(page.querySelector('[data-on]').dataset.on).toBe('false')
        })
    })
})

describe('what is remembered without being asked', () => {
    it.each([
        ['15:15', '14:15'], ['15.15', '14.15'], ['15 Uhr', '14 Uhr'], ['15', '14'], ['1.800', '1.600'], ['1.800 Euro', '1.600 Euro'], ['$240', '$420'], ['165 €', '178 €'],
        ['21. März', '12. März'], ['März', 'April'], ['Dienstag', 'Mittwoch'], ['21.03.2027', '12.03.2027'], ['March 21', 'March 12'], ['21st', '12th'], ['2 PM', '3 PM'], ['2:45 p.m.', '12:45'],
        ['30 %', '13 %'], ['Vierzehn', 'Vierzig'], ['Fünfzehnten März', '15. März'], ['Viertel', 'Halb'], ['Raum 204', 'Raum 402'], ['Gate 3', 'Gate 13'], ['B12', 'B21'],
    ])('no number: %s → %s', (wrong, right) => { expect(isTerm(wrong, right)).toBe(false) })

    it.each([['B 12', 'B12'], ['Be 12', 'B12'], ['Fenster 11', 'Windows 11'], ['Nahne', 'Jana'], ['Maier', 'Mayr'], ['Kaja', 'Kaya']])(
        'but a name or a term, also with a digit: %s → %s', (wrong, right) => { expect(isTerm(wrong, right)).toBe(true) })
})
