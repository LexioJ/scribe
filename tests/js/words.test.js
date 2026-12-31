import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive } from 'vue'
import { showUndo } from '@nextcloud/dialogs'

vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showSuccess: vi.fn(), showInfo: vi.fn(), showUndo: vi.fn() }))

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
            props: ['modelValue', 'helperText', 'label'],
            emits: ['update:modelValue'],
            methods: { focus() { this.$el.querySelector('input').focus() } },
            render() { return h('label', { 'data-label': this.label }, [h('input', { value: this.modelValue, onInput: event => this.$emit('update:modelValue', event.target.value) }), this.helperText]) },
        },
    }
})

import WordList from '../../src/components/WordList.vue'
import CorrectionDialog from '../../src/components/CorrectionDialog.vue'
import { appendSection, countWord, replaceWord, selectedWord } from '../../src/utils/transcriptDocument.js'
import { createFakeTiptap } from './fakeTiptap.js'
import { createCorrection, wordAt, isTerm } from '../../src/utils/words.js'
import { cases, words } from '../words.json'

describe('createCorrection', () => {
    it.each(cases)('%s', (text, expected) => {
        expect(createCorrection(words)(text)).toBe(expected)
    })
    it('changes nothing without words', () => {
        expect(createCorrection()('Hallo')).toBe('Hallo')
    })
})

describe('WordList', () => {
    const list = [{ word: 'Jelinek', heard: ['Jelineks'] }, { word: 'Hollerbach', heard: [] }, { word: 'ConnectX', heard: [] }]
    const flush = async () => { for (let i = 0; i < 8; i++) await nextTick() }
    const apps = []
    afterEach(() => { while (apps.length) apps.pop().unmount(); document.body.replaceChildren(); vi.clearAllMocks() })
    /** The list changes as on the page: at once, and back if the server refuses */
    const open = ({ words = list, isSent = false, works = true } = {}) => {
        const page = document.createElement('div')
        document.body.append(page)
        const state = reactive({ words: structuredClone(words) })
        const save = vi.fn(async (next) => { if (works) state.words = next; return works })
        const app = createApp({ render: () => h(WordList, { words: state.words, save, isSent }) })
        app.mount(page)
        apps.push(app)
        return { page, save, saved: () => JSON.parse(JSON.stringify(state.words)) }
    }
    const fields = (page, form) => Object.fromEntries([...page.querySelectorAll(`${form} input`)].map(input => [input.closest('label').dataset.label, input]))
    const fill = async (page, form, values) => {
        for (const [label, value] of Object.entries(values)) { const input = fields(page, form)[label]; input.value = value; input.dispatchEvent(new Event('input')) }
        await flush()
        page.querySelector(form).dispatchEvent(new Event('submit'))
        await flush()
    }
    const add = (page, name) => fill(page, '.words__add', { 'Name or abbreviation': name })
    const click = async (page, label) => { [...page.querySelectorAll('[aria-label]')].find(element => element.getAttribute('aria-label') === label).click(); await flush() }
    const FIRST = 'How it stands in the text, wrongly'
    const MORE = 'Another wrong spelling'

    it('one field at first, and nothing about replacing', () => {
        const { page } = open({ words: [] })
        expect(page.querySelectorAll('input')).toHaveLength(1)
        expect(page.textContent).not.toMatch(/wrong|instead/)
    })
    it('adds a word and is ready for the next one, if it helps as it is', async () => {
        const { page, saved } = open({ isSent: true })
        await add(page, ' Zirmeto ')
        expect(saved()).toEqual([...list, { word: 'Zirmeto', heard: [] }])
        expect(fields(page, '.words__add')['Name or abbreviation'].value).toBe('')
        expect(page.querySelector('.words__edit')).toBeNull()
        expect(document.activeElement).toBe(page.querySelector('.words__add input'))
    })
    it('never asks for the wrong spelling by itself, and says what a word needs', async () => {
        const { page, saved } = open()
        await add(page, 'Zirmeto')
        expect(page.querySelector('.words__edit')).toBeNull()
        expect(document.activeElement).toBe(page.querySelector('.words__add input'))
        await click(page, 'Enter the wrong spelling (Zirmeto)')
        expect(document.activeElement).toBe(fields(page, '.words__edit')[FIRST])
        await fill(page, '.words__edit', { [FIRST]: ' Zirmetow, Metro ' }) // never cut at the comma: every “Metro” would be replaced
        expect(saved().at(-1)).toEqual({ word: 'Zirmeto', heard: ['Zirmetow, Metro'] })
        expect(document.activeElement.getAttribute('aria-label')).toBe('Change Zirmeto')
    })
    it('promises nothing for a word on its own, as createCorrection() does nothing with it', () => {
        const NEEDS = 'The name alone does not help yet.'
        const needs = (entry, isSent) => open({ words: [entry], isSent }).page.textContent.includes(NEEDS)
        const works = list.map(entry => createCorrection([entry])(`${entry.word} ${entry.heard} `.toLowerCase()).includes(entry.word))
        expect(works).toEqual([true, false, true])
        expect(list.map(entry => needs(entry, false))).toEqual(works.map(does => !does))
        expect(list.map(entry => needs(entry, true))).toEqual([false, false, false])
        expect(open().page.textContent.split(NEEDS)).toHaveLength(2) // once for the whole list
    })
    it('what is there already is shown and stays, whatever is in it', async () => {
        const words = [{ word: 'Müller & Co', heard: ['Müller, Co', 'Miller; Co'] }, { word: 'Jelinek', heard: ['Jelineks', 'Jelinck'] }]
        const { page, saved } = open({ words })
        expect(page.textContent).toContain('instead of Jelineks, Jelinck')
        // Whoever copies the list gets it like that, not “Jelinekinstead of”
        expect(page.querySelector('[data-word=Jelinek] .words__text').textContent.trim()).toMatch(/^Jelinek instead of Jelineks, Jelinck$/)
        await click(page, 'Change Müller & Co')
        await fill(page, '.words__edit', { [MORE]: 'Müllerco' })
        expect(saved()).toEqual([{ word: 'Müller & Co', heard: ['Müller, Co', 'Miller; Co', 'Müllerco'] }, words[1]])
    })
    it('a word that is there already keeps its spellings when somebody adds it again', async () => {
        const { page, save } = open()
        await add(page, 'Jelinek')
        expect(save).not.toHaveBeenCalled()
        expect(document.activeElement.getAttribute('aria-label')).toBe('Change Jelinek')
        document.activeElement.click()
        await flush()
        await fill(page, '.words__edit', { [MORE]: 'Jelinck' })
        expect(save.mock.lastCall[0]).toEqual([{ word: 'Jelinek', heard: ['Jelineks', 'Jelinck'] }, list[1], list[2]])
    })
    it('changes a word and a spelling in their place, and Escape changes nothing', async () => {
        const { page, saved } = open()
        await click(page, 'Change Jelinek')
        await fill(page, '.words__edit', { 'Right spelling': 'Aşkın', 'Wrong spelling': '' })
        expect(saved()).toEqual([{ word: 'Aşkın', heard: [] }, list[1], list[2]])
        await click(page, 'Change Aşkın')
        const field = fields(page, '.words__edit')['Right spelling']
        field.value = 'Falsch'
        field.dispatchEvent(new Event('input'))
        field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await flush()
        expect(page.querySelector('.words__edit')).toBeNull()
        expect(saved()[0].word).toBe('Aşkın')
    })
    it('two entries that get the same name become one, with the spellings of both', async () => {
        const { page, saved } = open({ words: [{ word: 'Jelineck', heard: ['a'] }, { word: 'Jelinek', heard: ['b'] }] })
        await click(page, 'Change Jelineck')
        await fill(page, '.words__edit', { 'Right spelling': 'Jelinek' })
        expect(saved()).toEqual([{ word: 'Jelinek', heard: ['b', 'a'] }])
    })
    it('a removed word comes back to its place', async () => {
        const { page, saved } = open()
        await click(page, 'Remove Jelinek')
        expect(saved()).toEqual(list.slice(1))
        expect(document.activeElement.getAttribute('aria-label')).toBe('Change Hollerbach')
        await showUndo.mock.lastCall[1]()
        await flush()
        expect(saved()).toEqual(list)
    })
    it('never sends more than the server keeps: it would leave out the rest without a word', async () => {
        const many = Array.from({ length: 200 }, (_, i) => ({ word: `Wort ${i}`, heard: [] }))
        const full = open({ words: many })
        await add(full.page, 'Eins zu viel')
        expect(full.save).not.toHaveBeenCalled()
        expect(fields(full.page, '.words__add')['Name or abbreviation'].value).toBe('Eins zu viel')
        const nine = open({ words: [{ word: 'Jelinek', heard: [...'abcdefghi'] }, { word: 'Jelinec', heard: ['j', 'k'] }] })
        await click(nine.page, 'Change Jelinek')
        await fill(nine.page, '.words__edit', { 'Right spelling': 'Jelinec' })
        expect(nine.save).not.toHaveBeenCalled()
        await fill(nine.page, '.words__edit', { 'Right spelling': 'Jelinek', [MORE]: 'j' })
        expect(nine.saved()[0].heard).toHaveLength(10)
        await click(nine.page, 'Change Jelinek')
        expect(fields(nine.page, '.words__edit')[MORE]).toBeUndefined()
    })
    describe('typing on while a word is being saved', () => {
        /** The server answers when the test wants it to */
        const slow = () => {
            const page = document.createElement('div')
            document.body.append(page)
            const state = reactive({ words: [] })
            const answers = []
            const save = vi.fn((next) => {
                const before = state.words
                state.words = next
                return new Promise(resolve => answers.push((works) => { if (!works) state.words = before; resolve(works) }))
            })
            const app = createApp({ render: () => h(WordList, { words: state.words, save, isSent: true }) })
            app.mount(page)
            apps.push(app)
            const input = page.querySelector('.words__add input')
            const type = async (text) => { input.value = text; input.dispatchEvent(new Event('input')); await flush() }
            const enter = async () => { page.querySelector('.words__add').dispatchEvent(new Event('submit')); await flush() }
            const answer = async (works) => { answers.shift()(works); await flush() }
            return { page, input, type, enter, answer, save, names: () => state.words.map(({ word }) => word) }
        }
        it('the field is empty at once, and nothing typed meanwhile gets lost', async () => {
            const { input, type, enter, answer, names } = slow()
            await type('Szczepanski')
            await enter()
            expect(input.value).toBe('')
            await type('Nguy')
            await answer(true)
            expect(input.value).toBe('Nguy')
            expect(names()).toEqual(['Szczepanski'])
        })
        it('a second word waits for the first one', async () => {
            const { type, enter, answer, names, save } = slow()
            await type('Eins')
            await enter()
            await type('Zwei')
            await enter()
            expect(save).toHaveBeenCalledTimes(1)
            await answer(true)
            await answer(true)
            expect(names()).toEqual(['Eins', 'Zwei'])
        })
        it('a word that could not be saved comes back beside what was typed meanwhile, and one click tries again', async () => {
            const { page, input, type, enter, answer, names } = slow()
            await type('Eins')
            await enter()
            await type('Zwei')
            await enter()
            await type('Dr')
            await answer(false)
            await answer(true)
            expect([input.value, names()]).toEqual(['Dr', ['Zwei']])
            expect(page.querySelector('.words__failed').textContent).toContain('“Eins” is not saved yet.')
            page.querySelector('.words__failed button').click()
            await flush()
            await answer(true)
            expect([input.value, names()]).toEqual(['Dr', ['Zwei', 'Eins']])
            expect(page.querySelector('.words__failed')).toBeNull()
        })
        it('whoever leaves the page is asked as long as something would get lost, and is led there', async () => {
            const { page, input, type, enter, answer } = slow()
            const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
            const settle = () => new Promise(resolve => setTimeout(resolve))
            expect(asks()).toBe(false)
            await type('Eins')
            expect(asks()).toBe(true) // typed, but “Add” is missing
            await enter()
            expect(asks()).toBe(true) // on its way
            await answer(false)
            expect(asks()).toBe(true)
            await settle()
            expect(document.activeElement).toBe(page.querySelector('.words__failed button'))
            document.activeElement.click()
            await flush()
            await answer(true)
            expect(asks()).toBe(false)
            await type('Zw')
            input.blur()
            asks()
            await settle()
            expect(document.activeElement).toBe(input)
            await type('')
            page.querySelector('.words__wrong, .words__change').click()
            await flush()
            expect(asks()).toBe(false) // an open form without a change
            const field = page.querySelector('.words__edit input')
            field.value = 'Einz'
            field.dispatchEvent(new Event('input'))
            await flush()
            expect(asks()).toBe(true)
            apps.pop().unmount()
            expect(asks()).toBe(false)
        })
    })
    it('keeps what was typed if saving a spelling failed', async () => {
        const { page } = open({ works: false })
        await click(page, 'Enter the wrong spelling (Hollerbach)')
        await fill(page, '.words__edit', { [FIRST]: 'Holerbach' })
        expect(fields(page, '.words__edit')[FIRST].value).toBe('Holerbach')
    })
    it('with half a word in the field for a new one, the focus still goes where people go on', async () => {
        const { page } = open()
        const input = page.querySelector('.words__add input')
        input.value = 'Ngu'
        input.dispatchEvent(new Event('input'))
        const at = async (label) => { const button = [...page.querySelectorAll('[aria-label]')].find(element => element.getAttribute('aria-label') === label); button.focus(); button.click(); await flush(); return document.activeElement }
        expect(await at('Enter the wrong spelling (Hollerbach)')).toBe(fields(page, '.words__edit')[FIRST])
        expect(await at('Change Jelinek')).toBe(fields(page, '.words__edit')['Right spelling'])
        expect((await at('Remove Jelinek')).getAttribute('aria-label')).toBe('Change Hollerbach')
        expect(input.value).toBe('Ngu')
    })
    it('Escape leads back to the button that has opened the form', async () => {
        const { page } = open()
        await click(page, 'Enter the wrong spelling (Hollerbach)')
        fields(page, '.words__edit')[FIRST].dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
        await flush()
        expect(document.activeElement.getAttribute('aria-label')).toBe('Enter the wrong spelling (Hollerbach)')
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
