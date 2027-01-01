import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, nextTick } from 'vue'

const env = vi.hoisted(() => ({ axios: {}, runTextTask: null }))
vi.mock('@nextcloud/axios', () => ({ default: env.axios }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateUrl: (path) => path, generateOcsUrl: (path) => path, generateRemoteUrl: (service) => `https://cloud/remote.php/${service}` }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'anna huber', displayName: 'Anna Huber' }) }))
vi.mock('@nextcloud/l10n', () => ({
    translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all),
}))
vi.mock('@nextcloud/dialogs', () => ({ showSuccess: vi.fn(), showError: vi.fn(), showUndo: vi.fn() }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: (...args) => env.runTextTask(...args) }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const box = (tag) => ({ props: ['name', 'description', 'disabled'], render() { return h(tag, { disabled: this.disabled || undefined }, [this.name, this.description, Object.values(this.$slots).map(slot => slot())]) } })
    const input = {
        props: ['label', 'modelValue', 'helperText', 'rows'],
        emits: ['update:modelValue'],
        render() {
            return h('label', [this.label, h('textarea', {
                'data-field': this.label,
                rows: this.rows,
                value: this.modelValue,
                onInput: (event) => this.$emit('update:modelValue', event.target.value),
            }), this.helperText])
        },
    }
    return {
        NcButton: box('button'), NcCheckboxRadioSwitch: box('label'), NcDialog: box('div'), NcEmptyContent: box('div'),
        NcLoadingIcon: box('i'), NcNoteCard: box('aside'), NcProgressBar: box('i'), NcTextArea: input, NcTextField: input,
    }
})

import { showSuccess } from '@nextcloud/dialogs'
import { waitForAnswer } from '../../src/composables/useReachable.js'
import MinutesDialog from '../../src/components/MinutesDialog.vue'
import { forgetDraft } from '../../src/utils/keptDrafts.js'

const placeholders = ['Titel', 'Teilnehmende', 'Beschlüsse', 'Aufgaben', 'Transkript'].map(name => ({ name, instruction: '' }))
const text = 'Budget\n\nScribe - 24.12.2026, 08:30\n\nAnna (00:00:01 - 00:02:00)\n\nWir kündigen die Lizenzen.'
let app
let root

const flush = () => new Promise(resolve => setTimeout(resolve, 0)).then(nextTick)
async function open(props = {}) {
    root = document.createElement('div')
    app = createApp(MinutesDialog, { file: { fileId: 7 }, title: 'Budget', text, ...props })
    app.mount(root)
    await flush()
}
async function press(label) {
    [...root.querySelectorAll('button')].find(button => button.textContent.includes(label)).click()
    await flush()
}
/** Also if something is still marked */
async function createDocument() {
    await press('Create Word document')
    if (root.textContent.includes('Create anyway')) await press('Create anyway')
}
const field = (name) => root.querySelector(`[data-field="${name}"]`)
/** What the AI has written stands in single lines, see DraftLines */
const linesOf = (name) => [...[...root.querySelectorAll('.draft')].find(draft => draft.querySelector('.draft__label').textContent === name)?.querySelectorAll('li') ?? []]
const draftOf = (name) => linesOf(name).map(line => line.querySelector('textarea')?.value).filter(Boolean)
async function rewrite(name, i, text) {
    const line = linesOf(name)[i].querySelector('textarea')
    line.value = text
    line.dispatchEvent(new Event('input'))
    await flush()
}

beforeEach(() => {
    env.axios.get = vi.fn(async () => ({ data: { templates: [{ id: 'a.docx', name: 'A', placeholders }], hasAi: true } }))
    env.axios.post = vi.fn(async () => ({ data: { fileId: 9, path: 'Scribe/Minutes Budget.docx' } }))
    env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\n- Lizenzen kündigen\n### 2 Aufgaben\n-')
})
afterEach(() => {
    app.unmount()
    for (const fileId of [7, 8]) forgetDraft(fileId)
})

describe('minutes dialog', () => {
    it('suggests the time of day from the transcript', async () => {
        const list = ['Uhrzeit', 'Beginn', 'Ende'].map(name => ({ name, instruction: '' }))
        env.axios.get = vi.fn(async () => ({ data: { templates: [{ id: 'a.docx', name: 'A', placeholders: list }], hasAi: false } }))
        await open({ text: text.replace('08:30', '08:30:12 – 09:15:40') })
        await press('Continue')
        expect(['Uhrzeit', 'Beginn', 'Ende'].map(name => field(name).value)).toEqual(['08:30 – 09:15', '08:30', '09:15'])
    })
    it('puts the agenda of a call into its section, and its numbers prove nothing', async () => {
        const list = ['Tagesordnung', 'Zusammenfassung'].map(name => ({ name, instruction: '' }))
        env.axios.get = vi.fn(async () => ({ data: { templates: [{ id: 'a.docx', name: 'A', placeholders: list }], hasAi: true } }))
        env.runTextTask = vi.fn(async () => '### 1 Zusammenfassung\nDie Lizenzen werden für 2 Euro gekündigt.')
        const [title, date, ...rest] = text.split('\n\n')
        await open({ text: [title, date, 'Agenda', '1. Budget (00:00:05)', '2. Hiring – not reached', ...rest].join('\n\n') })
        await press('Draft with AI')
        expect(field('Tagesordnung').value).toBe('1. Budget\n2. Hiring – not reached')
        expect(field('Tagesordnung').localName).toBe('textarea')
        expect(env.runTextTask.mock.calls[0][0]).not.toContain('Hiring')
        expect(root.textContent).toContain('“2 Euro” could not be found in the conversation.')
    })
    it('marks words of another script: some local models mix them in, and nobody shall send that by accident', async () => {
        env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\n- Lizenzen in der 繁忙zeit kündigen\n### 2 Aufgaben\n-')
        await open()
        await press('Draft with AI')
        const hint = () => linesOf('Beschlüsse')[0].textContent
        expect(hint()).toContain('“繁忙zeit” is written in the letters of another script.')
        await rewrite('Beschlüsse', 0, 'Lizenzen im Sommer kündigen')
        expect(hint()).not.toContain('letters of another script')
        // Whoever has said it like that means it
        app.unmount()
        await open({ text: `${text} Das Lokal heißt 繁忙.` })
        await press('Draft with AI')
        expect(hint()).not.toContain('letters of another script')
    })
    it('marks amounts and days nobody has said: small models get them wrong', async () => {
        env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\n- Für den Umzug sind fünfzigtausend Euro reserviert\n### 2 Aufgaben\n- 35 Sessel bestellen')
        await open({ text: `${text} Für den Umzug sind fünftausend Euro reserviert, wir brauchen fünfunddreißig Sessel.` })
        await press('Draft with AI')
        const hint = name => linesOf(name)[0].textContent
        expect(hint('Beschlüsse')).toContain('“50.000 Euro” could not be found in the conversation.')
        expect(hint('Aufgaben')).not.toContain('could not be found in the conversation')
        // Still there if only something else was corrected
        await rewrite('Beschlüsse', 0, 'Für den Umzug nach Graz sind 50.000 Euro reserviert')
        expect(hint('Beschlüsse')).toContain('“50.000 Euro” could not be found in the conversation.')
        await rewrite('Beschlüsse', 0, 'Für den Umzug sind 5.000 Euro reserviert')
        expect(hint('Beschlüsse')).not.toContain('could not be found in the conversation')
        // Whoever types a number knows why
        await rewrite('Beschlüsse', 0, 'Für den Umzug sind 7.000 Euro reserviert, bis 22. Dezember')
        expect(hint('Beschlüsse')).not.toContain('could not be found in the conversation')
    })
    describe('what was said', () => {
        const said = `${text}\n\nJonas (00:02:03 - 00:02:09)\n\nIch frage bis Freitag beim Hersteller nach.`
        const all = (...names) => names.map(name => ({ name, instruction: '' }))
        const useTemplate = (...list) => { env.axios.get = vi.fn(async () => ({ data: { templates: [{ id: 'a.docx', name: 'A', placeholders: list }, { id: 'b.docx', name: 'B', placeholders: list }], hasAi: true } })) }

        it('is looked for as what the section is about: a request is no answer to an open question', async () => {
            const talk = 'Budget\n\nAnna (00:00:01 - 00:00:09)\n\nBen, kannst du die Presse informieren?\n\nBen (00:00:10 - 00:00:19)\n\nJa, das mache ich.\n\nAnna (00:00:20 - 00:00:29)\n\nDas Wetter wird schön.'
            useTemplate(...all('Aufgaben', 'Offene Punkte'))
            env.runTextTask = vi.fn(async () => '### 1 Aufgaben\nBen: Presse informieren\n### 2 Offene Punkte\nWer informiert die Presse?')
            await open({ text: talk })
            await press('Draft with AI')
            expect(linesOf('Aufgaben')[0].textContent).toContain('Ja, das mache ich.')
            expect(linesOf('Offene Punkte')[0].textContent).toContain('kannst du die Presse informieren?')
            expect(linesOf('Offene Punkte')[0].textContent).not.toContain('Ja, das mache ich.')
        })

        it('stands below every line of the AI, so that nobody has to look for it', async () => {
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\n- Die Lizenzen werden gekündigt.\n- Der Drucker wird repariert.\n### 2 Aufgaben\n- Jonas: Beim Hersteller nachfragen (bis Freitag)')
            await open({ text: said })
            await press('Draft with AI')
            expect(root.textContent).toContain('So please compare the lines with the quotes below them, also those without a mark. The quotes do not go into the document.')
            expect(linesOf('Beschlüsse')[0].textContent).toMatch(/Anna\s*, 00:01:\s*“Wir kündigen die Lizenzen.”/)
            expect(linesOf('Beschlüsse')[1].textContent).toContain('No passage about this could be found.')
            expect(linesOf('Aufgaben')[0].textContent).toMatch(/Jonas\s*, 02:03:\s*“Ich frage bis Freitag beim Hersteller nach.”/)
            await createDocument()
            // … and only there
            expect(env.axios.post.mock.calls[0][1].values).toMatchObject({ Beschlüsse: 'Die Lizenzen werden gekündigt.\nDer Drucker wird repariert.', Aufgaben: 'Jonas: Beim Hersteller nachfragen (bis Freitag)' })
        })

        it('is marked if its day was named for something else, without a button that puts one in', async () => {
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\n- Der Umzug der Bücherei ist am 19. März.\n### 2 Aufgaben\n-')
            await open({ text: `${said}\n\nAnna (00:03:00 - 00:03:09)\n\nDen Umzug der Bücherei machen wir am 12. März.\n\nJonas (00:04:20 - 00:04:29)\n\nDas Sommerfest ist am 19. März, das wird knapp.` })
            await press('Draft with AI')
            const [line] = linesOf('Beschlüsse')
            expect(line.textContent).toMatch(/Please check:\s*It says “19. März” here, but they said “12. März”\./)
            expect(line.textContent).not.toContain('Put in')
        })

        it('is marked if it does not fit: people go by what is marked', async () => {
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\n- Ab Februar gibt es drei Tage Homeoffice.\n### 2 Aufgaben\n- Anna: Beim Hersteller nachfragen (bis Freitag)')
            await open({ text: `${said}\n\nAnna (00:03:00 - 00:03:09)\n\nWir probieren ab März drei Tage Homeoffice aus, das ist beschlossen.` })
            await press('Draft with AI')
            expect(linesOf('Beschlüsse')[0].textContent).toMatch(/Please check:\s*It says “Februar” here, but they said “März”\./)
            expect(linesOf('Aufgaben')[0].textContent).toMatch(/Please check:\s*It says “Anna” here, but it was Jonas who promised this\./)
            await rewrite('Beschlüsse', 0, 'Ab März gibt es drei Tage Homeoffice.')
            expect(linesOf('Beschlüsse')[0].textContent).not.toContain('Please check')
            expect(linesOf('Beschlüsse')[0].textContent).toContain('Wir probieren ab März drei Tage Homeoffice aus')
        })

        it('leads to what was said before and after, without closing the dialog', async () => {
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\n-\n### 2 Aufgaben\n- Jonas: Beim Hersteller nachfragen (bis Freitag)')
            await open({ text: said })
            await press('Draft with AI')
            expect(linesOf('Aufgaben')[0].textContent).not.toContain('Wir kündigen die Lizenzen.')
            await press('More of the conversation')
            expect(linesOf('Aufgaben')[0].textContent).toContain('Wir kündigen die Lizenzen.')
        })

        it('… but not in a summary: each of its sentences puts together several places', async () => {
            useTemplate(...all('Zusammenfassung', 'Beschlüsse'), { name: 'Verlauf', instruction: 'Was geschah der Reihe nach?' })
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\nLizenzen kündigen\n### 2 Verlauf\nZuerst ging es um das Budget. Dann sprach Anna. Am Ende war alles klar.\n### 3 Zusammenfassung\nDie Lizenzen werden gekündigt.')
            await open()
            await press('Draft with AI')
            expect(field('Zusammenfassung').value).toBe('Die Lizenzen werden gekündigt.')
            expect(field('Zusammenfassung').parentElement.textContent).toContain('This puts several places together, so there is no passage below it.')
            expect(field('Verlauf').value).toContain('Zuerst ging es um das Budget.')
            expect(draftOf('Beschlüsse')).toEqual(['Lizenzen kündigen'])
        })

        it('… except for its numbers: all three test persons looked for them in the transcript', async () => {
            useTemplate(...all('Zusammenfassung', 'Beschlüsse'))
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\nLizenzen kündigen\n### 2 Zusammenfassung\nDas Budget liegt 8 Prozent über Plan. Der Umzug ist am 2. Februar.')
            await open({ text: `${said} Wir liegen beim Budget ungefähr acht Prozent über Plan.\n\nAnna (00:03:00 - 00:03:09)\n\nDer Umzug ist am zweiten Februar.` })
            await press('Draft with AI')
            const below = () => field('Zusammenfassung').closest('.minutes__field')
            expect(below().textContent).toContain('There is no quote for the whole text. This was said about its numbers:')
            expect([...below().querySelectorAll('.said__passage')].map(line => line.textContent.replace(/\s+/g, ' ').trim())).toEqual([
                'Jonas, 02:03: “Wir liegen beim Budget ungefähr acht Prozent über Plan.”', 'Anna, 03:00: “Der Umzug ist am zweiten Februar.”',
            ])
            ;[...below().querySelectorAll('button')].find(button => button.textContent.includes('More of the conversation')).click()
            await flush()
            expect(below().querySelector('[role=region]').textContent).toContain('Ich frage bis Freitag beim Hersteller nach.')
            // They stay while somebody corrects the text: that is what they go by
            field('Zusammenfassung').value = 'Das Budget liegt 6 Prozent über Plan.'
            field('Zusammenfassung').dispatchEvent(new Event('input'))
            await flush()
            expect(below().querySelectorAll('.said__passage')).toHaveLength(2)
        })

        it('is not needed for what people have written down or fill in themselves', async () => {
            await open({ text: said.replace('Anna (', 'Overview\n\nDecisions\n\nLizenzen kündigen (00:01:00)\n\nAnna (') })
            await press('Continue without AI')
            expect(field('Beschlüsse').value).toBe('Lizenzen kündigen')
            expect(field('Aufgaben').value).toBe('')
            expect(root.textContent).not.toContain('compare the lines')
        })

        it('is still there with another template, and nobody is asked again to check what they have changed', async () => {
            useTemplate(...all('Beschlüsse'))
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\nDie Lizenzen werden gekündigt.\nDer Drucker wird repariert.\nEin Fest im Sommer')
            await open()
            await press('Draft with AI')
            await rewrite('Beschlüsse', 1, 'Der Plotter wird repariert.')
            await press('Use another template')
            app._instance.setupState.templateId = 'b.docx'
            await press('Draft with AI')
            expect(draftOf('Beschlüsse')).toEqual(['Die Lizenzen werden gekündigt.', 'Der Plotter wird repariert.', 'Ein Fest im Sommer'])
            expect(linesOf('Beschlüsse')[0].textContent).toContain('Wir kündigen die Lizenzen.')
            expect(linesOf('Beschlüsse')[1].textContent).not.toContain('No passage about this could be found')
            expect(linesOf('Beschlüsse')[2].textContent).toContain('No passage about this could be found')
        })
    })

    it('does not sound as if the system was broken: AI can misread something, and there is a next step', async () => {
        env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\nDie Lizenzen werden im Mai gekündigt.\nEin Fest im Sommer für 90 Personen\n### 2 Aufgaben\n-')
        await open({ text: text.replace('Wir kündigen die Lizenzen.', 'Wir kündigen die Lizenzen im Juni.') })
        await press('Draft with AI')
        expect(root.textContent).toContain('AI can sometimes make mistakes and misread what was said, or background noise.')
        for (const word of ['made it up', 'Nobody', 'wrong', 'The AI wrote']) expect(root.textContent).not.toContain(word)
    })

    describe('what is marked', () => {
        const all = (...names) => names.map(name => ({ name, instruction: '' }))
        const nextMark = () => [...root.querySelectorAll('button')].find(button => button.textContent.includes('left to check'))
        /** The line the cursor stands in */
        const current = () => document.activeElement.value
        beforeEach(async () => {
            env.axios.get = vi.fn(async () => ({ data: { templates: [{ id: 'a.docx', name: 'A', placeholders: all('Zusammenfassung', 'Beschlüsse', 'Aufgaben') }], hasAi: true } }))
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\nDie Lizenzen werden gekündigt.\nDer Drucker wird repariert.\nEin Fest im Sommer\n### 2 Aufgaben\nAnna: Blumen gießen\n### 3 Zusammenfassung\nAnna will die Lizenzen kündigen.')
            await open()
            document.body.append(root)
            await press('Draft with AI')
        })
        afterEach(() => root.remove())

        it('can be found one after the other, wherever somebody is: in a long draft, people missed what was still open', async () => {
            expect(nextMark().textContent).toContain('3 left to check')
            for (const line of ['Der Drucker wird repariert.', 'Ein Fest im Sommer', 'Anna: Blumen gießen', 'Der Drucker wird repariert.']) {
                nextMark().click()
                await flush()
                expect(current()).toBe(line)
            }
            // From where they are
            linesOf('Beschlüsse')[2].querySelector('textarea').focus()
            nextMark().click()
            await flush()
            expect(current()).toBe('Anna: Blumen gießen')
        })

        it('comes into sight in the middle, with what was said about it', async () => {
            const original = Element.prototype.scrollIntoView
            const scrolled = []
            Element.prototype.scrollIntoView = function(options) { scrolled.push([this.querySelector('textarea')?.value, options.block]) }
            nextMark().click()
            await flush()
            Element.prototype.scrollIntoView = original
            expect(scrolled.at(-1)).toEqual(['Der Drucker wird repariert.', 'center'])
        })

        it('gets less with every line somebody corrects, removes or finds right, until nothing is left', async () => {
            await rewrite('Beschlüsse', 1, 'Der Plotter wird repariert.')
            expect(nextMark().textContent).toContain('2 left to check')
            linesOf('Beschlüsse')[2].querySelector('button').click()
            await flush()
            expect(nextMark().textContent).toContain('1 left to check')
            // … and does not lead to what is gone
            nextMark().click()
            await flush()
            expect(current()).toBe('Anna: Blumen gießen')
            await press('Leave as it is')
            expect(nextMark()).toBeUndefined()
            expect(draftOf('Aufgaben')).toEqual(['Anna: Blumen gießen'])
        })

        it('stays checked after closing and opening again, unless the draft was discarded', async () => {
            await press('Leave as it is')
            expect(linesOf('Beschlüsse')[1].textContent).toContain('Checked by you')
            const reopen = async () => {
                app._instance.setupState.close()
                app.unmount()
                await open()
            }
            await reopen()
            expect(linesOf('Beschlüsse')[1].textContent).toContain('Checked by you')
            expect(nextMark().textContent).toContain('2 left to check')
            await press('Discard draft')
            await press('Draft with AI')
            expect(nextMark().textContent).toContain('3 left to check')
        })

        it('is remembered when somebody creates the document: two of three had overlooked one', async () => {
            const buttons = () => [...root.querySelectorAll('button')].filter(button => !button.closest('.minutes')).map(button => button.textContent.trim())
            await press('Create Word document')
            expect(env.axios.post).not.toHaveBeenCalled()
            expect(buttons()).not.toContain('Create Word document')
            // In the same place as the button before, so a double click does no harm
            expect(buttons().at(-1)).toBe('Show the next one')
            // … and a screen reader reads the question together with it
            expect(document.activeElement.textContent).toContain('Show the next one')
            expect(root.querySelector(`[id="${document.activeElement.getAttribute('aria-describedby')}"]`).textContent).toContain('Still to be checked: 3')
            const marked = []
            Element.prototype.animate = function() { marked.push(this) }
            await press('Show the next one')
            delete Element.prototype.animate
            expect(current()).toBe('Der Drucker wird repariert.')
            // With the same mark as a place in the transcript
            expect(marked).toEqual([document.activeElement])
            expect(buttons()).toContain('Create Word document')
            // Whoever goes on with the draft has answered
            await press('Create Word document')
            linesOf('Aufgaben')[0].querySelector('textarea').focus()
            await flush()
            expect(buttons()).toContain('Create Word document')
            // Nothing is blocked
            await press('Create Word document')
            await press('Create anyway')
            expect(env.axios.post).toHaveBeenCalledTimes(1)
            expect(root.textContent).toContain('The minutes are ready')
        })

        it('… and not asked about if everything is checked', async () => {
            for (let i = 0; i < 3; i++) await press('Leave as it is')
            await press('Create Word document')
            expect(env.axios.post).toHaveBeenCalledTimes(1)
        })

        it('may also stand below the summary', async () => {
            const summary = field('Zusammenfassung')
            summary.value = 'Anna will die Lizenzen kündigen.'
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\nDie Lizenzen werden gekündigt.\n### 2 Aufgaben\n-\n### 3 Zusammenfassung\nAnna will 5.000 Lizenzen kündigen.')
            app.unmount()
            root.remove()
            await open()
            document.body.append(root)
            await press('Draft with AI')
            expect(nextMark().textContent).toContain('1 left to check')
            nextMark().click()
            await flush()
            expect(current()).toBe('Anna will 5.000 Lizenzen kündigen.')
            // The same hint as at the lines, not a field in red as if something was broken
            const below = field('Zusammenfassung').closest('.minutes__field')
            expect(below.textContent).toContain('Please check: “5.000” could not be found in the conversation.')
            await press('Leave as it is')
            expect(nextMark()).toBeUndefined()
            expect(below.textContent).toContain('Checked by you')
            expect(document.activeElement.textContent).toContain('Checked by you')
        })

        it('is no line in a language these rules cannot read: there, every line would be marked', async () => {
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\n取消许可证\n### 2 Aufgaben\n-\n### 3 Zusammenfassung\n-')
            app.unmount()
            root.remove()
            await open({ text: 'Budget\n\nAnna (00:00:01 - 00:02:00)\n\n我们下个月取消所有许可证，大家都同意。' })
            await press('Draft with AI')
            expect(draftOf('Beschlüsse')).toEqual(['取消许可证'])
            expect(nextMark()).toBeUndefined()
        })
    })

    describe('a draft in another language than the conversation', () => {
        const ENGLISH = 'Budget\n\nScribe - 24.12.2026, 08:30\n\nAnna (00:00:01 - 00:00:19)\n\nWe will cancel the licences, and the board has to know that. They have been too expensive, and nobody is using them.\n\nBen (00:00:20 - 00:00:41)\n\nOkay, and we have the opening on March 15, so I need two hundred euros for it. Can you ask them about that?'
        const answer = '### 1 Beschlüsse\n- Die Lizenzen werden gekündigt, und das muss der Vorstand noch wissen\n- Die Eröffnung ist am 15. März, und wir laden auch die Nachbarn ein\n- Für die Eröffnung gibt es 900 Euro\n### 2 Aufgaben\n- Ben: Das Geld für die Eröffnung holen und mit dem Vorstand reden, wenn er wieder da ist'
        const again = async (text = answer, talk = ENGLISH) => {
            env.runTextTask = vi.fn(async () => text)
            app.unmount()
            root.remove()
            await open({ text: talk })
            await press('Draft with AI')
        }
        afterEach(() => { document.documentElement.lang = '' })

        it('says so once, and not at every line that nothing was found', async () => {
            await again()
            expect(root.textContent.match(/This draft is in another language than the conversation/g)).toHaveLength(1)
            expect(root.textContent).not.toMatch(/No passage|This comes closest|compare the lines with the quotes/)
        })
        it('… but what is the same in every language is still shown and checked', async () => {
            await again()
            const [licences, opening, money] = linesOf('Beschlüsse').map(line => line.textContent)
            expect(licences).not.toContain('Please check')
            expect(opening).toContain('we have the opening on March 15')
            expect(money).toContain('“900 Euro” could not be found in the conversation')
        })
        it('the AI is asked with names in the language of the conversation, and the draft has those of the template', async () => {
            document.documentElement.lang = 'de'
            await again()
            expect(env.runTextTask.mock.calls[0][0]).toContain('### 1 Decisions')
            expect(root.textContent).toContain('Beschlüsse')
        })
        it.each([
            ['one section is, another one is not', '### 1 Beschlüsse\n- We cancel the licences, and the board has to know that\n- The moon is made of cheese, and that is a problem\n### 2 Aufgaben\n- Ben: Das Geld für die Eröffnung holen, und das ist noch nicht alles, wir müssen auch mit dem Vorstand reden und dann noch einmal mit den Nachbarn, wenn sie da sind'],
            ['a long section is, and beside it stands a short one', '### 1 Beschlüsse\n- Cancel licences\n- Build a swimming pool\n### 2 Aufgaben\n- Ben: Das Geld für die Eröffnung holen, und das ist noch nicht alles, wir müssen auch mit dem Vorstand reden und dann noch einmal mit den Nachbarn, wenn sie da sind'],
            ['it is too short to be certain', '### 1 Beschlüsse\n- Lizenzen kündigen\n- Schwimmbad bauen\n### 2 Aufgaben\n-'],
        ])('in case of doubt it is not, and every mark stays: %s', async (what, text) => {
            await again(text)
            expect(root.textContent).not.toContain('another language')
            expect(linesOf('Beschlüsse')[1].textContent).toMatch(/No passage/)
        })
    })

    describe('review of d2f8052: marks that have to stay', () => {
        const again = async (text, answer, templates) => {
            env.runTextTask = vi.fn(async () => answer)
            if (templates) env.axios.get = vi.fn(async () => ({ data: { hasAi: true, templates } }))
            app.unmount()
            root.remove()
            await open({ text })
            await press('Draft with AI')
        }
        const MEETING = 'Budget\n\nScribe - 24.12.2026, 08:30\n\nAnna (00:00:01 - 00:00:09)\n\nWir kündigen den Vertrag, und das machen wir noch heuer. Der Termin wird verschoben, das ist beschlossen.\n\nBen (00:00:10 - 00:00:19)\n\nIch habe mit der Firma geredet, und die ist nicht mehr da. Den Drucker kaufen wir auch.'
        it('an ordinary German meeting, decisions in headline style', async () => {
            await again(MEETING, '### 1 Beschlüsse\n- Kündigung des Vertrags\n- Verschiebung des Termins\n- Umbau des Schwimmbads\n### 2 Aufgaben\n-')
            expect(linesOf('Beschlüsse')[2].textContent).toMatch(/No passage/)
            expect(root.textContent).not.toContain('another language')
        })
        it('a template asks for German in one section, the others are in the language of the conversation', async () => {
            const talk = 'Budget\n\nScribe - 24.12.2026, 08:30\n\nAnna (00:00:01 - 00:00:09)\n\nWe will cancel the licences, and the board has to know that.\n\nBen (00:00:10 - 00:00:19)\n\nOkay, we move the opening to March, and I need the money for it.'
            await again(talk, '### 1 Beschlüsse\n- Cancel licences\n- Build a swimming pool\n### 2 Kurzfassung\nDie Gruppe hat über die Lizenzen und die Eröffnung gesprochen, und der Vorstand muss das noch wissen.', [{ id: 'a', name: 'A', placeholders: [{ name: 'Beschlüsse', instruction: '' }, { name: 'Kurzfassung', instruction: 'Fasse auf Deutsch zusammen.' }] }])
            expect(linesOf('Beschlüsse')[1].textContent).toMatch(/No passage/)
        })
    })

    describe('what Scribe knows better', () => {
        const all = (...names) => names.map(name => ({ name, instruction: '' }))
        const talk = 'Budget\n\nScribe - 21.12.2026, 08:30\n\nAnna (00:00:01 - 00:00:09)\n\nWir probieren ab März drei Tage Homeoffice aus, das ist beschlossen.\n\n'
            + 'Jonas (00:00:20 - 00:00:29)\n\nBei der Telefonanlage könnten wir zu einem anderen Anbieter wechseln.\n\nBen (00:00:40 - 00:00:49)\n\nIch reserviere den Messestand bis morgen.\n\nAnna (00:01:20 - 00:01:29)\n\nDie Schulungen sind am zehnten und am achtzehnten Februar.'
        const answer = '### 1 Beschlüsse\nAb Februar werden drei Tage Homeoffice ausprobiert.\nDie Telefonanlage wird auf einen anderen Anbieter umgestellt.\nDie Schulungen finden am 10. und 18. Jänner statt.\n### 2 Aufgaben\nJonas: Messestand reservieren (bis morgen)\n### 3 Offene Punkte\nWer hält die Rede?'
        const pressIn = async (line, label) => {
            [...line.querySelectorAll('button')].find(button => button.textContent.includes(label)).click()
            await flush()
        }
        async function draftWith(names, text = answer) {
            env.axios.get = vi.fn(async () => ({ data: { templates: [{ id: 'a.docx', name: 'A', placeholders: all(...names) }], hasAi: true } }))
            env.runTextTask = vi.fn(async () => text)
            await open({ text: talk })
            await press('Draft with AI')
        }
        beforeEach(() => { document.documentElement.lang = 'de' })
        afterEach(() => { document.documentElement.lang = '' })

        it('can be put in with one click: why should people correct what the system knows to be wrong?', async () => {
            await draftWith(['Beschlüsse', 'Aufgaben', 'Offene Punkte'])
            await pressIn(linesOf('Beschlüsse')[0], 'Put in “März”')
            await pressIn(linesOf('Aufgaben')[0], 'Put in “Ben”')
            expect(draftOf('Beschlüsse')[0]).toBe('Ab März werden drei Tage Homeoffice ausprobiert.')
            // The deadline is a date in the draft, and stays one
            expect(draftOf('Aufgaben')[0]).toMatch(/^Ben: Messestand reservieren \(.*22.*\)$/)
            expect(linesOf('Aufgaben')[0].textContent).toContain('Ich reserviere den Messestand bis morgen.')
        })

        it('… and says once what is wrong, not twice', async () => {
            await draftWith(['Beschlüsse', 'Aufgaben', 'Offene Punkte'])
            const line = linesOf('Beschlüsse')[2]
            expect(line.textContent).toContain('It says “Jänner” here, but they said “Februar”.')
            expect(line.textContent).not.toContain('could not be found in the conversation')
            await pressIn(line, 'Put in “Februar”')
            expect(draftOf('Beschlüsse')[2]).toBe('Die Schulungen finden am 10. und 18. Februar statt.')
        })

        it('a proposal goes to the open points, as a question: there it must not read like a decision', async () => {
            await draftWith(['Beschlüsse', 'Aufgaben', 'Offene Punkte'])
            await pressIn(linesOf('Beschlüsse')[1], 'Move to “Offene Punkte”')
            expect(draftOf('Beschlüsse')).toHaveLength(2)
            expect(draftOf('Offene Punkte')).toEqual(['Wer hält die Rede?', 'Wird die Telefonanlage auf einen anderen Anbieter umgestellt?'])
            expect(linesOf('Beschlüsse')[1].textContent).toContain('Moved to “Offene Punkte”: Wird die Telefonanlage auf einen anderen Anbieter umgestellt?')
            // With what was said about it
            expect(linesOf('Offene Punkte')[1].textContent).toContain('Bei der Telefonanlage könnten wir zu einem anderen Anbieter wechseln.')
            await pressIn(linesOf('Beschlüsse')[1], 'Undo')
            expect(draftOf('Offene Punkte')).toEqual(['Wer hält die Rede?'])
            expect(draftOf('Beschlüsse')).toHaveLength(3)
            // Whoever has changed it there means it
            await pressIn(linesOf('Beschlüsse')[1], 'Move to “Offene Punkte”')
            await rewrite('Offene Punkte', 1, 'Neuer Anbieter für die Telefonanlage?')
            await pressIn(linesOf('Beschlüsse')[1], 'Undo')
            expect(draftOf('Offene Punkte')).toEqual(['Wer hält die Rede?', 'Neuer Anbieter für die Telefonanlage?'])
        })

        it('where nothing fits exactly, it shows what comes closest', async () => {
            await draftWith(['Beschlüsse', 'Aufgaben'], '### 1 Beschlüsse\n-\n### 2 Aufgaben\nBen: Messestand mit Teppich mieten')
            expect(linesOf('Aufgaben')[0].textContent).toContain('No passage fits exactly. This comes closest:')
            expect(linesOf('Aufgaben')[0].textContent).toContain('Ich reserviere den Messestand bis morgen.')
        })

        it('what was a no can be removed: the line says the opposite of it', async () => {
            await draftWith(['Beschlüsse', 'Offene Punkte'], '### 1 Beschlüsse\nDie Schulungen werden durch neue Schulungen im Februar ersetzt.\nEin neuer Drucker wird gekauft.\n### 2 Offene Punkte\n-')
            app.unmount()
            await open({ text: `${talk}\n\nAnna (00:02:00 - 00:02:09)\n\nNein, kein neuer Drucker heuer.` })
            await press('Draft with AI')
            const line = linesOf('Beschlüsse')[1]
            expect(line.textContent).toContain('In the quote, this rather sounds like a no.')
            await pressIn(line, 'Remove')
            expect(draftOf('Beschlüsse')).toHaveLength(1)
        })

        it('… also if the AI has found no open points, and a task without its person', async () => {
            await draftWith(['Beschlüsse', 'Aufgaben', 'Offene Punkte'], '### 1 Beschlüsse\n-\n### 2 Aufgaben\nJonas: Messestand reservieren\n### 3 Offene Punkte\n-')
            linesOf('Aufgaben')[0].querySelector('button').click() // ✕
            await flush()
            await pressIn(linesOf('Aufgaben')[0], 'Move to “Offene Punkte”')
            expect(field('Offene Punkte').value).toBe('Messestand reservieren?')
            await press('Create Word document')
            expect(env.axios.post.mock.calls[0][1].values).toEqual({ Beschlüsse: '–', Aufgaben: '–', 'Offene Punkte': 'Messestand reservieren?' })
        })

        it('… but not where the template has no place for them, or from the open points to themselves', async () => {
            await draftWith(['Beschlüsse', 'Aufgaben'])
            expect(root.textContent).not.toContain('Move to')
            app.unmount()
            await draftWith(['Beschlüsse', 'Offene Punkte'])
            expect([...linesOf('Offene Punkte')].some(line => line.textContent.includes('Move to'))).toBe(false)
        })
    })

    describe('deadlines', () => {
        const said = `${text}\n\nJonas (00:02:03 - 00:02:09)\n\nIch frage bis morgen beim Hersteller nach.\n\nAnna (00:02:10 - 00:02:19)\n\nIch reserviere heute den Raum.`
        beforeEach(() => { document.documentElement.lang = 'de' })
        afterEach(() => { document.documentElement.lang = '' })
        const open24 = async (props) => {
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\n- Ab morgen gilt die neue Regel\n### 2 Aufgaben\n- Jonas: Beim Hersteller nachfragen (bis morgen)\n- Anna: Raum reservieren (heute)\n- Anna: Bericht schreiben (bis nächste Woche)')
            await open({ text: said, ...props })
            await press('Draft with AI')
        }

        it('are written as dates: "tomorrow" is wrong for whoever reads the minutes next week', async () => {
            await open24()
            expect(draftOf('Aufgaben')).toEqual(['Jonas: Beim Hersteller nachfragen (by Fr., 25. Dez. 2026)', 'Anna: Raum reservieren (by Do., 24. Dez. 2026)', 'Anna: Bericht schreiben (bis nächste Woche, KW 53)'])
            expect(draftOf('Beschlüsse')).toEqual(['Ab morgen gilt die neue Regel'])
        })

        it('… but what was said is still looked for with the words of the AI, and nobody has to check our own date', async () => {
            await open24()
            const below = () => linesOf('Aufgaben')[0].textContent
            expect(below()).toContain('Ich frage bis morgen beim Hersteller nach.')
            expect(below()).not.toContain('Please check')
            expect(below()).not.toContain('could not be found in the conversation')
            await rewrite('Aufgaben', 0, 'Jonas: Beim Hersteller schriftlich nachfragen (by Fr., 25. Dez. 2026)')
            expect(below()).toContain('Ich frage bis morgen beim Hersteller nach.')
            expect(below()).not.toContain('could not be found in the conversation')
        })

        it('stay as they are if nobody knows the day of the recording', async () => {
            await open24({ text: said.replace('Scribe - 24.12.2026, 08:30\n\n', '') })
            expect(draftOf('Aufgaben')[0]).toBe('Jonas: Beim Hersteller nachfragen (bis morgen)')
            expect(draftOf('Aufgaben')[2]).toBe('Anna: Bericht schreiben (bis nächste Woche)')
        })

        it('… or if the conversation was in another language than the one of the user: half a sentence in each would look strange', async () => {
            document.documentElement.lang = 'en'
            await open24()
            expect(draftOf('Aufgaben')[0]).toBe('Jonas: Beim Hersteller nachfragen (bis morgen)')
        })

        it('… and “next week” gets its number everywhere, not only at the tasks', async () => {
            const talk = `${said}\n\nJonas (00:02:20 - 00:02:29)\n\nDas Budget klären wir nächste Woche.\n\nAnna (00:02:30 - 00:02:39)\n\nIm Budget sind 53 Anträge.`
            env.axios.get.mockResolvedValue({ data: { templates: [{ id: 'a.docx', name: 'A', placeholders: ['Zusammenfassung', 'Offene Punkte'].map(name => ({ name, instruction: '' })) }], hasAi: true } })
            env.runTextTask = vi.fn(async () => '### 1 Offene Punkte\n- Das Budget wird nächste Woche geklärt\n### 2 Zusammenfassung\nDas Team hat über das Budget gesprochen. Es wird nächste Woche geklärt.')
            await open({ text: talk })
            await press('Draft with AI')
            expect(field('Zusammenfassung').value).toBe('Das Team hat über das Budget gesprochen. Es wird nächste Woche (KW 53) geklärt.')
            expect(draftOf('Offene Punkte')).toEqual(['Das Budget wird nächste Woche (KW 53) geklärt'])
            // Nobody has said our number, and "53 applications" have nothing to do with it
            expect(root.textContent).not.toContain('could not be found in the conversation')
            expect(root.textContent).not.toContain('This was said about its numbers')
            const line = linesOf('Offene Punkte')[0]
            expect(line.textContent).toContain('Das Budget klären wir nächste Woche')
            await rewrite('Offene Punkte', 0, 'Das ganze Budget wird nächste Woche (KW 53) geklärt')
            expect(linesOf('Offene Punkte')[0].textContent).toContain('Das Budget klären wir nächste Woche')
            expect(linesOf('Offene Punkte')[0].textContent).not.toContain('Please check')
            // … also not below what somebody adds with it
            await rewrite('Offene Punkte', 1, 'Das Budget klärt Jonas nächste Woche (KW 53)')
            expect(linesOf('Offene Punkte')[1].textContent).toContain('Das Budget klären wir nächste Woche')
            expect(linesOf('Offene Punkte')[1].textContent).not.toContain('53 Anträge')
        })

        it('are still known after closing and opening again', async () => {
            await open24()
            app._instance.setupState.close()
            app.unmount()
            await open({ text: said })
            expect(linesOf('Aufgaben')[0].textContent).toContain('Ich frage bis morgen beim Hersteller nach.')
            expect(linesOf('Aufgaben')[0].textContent).not.toContain('could not be found in the conversation')
        })
    })

    describe('closed to look something up in the transcript', () => {
        /** The parent takes the dialog away and opens a new one later */
        async function closeAndOpen(props) {
            app._instance.setupState.close()
            app.unmount()
            env.runTextTask.mockClear()
            await open(props)
        }

        it('keeps the draft with all corrections: people lost everything without a warning', async () => {
            await open()
            await press('Draft with AI')
            // They did not dare to close it
            expect(root.textContent).toContain('You can close this window and go on later: the draft stays.')
            await rewrite('Beschlüsse', 0, 'Alte Lizenzen kündigen')
            await closeAndOpen()
            expect(draftOf('Beschlüsse')).toEqual(['Alte Lizenzen kündigen'])
            expect(field('Titel').value).toBe('Budget')
            expect(root.textContent).toContain('This is your draft from before.')
            expect(env.runTextTask).not.toHaveBeenCalled()
            // … and what the AI has written is still known as such
            expect(root.textContent).toContain('Please check everything.')
        })

        it('Escape closes the dialog also while somebody is in a field: the draft stays', async () => {
            const onClose = vi.fn()
            await open({ onClose })
            await press('Continue without AI')
            const escape = (more) => root.querySelector('textarea').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...more }))
            escape({ isComposing: true }) // Somebody chooses a character
            expect(onClose).not.toHaveBeenCalled()
            escape()
            expect(onClose).toHaveBeenCalledTimes(1)
        })

        it('… and can be begun anew', async () => {
            await open()
            await press('Draft with AI')
            await rewrite('Beschlüsse', 0, 'Alte Lizenzen kündigen')
            await closeAndOpen()
            await press('Discard draft')
            await press('Draft with AI')
            expect(env.runTextTask).toHaveBeenCalledTimes(1)
            expect(draftOf('Beschlüsse')).toEqual(['Lizenzen kündigen'])
            expect(root.textContent).not.toContain('This is your draft from before.')
        })

        it('begins anew by itself if the transcript has changed, for example because people have names now', async () => {
            await open()
            await press('Draft with AI')
            await closeAndOpen({ text: text.replace('Anna (', 'Anna Huber (') })
            expect(root.textContent).toContain('Draft with AI')
            expect(root.textContent).not.toContain('This is your draft from before.')
        })

        describe('and the overview has changed since', () => {
            const withOverview = (kinds) => text.replace('Anna (', `Overview\n\n${Object.entries(kinds).map(([kind, entries]) => [kind, ...entries.map(entry => `${entry} (00:00:05)`)].join('\n\n')).join('\n\n')}\n\nAnna (`)

            it('takes over a new entry and keeps everything else: that is what people close the dialog for', async () => {
                await open()
                await press('Draft with AI')
                await rewrite('Beschlüsse', 0, 'Alte Lizenzen kündigen')
                await closeAndOpen({ text: withOverview({ Decisions: ['Der Eintritt ist frei'] }) })
                expect(root.textContent).toContain('This is your draft from before.')
                expect(root.textContent).toContain('New: Der Eintritt ist frei')
                expect(draftOf('Beschlüsse')).toEqual(['Alte Lizenzen kündigen', 'Der Eintritt ist frei'])
                expect(env.runTextTask).not.toHaveBeenCalled()
                // It is only told once
                await closeAndOpen({ text: withOverview({ Decisions: ['Der Eintritt ist frei'] }) })
                expect(root.textContent).not.toContain('New: ')
                expect(draftOf('Beschlüsse')).toEqual(['Alte Lizenzen kündigen', 'Der Eintritt ist frei'])
            })

            it('what the AI has written about the same thing goes, as in a new draft', async () => {
                await open()
                await press('Draft with AI')
                await closeAndOpen({ text: withOverview({ Decisions: ['Alle alten Lizenzen kündigen'] }) })
                expect(draftOf('Beschlüsse')).toEqual(['Alle alten Lizenzen kündigen'])
            })

            it('what has changed or is gone there changes here as well', async () => {
                env.runTextTask = vi.fn(async () => '### 1 Aufgaben\n- Anna: Hersteller anrufen')
                await open({ text: withOverview({ Decisions: ['Das Fest ist am 20. Juni', 'Kein Feuerwerk'] }) })
                await press('Draft with AI')
                await closeAndOpen({ text: withOverview({ Decisions: ['Das Fest ist am 27. Juni'] }) })
                expect(field('Beschlüsse').value).toBe('Das Fest ist am 27. Juni')
                expect(draftOf('Aufgaben')).toEqual(['Anna: Hersteller anrufen'])
                expect(root.textContent).toContain('Changed: Das Fest ist am 27. Juni')
                expect(root.textContent).toContain('Removed: Kein Feuerwerk')
                // Nobody has asked the AI about them
                await closeAndOpen()
                expect(field('Beschlüsse').value).toBe('')
                expect(root.textContent).not.toContain('The AI found nothing about this.')
                expect(env.runTextTask).not.toHaveBeenCalled()
            })

            it('a corrected line stays although its entry is gone, and the dialog says so', async () => {
                await open({ text: withOverview({ Decisions: ['Das Fest ist am 20. Juni', 'Kein Feuerwerk'] }) })
                await press('Draft with AI')
                const own = 'Das Fest ist am 20. Juni, Beginn 14 Uhr beim Brunnen'
                field('Beschlüsse').value = `${own}\nKein Feuerwerk`
                field('Beschlüsse').dispatchEvent(new Event('input'))
                await closeAndOpen({ text: withOverview({ Decisions: ['Kein Feuerwerk'] }) })
                expect(field('Beschlüsse').value).toBe(`${own}\nKein Feuerwerk`)
                expect(root.textContent).toContain(`Removed there, but still here because you have changed it: ${own}`)
                expect(root.textContent).not.toContain('Removed: ')
            })

            it('also if another template was chosen in between', async () => {
                const template = (id, ...names) => ({ id: `${id}.docx`, name: id, placeholders: names.map(name => ({ name, instruction: '' })) })
                env.axios.get = vi.fn(async () => ({ data: { templates: [template('Kurz', 'Beschlüsse'), template('Lang', 'Beschlüsse', 'Aufgaben')], hasAi: true } }))
                await open()
                await press('Draft with AI')
                await rewrite('Beschlüsse', 0, 'Alte Lizenzen kündigen')
                await press('Use another template')
                app._instance.setupState.templateId = 'Lang.docx'
                await press('Continue without AI')
                await closeAndOpen({ text: withOverview({ Decisions: ['Der Eintritt ist frei'] }) })
                expect(draftOf('Beschlüsse')).toEqual(['Alte Lizenzen kündigen', 'Der Eintritt ist frei'])
            })
        })

        it('is forgotten once the document is there, and nothing is kept of another transcript', async () => {
            await open()
            await press('Draft with AI')
            await closeAndOpen({ file: { fileId: 8 } })
            expect(root.textContent).toContain('Draft with AI')
            await closeAndOpen()
            await press('Create Word document')
            await closeAndOpen()
            expect(root.textContent).toContain('Draft with AI')
        })

        it('… also while another template is being chosen, or the AI works for it', async () => {
            const template = (id, ...names) => ({ id: `${id}.docx`, name: id, placeholders: names.map(name => ({ name, instruction: '' })) })
            env.axios.get = vi.fn(async () => ({ data: { templates: [template('Kurz', 'Beschlüsse'), template('Lang', 'Beschlüsse', 'Aufgaben')], hasAi: true } }))
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\nLizenzen kündigen')
            await open()
            await press('Draft with AI')
            await rewrite('Beschlüsse', 0, 'Alte Lizenzen kündigen')
            await press('Use another template')
            await closeAndOpen()
            expect(draftOf('Beschlüsse')).toEqual(['Alte Lizenzen kündigen'])

            await press('Use another template')
            app._instance.setupState.templateId = 'Lang.docx'
            env.runTextTask = vi.fn(() => new Promise(() => {}))
            await press('Draft with AI')
            await closeAndOpen()
            expect(draftOf('Beschlüsse')).toEqual(['Alte Lizenzen kündigen'])
        })

        it('is not lost if it cannot be shown right now', async () => {
            await open()
            await press('Draft with AI')
            await rewrite('Beschlüsse', 0, 'Alte Lizenzen kündigen')
            // The transcript was changed, and the change was taken back
            await closeAndOpen({ text: `${text} Noch etwas.` })
            expect(root.textContent).toContain('Draft with AI')
            await closeAndOpen()
            expect(draftOf('Beschlüsse')).toEqual(['Alte Lizenzen kündigen'])
            // Closed before the templates were there
            app._instance.setupState.close()
            app.unmount()
            let deliver
            const { get } = env.axios
            env.axios.get = vi.fn(() => new Promise(resolve => { deliver = resolve }))
            await open()
            app.unmount()
            deliver(await get())
            await flush()
            env.axios.get = get
            await open()
            expect(draftOf('Beschlüsse')).toEqual(['Alte Lizenzen kündigen'])
        })

        it('… and still knows which question of a template an answer belongs to', async () => {
            const template = (id, ...list) => ({ id: `${id}.docx`, name: id, placeholders: list })
            const [questions, risks, decisions] = [{ name: 'Offen', instruction: 'Welche Fragen?' }, { name: 'Offen', instruction: 'Welche Risiken?' }, { name: 'Beschlüsse', instruction: '' }]
            env.axios.get = vi.fn(async () => ({ data: { templates: [template('A', decisions, questions), template('B', decisions), template('C', decisions, risks)], hasAi: true } }))
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\nLizenzen kündigen\n### 2 Offen\nWer zahlt das?')
            await open()
            await press('Draft with AI')
            await press('Use another template')
            app._instance.setupState.templateId = 'B.docx'
            await press('Draft with AI')
            await closeAndOpen()
            await press('Use another template')
            app._instance.setupState.templateId = 'C.docx'
            env.runTextTask = vi.fn(async () => '### 1 Offen\nZu teuer für uns')
            await press('Draft with AI')
            expect(env.runTextTask.mock.calls[0][0]).toContain('Welche Risiken?')
            expect(draftOf('Offen')).toEqual(['Zu teuer für uns'])
        })

        it('is announced as what it is', async () => {
            await open()
            await press('Draft with AI')
            await closeAndOpen()
            expect(root.querySelector('[role=status]').textContent).toContain('This is your draft from before.')
        })
    })

    it('says that texts are kept with another template: three people did not dare to press the button', async () => {
        const template = (id) => ({ id: `${id}.docx`, name: id, placeholders })
        env.axios.get = vi.fn(async () => ({ data: { templates: [template('A'), template('B')], hasAi: true } }))
        await open()
        await press('Draft with AI')
        expect([...root.querySelectorAll('button')].find(button => button.textContent.includes('Use another template')).title).toBe('Your texts are kept as far as they fit the other template')
    })

    it('a section somebody has emptied stays empty with another template', async () => {
        const template = (id) => ({ id: `${id}.docx`, name: id, placeholders: [{ name: 'Beschlüsse', instruction: '' }] })
        env.axios.get = vi.fn(async () => ({ data: { templates: [template('Lang'), template('Kurz')], hasAi: true } }))
        await open()
        await press('Draft with AI')
        linesOf('Beschlüsse')[0].querySelector('button[aria-label^="Remove"]').click()
        await flush()
        await press('Use another template')
        app._instance.setupState.templateId = 'Kurz.docx'
        env.runTextTask = vi.fn()
        await press('Draft with AI')
        expect(env.runTextTask).not.toHaveBeenCalled()
        expect(draftOf('Beschlüsse')).toEqual([])
    })

    it('a draft that is discarded takes its messages along, and none is discarded while it is being saved', async () => {
        await open()
        await press('Draft with AI')
        app._instance.setupState.close()
        app.unmount()
        await open()
        let fail
        env.axios.post = vi.fn(() => new Promise((resolve, reject) => { fail = reject }))
        await press('Create Word document')
        const discard = () => [...root.querySelectorAll('button')].find(({ textContent }) => textContent.includes('Discard draft'))
        expect(discard().disabled).toBe(true)
        fail(new Error('full'))
        await flush()
        expect(root.textContent).toContain('The document could not be saved')
        discard().click()
        await flush()
        await press('Draft with AI')
        expect(root.textContent).not.toContain('The document could not be saved')
    })

    it('drafts, lets the user correct, and creates the document', async () => {
        await open()
        await press('Draft with AI')
        expect(field('Titel').value).toBe('Budget')
        expect(field('Teilnehmende').value).toBe('Anna')
        expect(field('Transkript')).toBeNull()
        expect(root.textContent).toContain('Please check everything')
        expect(root.textContent).toContain('The AI found nothing about this.')

        await rewrite('Beschlüsse', 0, 'Alte Lizenzen kündigen')
        await press('Create Word document')
        expect(env.axios.post).toHaveBeenCalledWith('/apps/scribe/api/minutes', {
            fileId: 7,
            template: 'a.docx',
            name: 'Minutes Budget',
            attempt: expect.any(String),
            values: {
                Titel: 'Budget',
                Teilnehmende: 'Anna',
                Beschlüsse: 'Alte Lizenzen kündigen',
                Aufgaben: '–',
                Transkript: 'Anna (00:00:01 - 00:02:00)\nWir kündigen die Lizenzen.',
            },
        })
        expect(root.textContent).toContain('The minutes are ready')
    })

    it('the document may be there although nobody has answered: the same one again has the same mark, and any other its own', async () => {
        const marks = () => env.axios.post.mock.calls.filter(([url]) => url.endsWith('/api/minutes')).map(([, { attempt }]) => attempt)
        await open()
        await press('Continue without AI')
        env.axios.post.mockRejectedValueOnce(new Error('Network Error')).mockRejectedValueOnce(new Error('Network Error'))
        await press('Create Word document')
        expect(root.textContent).toContain('The document could not be saved')
        await press('Create Word document')
        field('Beschlüsse').value = 'Lizenzen kündigen'
        field('Beschlüsse').dispatchEvent(new Event('input'))
        await flush()
        await press('Create Word document')
        const [first, again, changed] = marks()
        expect(first).toMatch(/^[a-z0-9]{16,64}$/)
        expect([again === first, changed === first]).toEqual([true, false])
    })

    it('a field does not become smaller while somebody shortens it: they would go on in the wrong one', async () => {
        await open()
        await press('Continue without AI')
        const rows = () => Number(field('Beschlüsse').getAttribute('rows'))
        const type = async (text) => { field('Beschlüsse').value = text; field('Beschlüsse').dispatchEvent(new Event('input')); await flush() }
        await type('Lizenzen kündigen\n'.repeat(7).trim())
        expect(rows()).toBe(8)
        await type('Lizenzen kündigen')
        expect(rows()).toBe(8)
        await type('Lizenzen kündigen\n'.repeat(10))
        expect(rows()).toBeGreaterThan(8)
    })

    it('the finished document can go to others at once, where that is allowed', async () => {
        const onShare = vi.fn()
        await open({ canShare: true, onShare })
        await press('Continue without AI')
        await press('Create Word document')
        await press('Share')
        expect(onShare).toHaveBeenCalledExactlyOnceWith({ fileId: 9, path: 'Scribe/Minutes Budget.docx' }, 'Minutes Budget')
        app.unmount()
        await open()
        await press('Continue without AI')
        await press('Create Word document')
        expect([...root.querySelectorAll('button')].some(b => b.textContent.includes('Share'))).toBe(false)
    })

    it('the finished document can be looked at in the browser where an office app is there, otherwise it is downloaded', async () => {
        const buttons = () => [...root.querySelectorAll('button')].map(b => b.textContent.replace(/\s+/g, ' ').trim())
        await open({ canOpen: true })
        await press('Continue without AI')
        await press('Create Word document')
        expect(buttons()[0]).toMatch(/^Open\s*\(new tab\)$/)
        expect(root.querySelector('button').getAttribute('href')).toContain('openfile=true')
        app.unmount()
        await open()
        await press('Continue without AI')
        await press('Create Word document')
        expect(buttons()[0]).toBe('Download')
        expect(buttons().some(label => label.startsWith('Open'))).toBe(false)
    })

    it('takes over what was written down during the call, and asks the AI only for the rest', async () => {
        const overview = 'Overview\n\nDecisions\n\nStart am 1. März. (00:01:00)\n\nHomeoffice bleibt (00:01:30)\n\n'
        await open({ text: text.replace('Anna (', `${overview}Anna (`) })
        env.runTextTask = vi.fn(async () => '### 1 Aufgaben\nAnna: Lizenzen kündigen')
        await press('Draft with AI')
        expect(env.runTextTask.mock.calls[0][0]).not.toContain('Beschlüsse')
        expect(field('Beschlüsse').value).toBe('Start am 1. März.\nHomeoffice bleibt')
        expect(draftOf('Aufgaben')).toEqual(['Anna: Lizenzen kündigen'])
        expect(root.textContent).toContain('From the overview.')
    })

    describe('with open questions and notes from the call', () => {
        const overview = 'Overview\n\nDecisions\n\nStart im März (00:01:00)\n\nOpen questions\n\nWer schult? (00:01:10)\n\nWas kostet das? (00:01:20)\n\nNotes\n\nDas Budget beträgt 40.000 Euro. (00:01:30)\n\n'
        const withOverview = { text: text.replace('Anna (', `${overview}Anna (`) }
        const card = () => [...root.querySelectorAll('aside')].map(aside => aside.textContent).find(content => content.includes('no section'))
        const useTemplate = (...names) => {
            env.axios.get = vi.fn(async () => ({ data: { templates: [{ id: 'a.docx', name: 'A', placeholders: names.map(name => ({ name, instruction: '' })) }], hasAi: false } }))
        }

        it('says before anything else that nobody has to check them a second time', async () => {
            const promise = 'What stands in the overview is taken over word for word.'
            useTemplate('Beschlüsse')
            await open(withOverview)
            expect(root.textContent).toContain(promise)
            app.unmount()
            await open()
            expect(root.textContent).not.toContain(promise)
        })

        it('puts them into their sections', async () => {
            useTemplate('Beschlüsse', 'Offene Punkte', 'Notizen')
            await open(withOverview)
            await press('Continue')
            expect(field('Offene Punkte').value).toBe('Wer schult?\nWas kostet das?')
            expect(field('Notizen').value).toBe('Das Budget beträgt 40.000 Euro.')
            expect(card()).toBeUndefined()
        })

        it('leaves out what the AI only repeats from the overview: it stood in the minutes twice', async () => {
            const [start, note] = ['Start im März', 'Das Budget beträgt 40.000 Euro']
            const noQuestions = { text: withOverview.text.replace(/Open questions[\s\S]*?(?=Notes)/, '') }
            const more = `${note}, wer es freigibt, ist offen`
            const ask = async (...names) => {
                env.axios.get = vi.fn(async () => ({ data: { templates: [{ id: 'a.docx', name: 'A', placeholders: names.map(name => ({ name, instruction: name === 'Budget' ? 'Wie hoch ist das Budget?' : '' })) }], hasAi: true } }))
                env.runTextTask = vi.fn(async prompt => prompt.match(/^### \d+ .+$/gm).map(title => `${title}\n- ${note}\n- ${more}\n- ${start}`).join('\n'))
                await open(noQuestions)
                await press('Draft with AI')
            }
            await ask('Beschlüsse', 'Offene Punkte', 'Notizen')
            expect(field('Notizen').value).toBe(`${note}.`)
            // What says more than the note stays
            expect(draftOf('Offene Punkte')).toEqual([more])
            app.unmount()
            forgetDraft(7)
            // Without a place for notes, this is the only one where it stands
            await ask('Beschlüsse', 'Offene Punkte')
            expect(draftOf('Offene Punkte')).toEqual([note, more])
            app.unmount()
            forgetDraft(7)
            // Whoever asks for something gets the answer, wherever else it stands
            await ask('Notizen', 'Budget')
            expect(draftOf('Budget')).toEqual([note, more, start])
        })

        it('never asks the AI for notes, and says where they come from', async () => {
            useTemplate('Beschlüsse', 'Notizen')
            env.axios.get.mockResolvedValue({ data: { ...(await env.axios.get()).data, hasAi: true } })
            env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\nLizenzen kündigen')
            await open()
            await press('Draft with AI')
            expect(env.runTextTask.mock.calls[0][0]).not.toContain('Notizen')
            expect(field('Notizen').value).toBe('')
            expect(field('Notizen').parentElement.textContent).toContain('Write down here yourself what else is important.')
            expect(field('Notizen').parentElement.textContent).not.toContain('The AI found nothing')
        })

        it('keeps corrections for another template, whatever that one tells the AI', async () => {
            const template = (id, instruction) => ({ id: `${id}.docx`, name: id, placeholders: [{ name: 'Offene Punkte', instruction }] })
            env.axios.get = vi.fn(async () => ({ data: { templates: [template('Lang', 'Was blieb offen?'), template('Kurz', '')], hasAi: true } }))
            env.runTextTask = vi.fn()
            await open(withOverview)
            await press('Draft with AI')
            field('Offene Punkte').value = 'Wer schult uns?'
            field('Offene Punkte').dispatchEvent(new Event('input'))
            await press('Use another template')
            app._instance.setupState.templateId = 'Kurz.docx'
            await press('Draft with AI')
            expect(field('Offene Punkte').value).toBe('Wer schult uns?')
            expect(env.runTextTask).not.toHaveBeenCalled()
        })

        it('says what the template has no section for, otherwise nobody would notice', async () => {
            useTemplate('Titel', 'Beschlüsse')
            await open(withOverview)
            expect(card()).toBeUndefined()
            await press('Continue')
            expect(card()).toContain('This template has no section for these entries of the overview.')
            expect(card()).toMatch(/Open questions\s*Wer schult\?\s*Was kostet das\?\s*Notes\s*Das Budget beträgt 40\.000 Euro\./)
            expect(card()).not.toContain('Start im März')
        })
    })

    it('needs no AI if everything was written down during the call', async () => {
        await open({ text: text.replace('Anna (', 'Overview\n\nDecisions\n\nStart (00:01:00)\n\nTasks\n\nBen: Raum buchen (00:01:30)\n\nAnna (') })
        env.runTextTask = vi.fn()
        await press('Draft with AI')
        expect(env.runTextTask).not.toHaveBeenCalled()
        expect(field('Aufgaben').value).toBe('Ben: Raum buchen')
        expect(root.textContent).not.toContain('did not deliver a result')
    })

    it('reads a long transcript in parts and combines them', async () => {
        await open({ text: `Anna (00:00:01 - 00:02:00)\n${'Das ist ein Satz. '.repeat(1000)}` })
        await press('Draft with AI')
        const prompts = env.runTextTask.mock.calls.map(([prompt]) => prompt)
        expect(prompts.length).toBeGreaterThan(2)
        expect(prompts.slice(0, -1).every(prompt => prompt.includes('=== Transcript ==='))).toBe(true)
        expect(prompts.at(-1)).toContain('=== Drafts ===')
    })

    it('can be filled in by hand if the AI fails or takes too long', async () => {
        env.runTextTask = vi.fn(async () => { throw new Error('failed') })
        await open()
        await press('Draft with AI')
        expect(root.textContent).toContain('did not deliver a result')
        expect(field('Beschlüsse').value).toBe('')
        app.unmount()

        let signal
        env.runTextTask = vi.fn((prompt, options) => new Promise(() => { signal = options.signal }))
        await open()
        await press('Draft with AI')
        await press('Continue without AI')
        expect(signal.aborted).toBe(true)
        expect(field('Beschlüsse').value).toBe('')
    })

    it('says that there is no connection while it waits, and whoever does not want to wait goes on without the AI', async () => {
        env.runTextTask = vi.fn(() => new Promise(() => {}))
        await open()
        await press('Draft with AI')
        const line = root.querySelector('.no-connection')
        expect([line.getAttribute('role'), line.textContent.trim()]).toEqual(['status', ''])
        vi.useFakeTimers()
        const isBack = waitForAnswer(new AbortController().signal)
        await vi.advanceTimersByTimeAsync(10_000)
        vi.useRealTimers()
        expect(line.textContent).toContain('cannot be reached at the moment. Scribe goes on trying by itself.')
        await press('Continue without AI')
        expect(root.querySelector('.minutes__working')).toBeNull()
        isBack()
    })

    it('works without AI', async () => {
        env.axios.get = vi.fn(async () => ({ data: { templates: [{ id: 'a.docx', name: 'A', placeholders }], hasAi: false } }))
        await open()
        expect(root.textContent).not.toContain('Draft with AI')
        await press('Continue')
        expect(field('Titel').value).toBe('Budget')
    })

    describe('numbers in the captions of a call', () => {
        const hint = 'Captions sometimes leave something out in numbers.'
        const places = () => [...root.querySelectorAll('aside')].filter(box => box.textContent.includes(hint))

        it('are mentioned once, in the box that is there anyway', async () => {
            await open({ isFromCaptions: true })
            expect(places()).toHaveLength(0)
            await press('Draft with AI')
            expect(places()).toHaveLength(1)
            expect(places()[0].textContent).toContain('AI can sometimes make mistakes')
        })

        it('also if the sections are filled in by hand', async () => {
            await open({ isFromCaptions: true })
            await press('Continue without AI')
            expect(places()).toHaveLength(1)
            app.unmount()
            env.axios.get = vi.fn(async () => ({ data: { templates: [{ id: 'a.docx', name: 'A', placeholders }], hasAi: false } }))
            await open({ isFromCaptions: true })
            await press('Continue')
            expect(places()).toHaveLength(1)
        })

        it('are no topic for other recordings', async () => {
            await open()
            await press('Draft with AI')
            expect(places()).toHaveLength(0)
        })
    })

    it('uses another template without asking the AI twice for the same section', async () => {
        const template = (id, ...list) => ({ id: `${id}.docx`, name: id, placeholders: list })
        const [decisions, open1, open2] = [{ name: 'Beschlüsse', instruction: '' }, { name: 'Offen', instruction: 'Welche Fragen?' }, { name: 'Offen', instruction: 'Welche Risiken?' }]
        env.axios.get = vi.fn(async () => ({ data: { templates: [template('Lang', decisions, open1), template('Kurz', decisions, open2)], hasAi: true } }))
        env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\nLizenzen kündigen\n### 2 Offen\nWer zahlt?')
        await open()
        await press('Draft with AI')
        await rewrite('Beschlüsse', 0, 'Korrigiert')
        await createDocument()
        expect(env.axios.post.mock.calls[0][1]).toMatchObject({ template: 'Lang.docx', name: 'Minutes Budget (Lang)' })

        await press('Use another template')
        app._instance.setupState.templateId = 'Kurz.docx'
        env.runTextTask = vi.fn(async () => '### 1 Offen\nZu teuer')
        await press('Draft with AI')
        expect(env.runTextTask.mock.calls[0][0]).toContain('Welche Risiken?')
        expect(env.runTextTask.mock.calls[0][0]).not.toContain('Beschlüsse')
        await createDocument()
        expect(env.axios.post.mock.calls[1][1]).toMatchObject({ template: 'Kurz.docx', values: { Beschlüsse: 'Korrigiert', Offen: 'Zu teuer' } })
    })
    describe('about a call in Talk', () => {
        const shared = () => env.axios.post.mock.calls.filter(([url]) => url.includes('/shares')).map(([, body]) => body)
        const button = (label) => [...root.querySelectorAll('button')].find(({ textContent }) => textContent.includes(label))
        beforeEach(() => {
            env.axios.post = vi.fn(async url => ({ data: url.includes('/shares') ? {} : { fileId: 9, path: 'Scribe/Protokoll.docx', conversation: { token: 'abc', name: 'IT & Co' } } }))
        })

        it('posts them in the conversation, but only if somebody wants that', async () => {
            await open()
            await press('Continue without AI')
            await press('Create Word document')
            expect(shared()).toEqual([])
            await press('Post in the chat of “IT & Co”')
            expect(shared()).toEqual([{ path: '/Scribe/Protokoll.docx', shareType: 10, shareWith: 'abc', permissions: 1, talkMetaData: JSON.stringify({ caption: 'Minutes of the call on 24.12.2026' }) }])
            expect(root.querySelector('.minutes__result [role="status"]').textContent).toContain('It is in the chat of “IT & Co” now.')
            expect(button('Post in the chat')).toBeUndefined()
        })

        it('says so if that does not work, and offers it again', async () => {
            const log = vi.spyOn(console, 'error').mockImplementation(() => {})
            const answer = env.axios.post.getMockImplementation()
            env.axios.post.mockImplementation(async (url) => { if (url.includes('/shares')) throw Object.assign(new Error('404'), { response: { status: 404 } }); return answer(url) })
            await open()
            await press('Continue without AI')
            await press('Create Word document')
            await press('Post in the chat of')
            expect(root.textContent).toContain('The document could not be posted.')
            env.axios.post.mockImplementation(answer)
            app._instance.setupState.chooseAnother()
            await flush()
            await press('Continue without AI')
            await press('Create Word document')
            expect(root.textContent).not.toContain('could not be posted') // that was the other one
            await press('Post in the chat of')
            expect(root.textContent).toContain('It is in the chat')
            log.mockRestore()
        })
    })

    it('offers nothing like that for other minutes', async () => {
        await open()
        await press('Continue without AI')
        await press('Create Word document')
        expect(root.textContent).toContain('Show in Files')
        expect(root.textContent).not.toContain('Post in the chat')
    })

    it('leads to the names that are missing, instead of only telling where to look for them', async () => {
        const named = vi.fn()
        await open({ onName: named, text: text.replace('Anna (', 'Person 3 (') })
        expect(root.textContent).toContain('Without a name so far: Person 3.')
        await press('Name them now')
        expect(named).toHaveBeenCalledOnce()
    })

    it('… but not while a more accurate text is on its way: it would not replace a changed one', async () => {
        await open({ canName: false, text: text.replace('Anna (', 'Person 3 (') })
        expect(root.textContent).toContain('Without a name so far: Person 3')
        expect(root.textContent).toContain('You can enter names as soon as the more accurate text is ready.')
        expect([...root.querySelectorAll('button')].map(b => b.textContent.trim())).not.toContain('Name them now')
    })

    it('can be downloaded at once: everybody wants to see the finished document', async () => {
        await open()
        await press('Continue without AI')
        await press('Create Word document')
        const button = [...root.querySelectorAll('button')].find(b => b.textContent.includes('Download'))
        expect(button.getAttribute('href')).toBe('https://cloud/remote.php/dav/files/anna%20huber/Scribe/Minutes%20Budget.docx')
        expect(button.hasAttribute('download')).toBe(true)
        // The browser shows it far away, and says nothing at all to a screen reader
        button.click()
        expect(showSuccess).toHaveBeenCalledExactlyOnceWith('The download has begun')
    })

    it('are named after the title as it stands in them', async () => {
        await open()
        await press('Continue without AI')
        const title = field('Titel')
        title.value = 'Budget für 2027'
        title.dispatchEvent(new Event('input'))
        await flush()
        await press('Create Word document')
        expect(env.axios.post.mock.lastCall[1].name).toBe('Minutes Budget für 2027')
    })

    it.each([['Minutes of the board', 'Minutes of the board'], ['minutes', 'minutes'], ['Minutesman', 'Minutes Minutesman']])('and do not say twice that they are minutes: %s', async (typed, name) => {
        await open()
        await press('Continue without AI')
        const title = field('Titel')
        title.value = typed
        title.dispatchEvent(new Event('input'))
        await flush()
        await press('Create Word document')
        expect(env.axios.post.mock.lastCall[1].name).toBe(name)
    })

    describe('about a recording that carries the day in its title', () => {
        const title = 'Jour fixe, 24. Dez. 2026, 8.30'
        const useTemplate = (...names) => env.axios.get.mockResolvedValue({ data: { templates: [{ id: 'a.docx', name: 'A', placeholders: names.map(name => ({ name, instruction: '' })) }], hasAi: true } })
        beforeEach(() => { document.documentElement.lang = 'de' })
        afterEach(() => { document.documentElement.lang = '' })

        it('do not say it twice, but their file does: otherwise nobody finds the right one among several', async () => {
            useTemplate('Titel', 'Datum')
            await open({ title })
            await press('Continue without AI')
            expect(field('Titel').value).toBe('Jour fixe')
            expect(field('Datum').value).toBe('24.12.2026')
            await press('Create Word document')
            const [, { name, values }] = env.axios.post.mock.lastCall
            expect([name, values.Titel]).toEqual([`Minutes ${title}`, 'Jour fixe'])
        })

        it('follow the template in this', async () => {
            const placeholders = (...names) => names.map(name => ({ name, instruction: '' }))
            env.axios.get.mockResolvedValue({ data: { templates: [{ id: 'a.docx', name: 'A', placeholders: placeholders('Titel', 'Datum') }, { id: 'b.docx', name: 'B', placeholders: placeholders('Titel') }], hasAi: true } })
            await open({ title })
            await press('Continue without AI')
            expect(field('Titel').value).toBe('Jour fixe')
            await press('Use another template')
            app._instance.setupState.templateId = 'b.docx'
            await press('Continue without AI')
            expect(field('Titel').value).toBe(title)
            field('Titel').value = 'Jour fixe zum Umzug'
            field('Titel').dispatchEvent(new Event('input'))
            await press('Use another template')
            app._instance.setupState.templateId = 'a.docx'
            await press('Continue without AI')
            expect(field('Titel').value).toBe('Jour fixe zum Umzug')
        })

        it('keep it if the template has no place for the day', async () => {
            useTemplate('Titel', 'Beschlüsse')
            await open({ title })
            await press('Continue without AI')
            expect(field('Titel').value).toBe(title)
        })
    })

    it('leads back to the AI from there: a blind test person had to guess the way', async () => {
        await open()
        await press('Continue without AI')
        expect(root.textContent).toContain('Without AI, the sections are still empty.')
        await press('Draft with AI')
        expect(draftOf('Beschlüsse')).toEqual(['Lizenzen kündigen'])
        expect(root.textContent).not.toContain('Without AI, the sections are still empty.')
        // Also if the AI has not answered
        app.unmount()
        env.runTextTask = vi.fn(async () => { throw new Error('nobody there') })
        await open()
        await press('Draft with AI')
        expect(root.textContent).toContain('The AI did not deliver a result.')
        env.runTextTask = vi.fn(async () => '### 1 Beschlüsse\n- Lizenzen kündigen\n### 2 Aufgaben\n-')
        await press('Draft with AI')
        expect(draftOf('Beschlüsse')).toEqual(['Lizenzen kündigen'])
        expect(root.textContent).not.toContain('The AI did not deliver a result.')
    })

    it('says it if somebody has pressed the wrong button: an empty draft looks as if the AI had failed', async () => {
        await open()
        await press('Continue without AI')
        expect(root.querySelector('[role=status]').textContent).toBe('Without AI, the sections are still empty.')
    })

    it('every step is said to those who do not see it, and the focus goes along', async () => {
        const status = () => root.querySelector('.minutes > [role=status]').textContent
        await open()
        document.body.append(root)
        expect(status()).toBe('')
        await press('Draft with AI')
        expect(status()).toBe('The draft is ready. Please check everything.')
        expect(document.activeElement).toBe(root.querySelector('.minutes'))
        // Without a name of its own, everything in it would be read out in one go
        expect([document.activeElement.getAttribute('role'), document.activeElement.getAttribute('aria-label')]).toEqual(['group', 'Minutes'])
        await press('Create Word document')
        expect(status()).toBe('The minutes are ready')
        root.remove()
    })

    it('begins at the first thing there is to choose, not at "Close", which comes last', async () => {
        const place = document.body.appendChild(document.createElement('div'))
        const close = place.appendChild(document.createElement('button'))
        root = place.appendChild(document.createElement('div'))
        close.focus()
        app = createApp(MinutesDialog, { file: { fileId: 7 }, title: 'Budget', text })
        app.mount(root)
        const first = document.createElement('input') // as the radio button of the library
        vi.spyOn(root.querySelector('.minutes'), 'querySelector').mockImplementation(selector => selector.includes('input') ? first : null)
        place.append(first)
        await flush()
        await flush()
        expect(document.activeElement).toBe(first)
        place.remove()
    })

    it('keeps the texts if saving fails', async () => {
        env.axios.post = vi.fn(async () => { throw new Error('full') })
        await open()
        await press('Draft with AI')
        await press('Create Word document')
        expect(root.textContent).toContain('could not be saved')
        expect(draftOf('Beschlüsse')).toEqual(['Lizenzen kündigen'])
    })
})

describe('an entry of the overview that may no longer hold', () => {
    const withOverview = 'Fest\n\nScribe - 09.02.2027, 08:30\n\nOverview\n\nDecisions\n\nDas Fest ist am 3. Mai (00:00:05)\n\nEs gibt eine Tombola (00:00:10)\n\nTranscript\n\nAnna (00:00:01 - 00:02:00)\n\nDas Fest ist am 3. Mai. Dann nehmen wir doch den 4. Mai.'
    const quote = { name: 'Anna', at: 60, text: '', around: [{ name: 'Ben', text: 'Und das Fest?' }, { name: 'Anna', text: 'Am 4. Mai hat mein Bruder Geburtstag.', isIt: true }] }
    const party = { note: { kind: 'decision', text: 'Das Fest ist am 3. Mai', person: '', at: 5 }, now: 'Das Fest ist am 4. Mai', at: 60, quote }
    const raffle = { note: { kind: 'decision', text: 'Es gibt eine Tombola', person: '', at: 10 }, now: null, at: 60, quote: { ...quote, text: 'Die Tombola lassen wir weg.' } }
    let settled
    const start = async (changes = [party, raffle]) => { settled = []; await open({ text: withOverview, changes, onRemove: note => settled.push(['remove', note.text]), onCorrect: (note, typed) => settled.push(['correct', note.text, typed.text]), onLeave: note => settled.push(['leave', note.text]) }) }

    it('does not go to the AI as something that is right', async () => {
        await start([party])
        await press('Draft with AI')
        const [prompt] = env.runTextTask.mock.calls[0]
        const checked = prompt.match(/=== Checked notes ===[\s\S]*?=== End/)[0]
        expect(checked).toContain('Es gibt eine Tombola')
        expect(checked).not.toContain('3. Mai')
    })
    it('… and does, as always, if nothing else was said', async () => {
        await start([])
        await press('Draft with AI')
        expect(env.runTextTask.mock.calls[0][0]).toContain('- Das Fest ist am 3. Mai')
    })
    it('has the hint with its quote in the review, and counts among what has to be checked', async () => {
        await start()
        await press('Continue without AI')
        expect(field('Beschlüsse').value).toBe('Das Fest ist am 3. Mai\nEs gibt eine Tombola')
        expect(root.textContent).toContain('Later in the conversation, they may have said: Das Fest ist am 4. Mai')
        expect(root.textContent).toContain('“Die Tombola lassen wir weg.”')
        expect(root.textContent).toContain('2 left to check')
    })
    it('is written once, as it is now, here and in the overview', async () => {
        await start()
        await press('Continue without AI')
        await press('Change …')
        await save()
        expect(field('Beschlüsse').value).toBe('Das Fest ist am 4. Mai\nEs gibt eine Tombola')
        await press('Remove')
        expect(field('Beschlüsse').value).toBe('Das Fest ist am 4. Mai')
        expect(settled).toEqual([['correct', party.note.text, party.now], ['remove', raffle.note.text]])
        expect(root.textContent).not.toContain('left to check')
    })
    const save = async () => { root.querySelector('form.note').dispatchEvent(new Event('submit', { cancelable: true })); await nextTick() }
    it('stands there only once if the new version is an entry as well', async () => {
        settled = []
        await open({ text: withOverview.replace('Es gibt eine Tombola', 'Das Fest ist am 4. Mai'), changes: [party] })
        await press('Continue without AI')
        await press('Change …')
        await save()
        expect(field('Beschlüsse').value).toBe('Das Fest ist am 4. Mai')
    })
    it('stays in the draft if somebody types the old words again: then it is right', async () => {
        await start([party])
        await press('Continue without AI')
        await press('Change …')
        const words = root.querySelector('form.note textarea')
        words.value = party.note.text
        words.dispatchEvent(new Event('input'))
        await save()
        expect(field('Beschlüsse').value).toBe('Das Fest ist am 3. Mai\nEs gibt eine Tombola')
        expect(settled).toEqual([['leave', party.note.text]])
        expect(root.querySelector('form.note')).toBeNull()
        expect(root.textContent).toContain('Checked by you')
    })
    it('opens its form in the review and is written as somebody saves it', async () => {
        await start([party])
        await press('Continue without AI')
        expect(root.textContent).toContain('they may have said: Das Fest ist am 4. Mai')
        expect(root.textContent).not.toContain('Geburtstag')
        await press('Change …')
        const words = () => root.querySelector('form.note textarea')
        expect(words().value).toBe('Das Fest ist am 4. Mai')
        expect(root.textContent).toContain('Until now: Das Fest ist am 3. Mai')
        expect(root.textContent).toContain('Ben: “Und das Fest?”')
        expect(root.textContent.replace(/\s+/g, ' ')).toContain('Anna, 01:00: “Am 4. Mai hat mein Bruder Geburtstag.”')
        expect(root.textContent).toContain('1 left to check')
        await press('Cancel')
        expect(field('Beschlüsse').value).toContain('3. Mai')
        expect(settled).toEqual([])
        await press('Change …')
        words().value = 'Das Fest ist am 4. Mai, ab 15 Uhr'
        words().dispatchEvent(new Event('input'))
        await save()
        expect(field('Beschlüsse').value).toBe('Das Fest ist am 4. Mai, ab 15 Uhr\nEs gibt eine Tombola')
        expect(settled).toEqual([['correct', party.note.text, 'Das Fest ist am 4. Mai, ab 15 Uhr']])
        expect(root.textContent).toContain('Checked by you')
    })
    it('stays if somebody says that it is right', async () => {
        await start([party])
        await press('Continue without AI')
        await press('Leave as it is')
        expect(field('Beschlüsse').value).toContain('3. Mai')
        expect(settled).toEqual([['leave', party.note.text]])
        expect(root.textContent).toContain('Checked by you')
    })
})
