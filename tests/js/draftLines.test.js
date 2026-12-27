import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({
    translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all),
}))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return { NcButton: { render() { return h('button', { type: 'button' }, [this.$slots.icon?.(), this.$slots.default?.()]) } } }
})

import DraftLines from '../../src/components/DraftLines.vue'

const OFFERS = 'Jonas Wolf: Drei Angebote einholen (bis Mittwoch)'
const ADDRESS = 'Miriam Kaya: Adresse an die Druckerei schicken (bis Freitag)'
const LETTER = 'Gerda Lehner: Klienten informieren'
const NEW_NUMBER = '“5” could not be found in the conversation.'
const SAID = {
    [OFFERS]: [{ name: 'Jonas Wolf', at: 47, text: 'Ja, ich hole die drei Angebote bis Mittwoch ein.' }],
    [ADDRESS]: [{ name: 'Thomas Reiter', at: 117, text: 'Miriam schickst du die Adresse an die Druckerei' }, { name: 'Miriam Kaya', at: 3723, text: 'Ja, das mache ich bis Freitag' }],
}

let app
let root
let value
/** What the dialog gets to know */
let marks
let confirmed
let moved

async function open(text, props = {}) {
    value = ref(text)
    marks = []
    moved = []
    confirmed = reactive(new Set())
    root = document.createElement('div')
    document.body.append(root)
    app = createApp({
        render: () => h(DraftLines, {
            modelValue: value.value, 'onUpdate:modelValue': (now) => { value.value = now },
            confirmed, onConfirm: line => confirmed.add(line), onMarks: count => marks.push(count),
            onMove: line => moved.push(line), onMoveBack: line => moved.splice(moved.indexOf(line), 1),
            label: 'Aufgaben', drafted: text, around: () => [], check: (line) => ({ passages: SAID[line] ?? [], isMissing: !SAID[line], warning: '', objection: '' }), ...props,
        }),
    })
    app.mount(root)
    await nextTick()
}
const settle = () => new Promise(resolve => setTimeout(resolve, 0)).then(nextTick)
const fields = () => [...root.querySelectorAll('textarea')]
const texts = () => fields().map(field => field.value)
const belowOf = (i) => fields()[i].closest('li').textContent.replace(/\s+/g, ' ')
/** As the browser does it: the text changes, the cursor stands behind what was typed, then comes the event */
async function type(i, text, cursor = text.length) {
    fields()[i].value = text
    fields()[i].setSelectionRange(cursor, cursor)
    fields()[i].dispatchEvent(new Event('input'))
    await settle()
}
async function press(i, key, cursor = fields()[i].selectionStart) {
    fields()[i].focus()
    fields()[i].setSelectionRange(cursor, cursor)
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    fields()[i].dispatchEvent(event)
    await settle()
    return event
}
const removeButton = (i) => fields()[i].closest('li').querySelector('button')
const buttonOf = (i, label) => [...fields()[i].closest('li').querySelectorAll('button')].find(button => button.textContent.includes(label))
/** What a screen reader says about a line */
const descriptionOf = (i) => (fields()[i].getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean).map(id => root.querySelector(`[id="${id}"]`).textContent).join(' ').replace(/\s+/g, ' ')
const cursor = () => [fields().indexOf(document.activeElement), document.activeElement.selectionStart]

beforeEach(() => open([OFFERS, ADDRESS, LETTER].join('\n')))
afterEach(() => {
    app.unmount()
    root.remove()
})

describe('lines of a draft', () => {
    it('show below each one who has said what about it, and when', () => {
        expect(texts()).toEqual([OFFERS, ADDRESS, LETTER, ''])
        expect(belowOf(0)).toContain('Jonas Wolf, 00:47: “Ja, ich hole die drei Angebote bis Mittwoch ein.”')
        expect(belowOf(1)).toContain('Thomas Reiter, 01:57: “Miriam schickst du die Adresse an die Druckerei” – Miriam Kaya, 01:02:03: “Ja, das mache ich bis Freitag”')
    })

    it('ask for a check where nothing was found', () => {
        expect(belowOf(2)).toContain('Please check: No passage about this could be found. Maybe something was misunderstood, or only said in other words.')
        expect(belowOf(0)).not.toContain('Please check')
    })

    it('… but not once somebody has changed the line, or for what somebody adds: they know what they write', async () => {
        await type(2, 'Gerda Lehner: Klienten anschreiben')
        expect(belowOf(2)).not.toContain('Please check')
        await type(3, 'Blumen bestellen')
        expect(belowOf(3)).not.toContain('Please check')
        // … and there again if it was only a try
        await type(2, LETTER)
        expect(belowOf(2)).toContain('Please check')
    })

    it('ask nobody to check where nothing can be found, as in Chinese', async () => {
        app.unmount()
        await open(LETTER, { check: () => ({ passages: [], isMissing: false, warning: '', objection: '' }) })
        expect(belowOf(0)).not.toContain('Please check')
    })

    it('find the passage for what stands there now', async () => {
        await type(3, OFFERS)
        expect(belowOf(3)).toContain('Ja, ich hole die drei Angebote')
        await type(3, 'Kuchen backen')
        expect(belowOf(3)).not.toContain('Ja, ich hole die drei Angebote')
    })

    it('keep the passage of the AI while somebody corrects a line: that is what they go by', async () => {
        await type(1, 'Miriam Kaya: Adresse an die Druckerei schicken (bis 8. Jänner)')
        expect(belowOf(1)).toContain('Miriam schickst du die Adresse an die Druckerei')
        expect(belowOf(1)).toContain('Ja, das mache ich bis Freitag')
        // … but not below something else
        await type(1, 'Kuchen backen')
        expect(belowOf(1)).not.toContain('Druckerei')
    })

    it('… unless something else was said about what stands there now', async () => {
        const [air, tables] = ['Miriam Kaya: Angebote für die Lüftung einholen', 'Miriam Kaya: Angebote für die Tische einholen']
        const said = { [air]: [{ name: 'Petra Wallner', at: 10, text: 'Die Lüftung muss repariert werden' }], [tables]: [{ name: 'Petra Wallner', at: 90, text: 'Wir brauchen neue Tische' }] }
        app.unmount()
        await open(air, { check: (line) => ({ passages: said[line] ?? [], isMissing: !said[line], warning: '', objection: '' }) })
        await type(0, tables)
        expect(belowOf(0)).toContain('Wir brauchen neue Tische')
        expect(belowOf(0)).not.toContain('Lüftung')
        // Partly the same: then the AI has found more
        said[tables] = [said[air][0]]
        said[air] = [...said[air], { name: 'Miriam Kaya', at: 20, text: 'Ja, das mache ich' }]
        app.unmount()
        await open(air, { check: (line) => ({ passages: said[line] ?? [], isMissing: !said[line], warning: '', objection: '' }) })
        await type(0, tables)
        expect(belowOf(0)).toContain('Ja, das mache ich')
    })

    it('belong to the right line of the AI after the dialog was opened again, also if two are alike', async () => {
        const [anna, ben] = ['Anna Berger: Den Vertrag mit der Baufirma bis Freitag prüfen', 'Ben Kaya: Den Vertrag mit der Baufirma bis Montag prüfen']
        const said = { [anna]: [{ name: 'Anna Berger', at: 10, text: 'Ich prüfe ihn bis Freitag' }], [ben]: [{ name: 'Ben Kaya', at: 20, text: 'Ich prüfe ihn bis Montag' }] }
        app.unmount()
        const corrected = 'Ben Kaya: Den Vertrag mit der Baufirma bis Montag genau prüfen'
        await open([anna, corrected].join('\n'), { drafted: [anna, ben].join('\n'), check: (line) => ({ passages: said[line] ?? [], isMissing: !said[line], warning: '', objection: '' }) })
        expect(belowOf(0)).toContain('Ich prüfe ihn bis Freitag')
        expect(belowOf(1)).toContain('Ich prüfe ihn bis Montag')
        // … and where the first one was removed
        app.unmount()
        await open(corrected, { drafted: [anna, ben].join('\n'), check: (line) => ({ passages: said[line] ?? [], isMissing: !said[line], warning: '', objection: '' }) })
        expect(belowOf(0)).toContain('Ich prüfe ihn bis Montag')
    })

    it('say why they do not fit to what was said, until somebody has corrected them', async () => {
        app.unmount()
        const objection = 'It says “Februar” here, but they said “März”.'
        await open([OFFERS, ADDRESS].join('\n'), { check: (line) => ({ passages: SAID[line] ?? [], warning: '', objection: line === OFFERS ? objection : '' }) })
        expect(belowOf(0)).toContain(`Please check: ${objection}`)
        expect(belowOf(0)).toContain('Ja, ich hole die drei Angebote')
        expect(belowOf(1)).not.toContain('Please check')
        expect(descriptionOf(0)).toContain(objection)
        await type(0, 'Jonas Wolf: Drei Angebote einholen (bis Montag)')
        expect(belowOf(0)).not.toContain('Please check')
    })

    describe('what has to be checked', () => {
        /** jsdom knows no layout */
        const setHeight = (i, height) => Object.defineProperty(fields()[i].closest('li').querySelector('.said__text'), 'offsetHeight', { value: height, configurable: true })
        const roomOf = (i) => fields()[i].closest('li').querySelector('.said__text').style.minHeight

        it('says so when it is done, in the same place: when the lines below moved up, the next click hit the wrong one', async () => {
            setHeight(2, 63)
            await type(2, 'Gerda Lehner: Klienten anschreiben')
            expect(belowOf(2)).toContain('Checked by you')
            expect(roomOf(2)).toBe('63px')
            // … and only where something had to be checked
            await type(0, 'Jonas Wolf: Angebote einholen')
            expect(belowOf(0)).not.toContain('Checked by you')
        })

        it('leaves its place even if nothing stands there any more', async () => {
            app.unmount()
            await open(OFFERS, { check: (line) => ({ passages: [], isMissing: false, warning: line.includes('fünf') ? NEW_NUMBER : '', objection: '' }) })
            await type(1, 'Anna Berger: fünf Kisten kaufen')
            setHeight(1, 31)
            await type(1, 'Anna Berger: Kisten kaufen')
            expect(belowOf(1)).not.toContain('could not be found in the conversation')
            expect(roomOf(1)).toBe('31px')
        })

        it('is done as well if somebody says that the line is right', async () => {
            setHeight(2, 63)
            buttonOf(2, 'Leave as it is').click()
            await settle()
            expect(belowOf(2)).not.toContain('Please check')
            expect(belowOf(2)).toContain('Checked by you')
            expect(roomOf(2)).toBe('63px')
            expect([...confirmed]).toEqual([LETTER])
            // The button is gone, and a text field would open the keyboard of a phone
            expect(document.activeElement.textContent).toContain('Checked by you')
            // … also if somebody only corrects how a name is written
            await type(2, 'Gerda Lehner: Klientinnen informieren')
            expect(belowOf(2)).toContain('Checked by you')
        })

        it('is counted, so that nobody misses one', async () => {
            const last = () => marks.at(-1)
            expect(last()).toBe(1)
            app.unmount()
            await open([LETTER, 'Kuchen backen', OFFERS].join('\n'))
            expect(last()).toBe(2)
            const marked = () => [...root.querySelectorAll('li')].map(row => row.hasAttribute('data-marked'))
            expect(marked()).toEqual([true, true, false, false])
            await type(1, 'Kuchen kaufen')
            expect(last()).toBe(1)
            expect(marked()).toEqual([true, false, false, false])
            removeButton(0).click()
            await settle()
            expect(last()).toBe(0)
            document.activeElement.click() // "Undo"
            await settle()
            expect(last()).toBe(1)
            buttonOf(0, 'Leave as it is').click()
            await settle()
            expect(last()).toBe(0)
        })
    })

    describe('what can be done about it with one click', () => {
        const [proposal, printer] = ['Die Telefonanlage wird umgestellt.', 'Der Drucker wird repariert.']
        const buttonsOf = (i) => [...fields()[i].closest('li').querySelectorAll('.check button')].map(button => button.textContent.trim())
        const removedRow = () => root.querySelector('.draft__removed')
        const pressIn = async (element, label) => {
            [...element.querySelectorAll('button')].find(button => button.textContent.includes(label)).click()
            await settle()
        }
        async function openWith(lines, checks, props = {}) {
            app.unmount()
            await open(lines.join('\n'), { check: line => ({ passages: [{ name: 'Anna', at: 5, text: 'So war das.' }], isMissing: false, warning: '', objection: '', ...checks[line] }), ...props })
        }

        it('put in what was said', async () => {
            await openWith([OFFERS, LETTER], { [OFFERS]: { objection: 'It says “Mittwoch” here, but they said “Freitag”.', fix: { said: 'Freitag', line: OFFERS.replace('Mittwoch', 'Freitag') } } })
            expect(buttonsOf(0)).toEqual(['Put in “Freitag”', 'Leave as it is'])
            buttonOf(0, 'Put in “Freitag”').click()
            await settle()
            expect(value.value).toBe([OFFERS.replace('Mittwoch', 'Freitag'), LETTER].join('\n'))
            expect(belowOf(0)).toContain('Checked by you')
            // Whoever does not see it hears what the line is now. Without a role, the element is silent.
            expect(document.activeElement.getAttribute('role')).toBe('group')
            expect(document.activeElement.getAttribute('aria-label')).toBe(`Checked by you: ${OFFERS.replace('Mittwoch', 'Freitag')}`)
            expect(descriptionOf(0)).not.toContain('bis Freitag')
            document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
            await settle()
            expect(texts()[0]).toBe(OFFERS)
            expect(belowOf(0)).toContain('Please check')
        })

        it('remove what nobody has said', async () => {
            await openWith([OFFERS, LETTER], { [LETTER]: { passages: [], isMissing: true } })
            expect(buttonsOf(1)).toEqual(['Remove', 'Leave as it is'])
            buttonOf(1, 'Remove').click()
            await settle()
            expect(value.value).toBe(OFFERS)
            expect(removedRow().textContent).toContain(`Removed: ${LETTER}`)
        })

        it('… and do not offer to make an open point of something that was probably made up', async () => {
            await openWith([proposal, LETTER], { [LETTER]: { passages: [], isMissing: true } }, { moveTo: 'Offene Punkte' })
            buttonOf(1, 'Remove').click()
            await settle()
            expect(removedRow().textContent).not.toContain('Move to')
        })

        it('… with what comes closest, so that nobody has to look for it in the transcript', async () => {
            const nearest = [{ name: 'Gerda Lehner', at: 90, text: 'Ich ruf die Leute dann an' }]
            const corrected = 'Gerda Lehner: Klienten anrufen und informieren'
            await openWith([OFFERS, LETTER], { [LETTER]: { passages: [], isMissing: true, nearest }, [corrected]: { passages: [], isMissing: true } })
            expect(belowOf(1)).toContain('Please check: No passage fits exactly. This comes closest:')
            expect(belowOf(1)).toContain('Gerda Lehner, 01:30: “Ich ruf die Leute dann an”')
            expect(descriptionOf(1)).toContain('Ich ruf die Leute dann an')
            expect(buttonsOf(1)).toEqual(['Remove', 'Leave as it is'])
            // It stays while somebody corrects the line, and once it is right
            await type(1, corrected)
            expect(belowOf(1)).toContain('Ich ruf die Leute dann an')
            expect(belowOf(1)).not.toContain('This comes closest')
        })

        it('… or what this meeting has not decided: others did, or it was a no', async () => {
            await openWith([proposal], { [proposal]: { objection: 'In the quote, it sounds as if others had decided this before.', isNoDecision: true } }, { moveTo: 'Offene Punkte' })
            expect(buttonsOf(0)).toEqual(['Remove', 'Leave as it is'])
        })

        it('move to the open points what was only a proposal', async () => {
            await openWith([proposal, printer], { [proposal]: { objection: 'In the quote, this rather sounds like a proposal.', isOpen: true } }, { moveTo: 'Offene Punkte', asMoved: line => `${line}?` })
            expect(buttonsOf(0)).toEqual(['Move to “Offene Punkte”', 'Leave as it is'])
            buttonOf(0, 'Move to “Offene Punkte”').click()
            await settle()
            expect(moved).toEqual([proposal])
            expect(value.value).toBe(printer)
            // As it stands there now
            expect(removedRow().textContent).toContain(`Moved to “Offene Punkte”: ${proposal}?`)
            expect(marks.at(-1)).toBe(0)
            expect(document.activeElement.textContent).toContain('Undo')
            document.activeElement.click()
            await settle()
            expect(moved).toEqual([])
            expect(value.value).toBe([proposal, printer].join('\n'))
        })

        it('… and any other line, after it was removed: the marks do not find every proposal', async () => {
            await openWith([proposal, printer], {}, { moveTo: 'Offene Punkte' })
            removeButton(0).click()
            await settle()
            expect(moved).toEqual([])
            await pressIn(removedRow(), 'Move to “Offene Punkte”')
            expect(moved).toEqual([proposal])
            expect(removedRow().textContent).toContain(`Moved to “Offene Punkte”: ${proposal}`)
            expect(document.activeElement.textContent).toContain('Undo')
            // ⌘Z takes back both, one after the other
            document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }))
            await settle()
            expect(moved).toEqual([])
            expect(removedRow().textContent).toContain(`Removed: ${proposal}`)
            document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }))
            await settle()
            expect(texts()).toEqual([proposal, printer, ''])
        })

        it('nothing of it where the template has no section for open points', async () => {
            await openWith([proposal, printer], { [proposal]: { objection: 'In the quote, this rather sounds like a proposal.', isOpen: true } })
            expect(buttonsOf(0)).toEqual(['Leave as it is'])
            removeButton(0).click()
            await settle()
            expect(removedRow().textContent).not.toContain('Move to')
        })

        it('what comes from another section stands at the end, and nothing else changes', async () => {
            removeButton(1).click()
            await settle()
            const before = fields()
            value.value += '\nWird die Telefonanlage umgestellt?'
            await nextTick()
            expect(texts()).toEqual([OFFERS, LETTER, 'Wird die Telefonanlage umgestellt?', ''])
            before.slice(0, 2).forEach((field, i) => expect(fields()[i]).toBe(field))
            expect(removedRow().textContent).toContain(`Removed: ${ADDRESS}`)
            // … and it goes again
            value.value = [OFFERS, LETTER].join('\n')
            await nextTick()
            expect(texts()).toEqual([OFFERS, LETTER, ''])
            expect(removedRow().textContent).toContain(`Removed: ${ADDRESS}`)
        })
    })

    describe('show what was said before and after', () => {
        const around = vi.fn(() => [
            { name: 'Thomas Reiter', at: 40, parts: [{ text: 'Jonas, kannst du Angebote einholen?', isQuote: false }] },
            null,
            { name: 'Jonas Wolf', at: 47, parts: [{ text: 'Moment. ', isQuote: false }, { text: 'Ja, ich hole die drei Angebote bis Mittwoch ein.', isQuote: true }] },
        ])
        const more = (i) => buttonOf(i, 'More of the conversation')
        const context = () => root.querySelector('[role=region]')
        beforeEach(async () => {
            app.unmount()
            await open([OFFERS, LETTER].join('\n'), { around })
        })

        it('without leaving the dialog. The button has a name: three of four did not know that the time was one.', async () => {
            expect(context()).toBeNull()
            expect(more(0).getAttribute('aria-expanded')).toBe('false')
            more(0).click()
            await settle()
            expect(around).toHaveBeenCalledWith(SAID[OFFERS])
            expect(more(0).getAttribute('aria-expanded')).toBe('true')
            expect(context().textContent.replace(/\s+/g, ' ')).toMatch(/Thomas Reiter, 00:40: Jonas, kannst du Angebote einholen\? ?… ?Jonas Wolf, 00:47: Moment\. Ja, ich hole/)
            expect(context().querySelector('mark').textContent).toBe('Ja, ich hole die drei Angebote bis Mittwoch ein.')
            more(0).click()
            await settle()
            expect(context()).toBeNull()
        })

        it('comes into sight: at the lower edge of the dialog, nobody would notice that it is there', async () => {
            const scrolled = vi.fn()
            const original = Element.prototype.scrollIntoView
            Element.prototype.scrollIntoView = function(options) { scrolled(this.getAttribute('role'), options) }
            more(0).click()
            await settle()
            Element.prototype.scrollIntoView = original
            expect(scrolled).toHaveBeenLastCalledWith('region', { block: 'nearest' })
        })

        it('with a name, and as a part of the page: two people got stuck in a box of its own that scrolls', async () => {
            more(0).click()
            await settle()
            expect(context().getAttribute('aria-label')).toBe('What was said before and after')
            expect(context().hasAttribute('tabindex')).toBe(false)
        })

        it('also in a dictation', async () => {
            app.unmount()
            await open('Heizung prüfen', { around, check: () => ({ passages: [{ name: '', at: null, text: 'Bitte die Heizung prüfen lassen.' }], warning: '', objection: '' }) })
            more(0).click()
            await settle()
            expect(context()).not.toBeNull()
        })
    })

    it('come into sight as a whole when the keyboard leads to them: the hint below was cut off', async () => {
        const scrolled = []
        for (const row of root.querySelectorAll('li')) row.scrollIntoView = (options) => scrolled.push([[...root.querySelectorAll('li')].indexOf(row), options.block])
        fields()[2].focus()
        expect(scrolled).toEqual([[2, 'nearest']])
        // … but nothing moves under the mouse
        fields()[0].dispatchEvent(new Event('pointerdown', { bubbles: true }))
        fields()[0].focus()
        expect(scrolled).toHaveLength(1)
    })

    it('mark what nobody has said where it stands', async () => {
        app.unmount()
        await open([OFFERS, LETTER].join('\n'), { check: (line) => ({ passages: SAID[line] ?? [], isMissing: !SAID[line], warning: line === LETTER ? NEW_NUMBER : '', objection: '' }) })
        expect(belowOf(0)).not.toContain('could not be found in the conversation')
        // If nothing fits at all, the number says nothing new
        expect(belowOf(1)).toContain('Please check: No passage about this could be found.')
        expect(belowOf(1)).not.toContain('could not be found in the conversation')
        // … until somebody has corrected something else in this line
        await type(1, 'Gerda Lehner: 5 Klienten informieren')
        expect(belowOf(1)).not.toContain('No passage about this')
        app.unmount()
        await open(OFFERS, { check: () => ({ passages: SAID[OFFERS], isMissing: false, warning: NEW_NUMBER, objection: '' }) })
        expect(belowOf(0)).toContain(`Please check: ${NEW_NUMBER}`)
        // Two reasons for the same mistake are one too many
        app.unmount()
        await open(OFFERS, { check: () => ({ passages: SAID[OFFERS], isMissing: false, warning: NEW_NUMBER, objection: 'It says “Jänner” here, but they said “Februar”.', covers: true }) })
        expect(belowOf(0)).not.toContain(NEW_NUMBER)
    })

    it('tell a screen reader which line it is, and what was said about it', () => {
        expect(fields().map(field => field.getAttribute('aria-label'))).toEqual(['Aufgaben, line 1', 'Aufgaben, line 2', 'Aufgaben, line 3', 'Aufgaben, another line'])
        expect(descriptionOf(0)).toContain('Ja, ich hole die drei Angebote')
        expect(descriptionOf(2)).toContain('No passage about this could be found')
        // The buttons are not a part of it
        expect(descriptionOf(2)).not.toContain('Leave as it is')
        expect(descriptionOf(0)).not.toContain('More of the conversation')
        expect(removeButton(1).getAttribute('aria-label')).toBe(`Remove: ${ADDRESS}`)
    })

    describe('behave like one text field', () => {
        it('Enter begins a new line', async () => {
            await type(0, `${OFFERS}\n`)
            expect(texts()).toEqual([OFFERS, '', ADDRESS, LETTER, ''])
            expect(cursor()).toEqual([1, 0])
            // It does not count until something stands there
            expect(value.value).toBe([OFFERS, ADDRESS, LETTER].join('\n'))
            await type(1, 'Anna Berger: Kisten kaufen')
            expect(value.value).toBe([OFFERS, 'Anna Berger: Kisten kaufen', ADDRESS, LETTER].join('\n'))
        })

        it('Enter in the middle makes two lines of one', async () => {
            await type(1, 'Miriam Kaya: Adresse\nan die Druckerei', 21)
            expect(texts().slice(1, 3)).toEqual(['Miriam Kaya: Adresse', 'an die Druckerei'])
            expect(cursor()).toEqual([2, 0])
        })

        it('Enter in front of a line leaves it as the AI has written it', async () => {
            await type(2, `\n${LETTER}`, 1)
            expect(texts()).toEqual([OFFERS, ADDRESS, '', LETTER, ''])
            expect(belowOf(3)).toContain('Please check: No passage about this could be found.')
            expect(belowOf(2)).not.toContain('Please check')
        })

        describe('can be undone', () => {
            const undo = async (i, options = {}) => {
                const target = i === null ? document.activeElement : fields()[i]
                target.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true, ...options }))
                await settle()
            }

            it('Enter, joining and pasting, as in any text field', async () => {
                await type(1, 'Miriam Kaya: Adresse\nan die Druckerei', 21)
                await undo(2)
                expect(texts()).toEqual([OFFERS, ADDRESS, LETTER, ''])
                expect(cursor()).toEqual([1, 20])

                await press(1, 'Backspace', 0)
                expect(texts()).toEqual([OFFERS + ADDRESS, LETTER, ''])
                await undo(0)
                expect(texts()).toEqual([OFFERS, ADDRESS, LETTER, ''])
                expect(cursor()).toEqual([1, 0])
                expect(value.value).toBe([OFFERS, ADDRESS, LETTER].join('\n'))

                await type(3, 'Kisten kaufen\nSchlüssel abgeben')
                await type(1, 'etwas Falsches')
                await undo(4)
                expect(texts()).toEqual([OFFERS, ADDRESS, LETTER, ''])
            })

            it('several steps, one after the other', async () => {
                await type(0, `${OFFERS}\n`)
                await type(1, 'Kisten\nkaufen')
                expect(texts()).toEqual([OFFERS, 'Kisten', 'kaufen', ADDRESS, LETTER, ''])
                await undo(2)
                expect(texts()).toEqual([OFFERS, '', ADDRESS, LETTER, ''])
                await undo(1)
                expect(texts()).toEqual([OFFERS, ADDRESS, LETTER, ''])
                await undo(0)
                expect(texts()).toEqual([OFFERS, ADDRESS, LETTER, ''])
            })

            it('but the browser goes first: it knows what was typed', async () => {
                await type(0, `${OFFERS}\n`)
                await type(1, 'Kisten kaufen')
                fields()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }))
                fields()[1].value = 'Kisten'
                fields()[1].dispatchEvent(new Event('input'))
                await settle()
                expect(texts()).toEqual([OFFERS, 'Kisten', ADDRESS, LETTER, ''])
            })

            it('and removing a line as well, not only with the button', async () => {
                removeButton(1).click()
                await settle()
                await undo(null)
                expect(texts()).toEqual([OFFERS, ADDRESS, LETTER, ''])
                // Redo is something else
                await type(0, `${OFFERS}\n`)
                await undo(1, { shiftKey: true })
                expect(texts()).toEqual([OFFERS, '', ADDRESS, LETTER, ''])
            })
        })

        it('Enter where nothing stands does nothing, otherwise empty lines pile up at the end', async () => {
            await type(3, '\n')
            expect(texts()).toEqual([OFFERS, ADDRESS, LETTER, ''])
            // … and there is nothing to undo either
            await type(0, `${OFFERS}\n`)
            await type(1, '\n')
            fields()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true }))
            await settle()
            expect(texts()).toEqual([OFFERS, ADDRESS, LETTER, ''])
        })

        it('Enter behind the last line leads to the empty one that is there already', async () => {
            await type(2, `${LETTER}\n`)
            expect(texts()).toEqual([OFFERS, ADDRESS, LETTER, ''])
            expect(cursor()).toEqual([3, 0])
        })

        it('several lines can be pasted at once', async () => {
            await type(3, 'Kisten kaufen\nSchlüssel abgeben')
            expect(texts()).toEqual([OFFERS, ADDRESS, LETTER, 'Kisten kaufen', 'Schlüssel abgeben', ''])
            expect(cursor()).toEqual([4, 'Schlüssel abgeben'.length])
            // Copied from a list, with a line break at the end
            await type(5, 'Räume putzen\n')
            expect(texts().slice(4)).toEqual(['Schlüssel abgeben', 'Räume putzen', ''])
            expect(cursor()).toEqual([6, 0])
        })

        it('Backspace at the beginning joins a line with the one before', async () => {
            expect((await press(1, 'Backspace', 0)).defaultPrevented).toBe(true)
            expect(texts()).toEqual([OFFERS + ADDRESS, LETTER, ''])
            expect(cursor()).toEqual([0, OFFERS.length])
            // Everywhere else it is what the browser does
            expect((await press(1, 'Backspace', 3)).defaultPrevented).toBe(false)
            expect((await press(0, 'Backspace', 0)).defaultPrevented).toBe(false)
        })

        it('… also from the empty line at the end, which stays', async () => {
            await press(3, 'Backspace', 0)
            expect(texts()).toEqual([OFFERS, ADDRESS, LETTER, ''])
            expect(cursor()).toEqual([2, LETTER.length])
        })

        it('the arrow keys lead to the next line, once the cursor cannot go further in this one', async () => {
            await press(0, 'ArrowDown', 5)
            expect(cursor()).toEqual([1, 0])
            await press(1, 'ArrowUp', 0)
            expect(cursor()).toEqual([0, OFFERS.length])
            await press(0, 'ArrowUp', 0)
            expect(cursor()).toEqual([0, 0])
            // The line has another row: the browser has moved the cursor
            fields()[1].focus()
            fields()[1].setSelectionRange(2, 2)
            fields()[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
            fields()[1].setSelectionRange(9, 9)
            await settle()
            expect(cursor()).toEqual([1, 9])
        })

        it('… but not while somebody chooses a character with them, as in Japanese', async () => {
            fields()[0].focus()
            fields()[0].setSelectionRange(5, 5)
            fields()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, isComposing: true }))
            await settle()
            expect(cursor()).toEqual([0, 5])
            fields()[1].focus()
            fields()[1].setSelectionRange(0, 0)
            const event = new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true, isComposing: true })
            fields()[1].dispatchEvent(event)
            expect(event.defaultPrevented).toBe(false)
        })

        it('there is always room for another one at the end', async () => {
            await type(3, 'K')
            expect(texts()).toEqual([OFFERS, ADDRESS, LETTER, 'K', ''])
            expect(value.value).toBe([OFFERS, ADDRESS, LETTER, 'K'].join('\n'))
        })
    })

    describe('can be removed', () => {
        it('with one click, and stay away from the document', async () => {
            removeButton(1).click()
            await settle()
            expect(value.value).toBe([OFFERS, LETTER].join('\n'))
            expect(root.textContent).toContain(`Removed: ${ADDRESS}`)
            expect(fields().map(field => field.getAttribute('aria-label'))).toEqual(['Aufgaben, line 1', 'Aufgaben, line 2', 'Aufgaben, another line'])
        })

        it('a narrow line stays in their place: five people wondered about a large empty space', async () => {
            const row = fields()[1].closest('li')
            removeButton(1).click()
            await settle()
            expect([...root.querySelectorAll('li')].indexOf(row)).toBe(1)
            expect(row.style.minHeight).toBe('')
            // … also while somebody goes on elsewhere
            await type(0, 'Jonas Wolf: Angebote einholen')
            removeButton(1).click()
            await settle()
            expect([...root.querySelectorAll('li')].indexOf(row)).toBe(1)
            expect(root.textContent).toContain(`Removed: ${ADDRESS}`)
            expect(root.textContent).toContain(`Removed: ${LETTER}`)
        })

        it('and come back with one click, where they stood', async () => {
            removeButton(1).click()
            await settle()
            const undo = document.activeElement
            expect(undo.textContent).toContain('Undo')
            expect(root.querySelector(`[id="${undo.getAttribute('aria-describedby')}"]`).textContent).toContain(ADDRESS)
            undo.click()
            await settle()
            expect(value.value).toBe([OFFERS, ADDRESS, LETTER].join('\n'))
            expect(cursor()).toEqual([1, ADDRESS.length])
        })

        it('the cursor goes past them', async () => {
            removeButton(1).click()
            await settle()
            await press(1, 'Backspace', 0)
            expect(texts()).toEqual([OFFERS + LETTER, ''])
        })
    })

    it('keep their elements while somebody types, and are read anew if the text comes from elsewhere', async () => {
        const before = fields()
        await type(0, 'Jonas Wolf: Angebote einholen')
        expect(fields()).toEqual(before)
        value.value = 'Etwas anderes'
        await nextTick()
        expect(texts()).toEqual(['Etwas anderes', ''])
    })

    it('show only what was said if nobody knows who and when, as in a dictation', async () => {
        app.unmount()
        await open('Heizung prüfen', { check: () => ({ passages: [{ name: '', at: null, text: 'Bitte die Heizung prüfen lassen.' }], warning: '', objection: '' }) })
        expect(belowOf(0)).toContain('“Bitte die Heizung prüfen lassen.”')
        expect(belowOf(0)).not.toContain(':')
    })
})
