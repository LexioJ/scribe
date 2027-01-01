import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, reactive, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return {
        NcButton: { render() { return h('button', { type: 'button' }, this.$slots.default?.()) } },
        NcAvatar: { props: ['user'], render() { return h('i') } },
        NcPopover: { props: ['shown'], emits: ['update:shown', 'afterShow'], render() { return h('div', [this.$slots.trigger(), this.shown ? this.$slots.default() : null]) } },
    }
})
vi.mock('../../src/utils/bringUp.js', () => ({ bringUp: vi.fn() }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showSuccess: vi.fn(), showUndo: vi.fn() }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'me', displayName: 'Mia Ich' }) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path) => path }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => fallback }))
vi.mock('@nextcloud/axios', () => ({ default: { post: vi.fn(async () => ({ data: { contacts: [] } })) } }))

import { showError, showSuccess, showUndo } from '@nextcloud/dialogs'
import { bringUp } from '../../src/utils/bringUp.js'
import { announcement } from '../../src/utils/announce.js'
import SectionPerson from '../../src/components/SectionPerson.vue'
import { appendSection, assignPerson, listCuts, listSections, splitSection } from '../../src/utils/transcriptDocument.js'
import { createFakeTiptap } from './fakeTiptap.js'

const TALK = [['Anna', 0, 9, 'Guten Morgen.'], ['Ben', 11, 20, 'Hallo zusammen.'], ['Anna', 40, 50, 'Das sollte reichen.'], ['Person 3', 60, 70, 'Bis Freitag.']]
let app
let root
let page // what the editor shows: a paragraph with the name and the times for each section
let editor
let component
let cursor // the section with the cursor
const takeBack = vi.fn(() => true)
const done = vi.fn()

async function show(props = {}, playback = null) {
    editor = createFakeTiptap()
    TALK.forEach(([name, startTime, endTime, text]) => appendSection(editor, { startTime, endTime, text }, name))
    page = document.body.appendChild(document.createElement('div'))
    page.innerHTML = TALK.map(([name, , , text]) => `<p><strong>${name}</strong> <em>(…)</em></p><p>${text}</p>`).join('')
    for (const element of page.children) Object.assign(element, { scrollIntoView: vi.fn(), animate: vi.fn() })
    root = document.body.appendChild(document.createElement('div'))
    app = createApp({ render: () => h(SectionPerson, {
        ref: (instance) => { component = instance },
        document: page,
        getSections: () => listSections(editor),
        getElement: ({ start }) => page.children[TALK.findIndex(([, from]) => from === start) * 2],
        getCurrent: () => cursor,
        getCuts: (section) => listCuts(editor, section),
        namePerson: (key, person, only) => { only?.rest ? splitSection(editor, person, only) : assignPerson(editor, key, person, only); return takeBack },
        onDone: done,
        ...props,
    }) })
    if (playback) app.provide('scribePlayback', playback)
    app.mount(root)
    await nextTick()
}
/** Somebody puts the cursor into the text */
const goInto = (index) => { cursor = index; page.children[index * 2 + 1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true })) }
const names = () => listSections(editor).map(({ name }) => name)
const clickName = async (index) => { page.querySelectorAll('strong')[index].dispatchEvent(new MouseEvent('click', { bubbles: true })); await nextTick(); await nextTick() }
const flat = element => element.textContent.replace(/\s+/g, ' ').trim()
/** Without the initials in front */
const labelOf = b => flat(b.querySelector(':scope > span:last-child') ?? b)
const button = label => [...root.querySelectorAll('button')].find(b => labelOf(b) === label)
const choose = async (label) => { button(label).click(); await nextTick(); await nextTick() }
const scope = async (words) => { [...root.querySelectorAll('fieldset label')].find(l => flat(l).startsWith(words)).querySelector('input').click(); await nextTick() }

beforeEach(async () => {
    vi.clearAllMocks()
    cursor = -1
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    await show()
})
afterEach(() => {
    app.unmount()
    root.remove()
    page.remove()
    vi.unstubAllGlobals()
})

it('the cursor stands in the field for the name, not on the choice above it: a typed name went nowhere', async () => {
    goInto(0)
    component.open()
    await nextTick()
    // As the popover does, and nothing else tells: with less motion there is no "after-show"
    const choice = root.querySelector('input[type=radio]')
    choice.focus()
    await new Promise(resolve => setTimeout(resolve))
    expect(document.activeElement.matches('.person-form input:not([type=radio])')).toBe(true)
    // Afterwards everybody can go to the choice
    choice.focus()
    await new Promise(resolve => setTimeout(resolve))
    expect(document.activeElement).toBe(choice)
})

it('two equal sentences can be told apart by what comes after them', async () => {
    app.unmount()
    TALK.push(['Gerda', 80, 90, 'Bis morgen! Danke euch. Auf Wiedersehen! Tschüss! Auf Wiedersehen! Ciao.'])
    try {
        await show()
        await clickName(TALK.length - 1)
        expect([...root.querySelectorAll('option')].map(flat)).toEqual(['Danke euch.', 'Auf Wiedersehen! Tschüss!', 'Tschüss!', 'Auf Wiedersehen! Ciao.', 'Ciao.'])
    } finally {
        TALK.pop()
    }
})

it('offers everybody who was entered beforehand as well, although nobody has heard them yet', async () => {
    app.unmount()
    const [[first]] = TALK
    await show({ known: [{ name: 'Miriam Kaya', userId: 'miriam' }, { name: first, userId: 'first' }] })
    const offered = () => [...root.querySelectorAll('.person-form section:first-child li button')].map(labelOf)
    const index = names().findIndex(name => name !== first)
    await clickName(index)
    expect(offered()[0]).toBe('Miriam Kaya')
    // Nobody stands there twice
    expect(offered().filter(name => name === first)).toHaveLength(1)
    await choose('Miriam Kaya')
    expect(names()[index]).toBe('Miriam Kaya')
})

describe('a sentence stands under the wrong name', () => {
    it('one click on the name, one on the right person', async () => {
        await clickName(2)
        expect(flat(root)).toContain('Who said this?')
        expect(flat(root)).toContain('Das sollte reichen.')
        await choose('Ben')
        expect(names()).toEqual(['Anna', 'Ben', 'Ben', 'Person 3'])
        expect(root.querySelector('form')).toBeNull()
        expect(showUndo).toHaveBeenCalledExactlyOnceWith('This was said by Ben now', expect.any(Function))
        showUndo.mock.lastCall[1]()
        expect(takeBack).toHaveBeenCalledOnce()
    })

    it('the people of the transcript are offered first, but not the one it is not', async () => {
        await clickName(0)
        const [present] = root.querySelectorAll('.person-form ul')
        expect([...present.querySelectorAll('button')].map(labelOf)).toEqual(['Ben', 'Person 3'])
    })

    it('or somebody new', async () => {
        await clickName(1)
        const input = root.querySelector('.person-form input[type=text]')
        input.value = 'Jonas Wolf'
        input.dispatchEvent(new Event('input'))
        root.querySelector('.person-form').dispatchEvent(new Event('submit', { cancelable: true }))
        await nextTick()
        expect(names()).toEqual(['Anna', 'Jonas Wolf', 'Anna', 'Person 3'])
    })

    it('or everything of this voice, which is what people mean who enter a name for “Person 3”', async () => {
        await clickName(0)
        expect(root.querySelector('fieldset input:checked').parentElement.textContent).toContain('Only here')
        await scope('Everywhere')
        await choose('Ben')
        expect(names()).toEqual(['Ben', 'Ben', 'Person 3'])
        await clickName(3)
        expect(root.querySelector('fieldset')).toBeNull() // only one section, no question
    })

    it('a voice without a name is named everywhere, unless somebody says otherwise', async () => {
        appendSection(editor, { startTime: 80, endTime: 90, text: 'Noch etwas.' }, 'Person 3')
        await clickName(3)
        expect(root.querySelector('fieldset input:checked').parentElement.textContent).toContain('Everywhere')
        await choose('Ben')
        expect(names()).toEqual(['Anna', 'Ben', 'Anna', 'Ben', 'Ben'])
    })

    it('the cursor does not go into the name: Text would offer its own list of people there, beside the form', async () => {
        const press = (element) => { const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true }); element.dispatchEvent(event); return event.defaultPrevented }
        expect(press(page.querySelector('strong'))).toBe(true)
        // There people want to write
        expect(press(page.querySelector('em'))).toBe(false)
        expect(press(page.children[1])).toBe(false)
        app.unmount()
        await show({ canName: false })
        expect(press(page.querySelector('strong'))).toBe(false)
    })

    it('tells for how long the text has to hold still: until a moment after the form, because most people correct more than one name', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        expect(component.isInUse()).toBe(false)
        await clickName(0)
        vi.setSystemTime(Date.now() + 60_000)
        expect(component.isInUse()).toBe(true)
        await choose('Ben')
        expect(component.isInUse()).toBe(true)
        vi.setSystemTime(Date.now() + 5000)
        expect(component.isInUse()).toBe(false)
        vi.useRealTimers()
    })

    it('nothing opens for the times or for what was said: people want to write there', async () => {
        for (const element of [page.querySelector('em'), page.children[0], page.children[1]]) {
            element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
            await nextTick()
            expect(root.querySelector('form')).toBeNull()
        }
    })

    it('nor while the more accurate text is on its way, which would not replace a changed one', async () => {
        app.unmount()
        root.remove()
        page.remove()
        await show({ canName: false })
        await clickName(0)
        expect(root.querySelector('form')).toBeNull()
    })

    it('offers no way back while the text goes on growing, it would not work: another click does the same', async () => {
        app.unmount()
        root.remove()
        page.remove()
        await show({ canUndo: false })
        await clickName(2)
        await choose('Ben')
        expect(showUndo).not.toHaveBeenCalled()
        expect(showSuccess).toHaveBeenCalledExactlyOnceWith('This was said by Ben now')
    })

    it('says so if the text could not be changed', async () => {
        app.unmount()
        root.remove()
        page.remove()
        await show({ namePerson: () => null })
        await clickName(0)
        await choose('Ben')
        expect(showError).toHaveBeenCalledOnce()
    })
})

describe('two people stand in one section', () => {
    const BOTH = 'Den Drucker nehme ich. Den geben wir zurück, und zwar gleich am Montag, bevor die Leasingfirma noch einmal eine Rechnung schickt. Anna, sagst du es der Firma?'
    beforeEach(async () => {
        TALK[1][3] = BOTH
        app.unmount()
        root.remove()
        page.remove()
        await show()
    })
    afterEach(() => { TALK[1][3] = 'Hallo zusammen.' })
    const chosenScope = () => root.querySelector('fieldset input:checked').value

    it('a click on the name offers every sentence from which on it can have been somebody else', async () => {
        await clickName(1)
        expect(chosenScope()).toBe('here')
        const select = root.querySelector('select')
        expect([...select.options].map(flat)).toEqual(['Den geben wir zurück, und zwar gleich am Montag, bevor die …', 'Anna, sagst du es der Firma?'])
        select.value = select.options[1].value
        select.dispatchEvent(new Event('change'))
        await nextTick()
        expect(chosenScope()).toBe('rest') // nobody has to press the button in front of it as well
        expect(flat(root.querySelector('.section-person__quote'))).toBe('Anna, sagst du es der Firma?') // only this gets another name
        await choose('Anna')
        expect(names()).toEqual(['Anna', 'Ben', 'Anna', 'Person 3'].toSpliced(2, 0, 'Anna'))
        expect(listSections(editor)[1].text).toBe('Den Drucker nehme ich. Den geben wir zurück, und zwar gleich am Montag, bevor die Leasingfirma noch einmal eine Rechnung schickt.')
    })

    it('the form stays as high as it was: with a shorter quotation the names moved, and somebody hit the wrong one', async () => {
        await clickName(1)
        const quote = root.querySelector('.section-person__quote')
        expect(quote.style.minHeight).toBe('')
        Object.defineProperty(quote, 'offsetHeight', { value: 66 })
        const select = root.querySelector('select')
        select.value = select.options[1].value
        select.dispatchEvent(new Event('change'))
        await nextTick()
        expect(quote.style.minHeight).toBe('66px')
        // The next form begins anew
        await choose('Cancel')
        await clickName(0)
        expect(root.querySelector('.section-person__quote').style.minHeight).toBe('')
    })

    it('with only one such sentence there is nothing to choose from', async () => {
        TALK[1][3] = 'Das passt für mich. Einverstanden.'
        app.unmount()
        root.remove()
        page.remove()
        await show()
        await clickName(1)
        expect(root.querySelector('select')).toBeNull()
        await scope('From “Einverstanden.” on')
        await choose('Anna')
        expect(listSections(editor).map(({ name, text }) => [name, text]).slice(1, 3)).toEqual([['Ben', 'Das passt für mich.'], ['Anna', 'Einverstanden.']])
    })
})

describe('names are missing for the minutes', () => {
    it('it leads only to the voices without a name, once for each, and says when all of them have one', async () => {
        TALK.push(['Person 7', 80, 90, 'Ich auch.'], ['Person 3', 100, 110, 'Danke.'])
        app.unmount()
        root.remove()
        page.remove()
        await show()
        component.openUnnamed()
        await nextTick()
        expect(flat(root)).toContain('Bis Freitag.')
        await choose('Ben')
        expect(names()).toEqual(['Anna', 'Ben', 'Anna', 'Ben', 'Person 7', 'Ben'])
        expect(done).not.toHaveBeenCalled()
        expect(flat(root)).toContain('Ich auch.')
        await choose('Anna')
        expect(root.querySelector('form')).toBeNull()
        expect(done).toHaveBeenCalledOnce()
        TALK.splice(-2)
    })

    it('… but not if somebody stops before', async () => {
        component.openUnnamed()
        await nextTick()
        await choose('Cancel')
        expect(done).not.toHaveBeenCalled()
    })
})

describe('without a mouse', () => {
    it('it opens for the section with the cursor', async () => {
        goInto(1)
        component.open()
        await nextTick()
        expect(flat(root)).toContain('Hallo zusammen.')
    })

    it('two people stand in one section: the sentence with the cursor is proposed', async () => {
        app.unmount()
        root.remove()
        page.remove()
        await show({ getCuts: ({ name }) => name === 'Ben' ? [{ rest: 'Ich habe die Zahlen. Los!', isAtCursor: false }, { rest: 'Los!', isAtCursor: true }] : [] })
        goInto(1)
        component.open()
        await nextTick()
        expect(root.querySelector('fieldset input:checked').value).toBe('here')
        expect(root.querySelector('select').selectedOptions[0].textContent.trim()).toBe('Los!')
    })

    it('two people with the very same name: both can be chosen, and one sees which is which', async () => {
        app.unmount()
        root.remove()
        page.remove()
        await show({ known: [{ name: 'Anna', userId: 'anna' }, { name: 'Anna', userId: 'anna2' }, { name: 'Ben', userId: null }] })
        const offered = () => [...root.querySelectorAll('.person-form section:first-child li button')].map(labelOf)
        await clickName(0)
        expect(offered()).toEqual(['Anna anna', 'Anna anna2', 'Ben', 'Person 3'])
        await choose('Anna anna2')
        expect(listSections(editor).map(({ userId }) => userId)).toEqual(['anna2', null, null, null])
    })

    it('a name for everything says which section was clicked', async () => {
        const namePerson = vi.fn(() => takeBack)
        app.unmount()
        root.remove()
        page.remove()
        await show({ namePerson })
        await clickName(2)
        await scope('Everywhere')
        await choose('Ben')
        expect(namePerson).toHaveBeenCalledWith('name:Anna', expect.objectContaining({ name: 'Ben' }), null, expect.objectContaining({ start: 40, end: 50 }))
    })

    it('the names stay in their place from section to section, and the right one can be confirmed: otherwise the next click hits somebody else', async () => {
        const offered = () => [...root.querySelectorAll('.person-form section:first-child li button')].map(labelOf)
        goInto(0)
        component.open()
        await nextTick()
        await nextTick()
        expect(offered()).toEqual(['Anna stands here now', 'Ben', 'Person 3'])
        await choose('Anna stands here now')
        expect(names()).toEqual(['Anna', 'Ben', 'Anna', 'Person 3'])
        expect(showUndo).not.toHaveBeenCalled()
        expect(offered()).toEqual(['Anna', 'Ben stands here now', 'Person 3'])
        await choose('Person 3')
        expect(names()).toEqual(['Anna', 'Person 3', 'Anna', 'Person 3'])
        // Also somebody who stands nowhere any more
        expect(offered()).toEqual(['Anna stands here now', 'Ben', 'Person 3'])
        expect(root.querySelector('.section-person--steady')).toBeTruthy()
        // Whoever clicks a single name begins anew
        await choose('Done')
        await clickName(0)
        expect(offered()).toEqual(['Person 3'])
        expect(root.querySelector('.section-person--steady')).toBeNull()
    })

    it('… or for the first voice without a name, because that is what most people come for', async () => {
        TALK.push(['Ben', 80, 90, 'Und Schluss.'])
        app.unmount()
        root.remove()
        page.remove()
        await show()
        TALK.pop()
        cursor = 4 // Text puts it at the end of every document, and nobody has been there
        component.open()
        await nextTick()
        expect(flat(root)).toContain('Bis Freitag.')
        await choose('Previous')
        expect(flat(root)).toContain('Das sollte reichen.')
    })

    it('… or for the first one if everybody has a name', async () => {
        assignPerson(editor, 'name:Person 3', { name: 'Gerda', userId: null })
        component.open()
        await nextTick()
        expect(flat(root)).toContain('1 of 4')
    })

    it('the section in question is marked as long as the form is open, also while somebody types the name', async () => {
        const cancelled = []
        for (const element of page.children) element.animate = vi.fn(() => ({ cancel: () => cancelled.push(element.textContent) }))
        component.open()
        await nextTick()
        expect(page.children[6].animate).toHaveBeenCalledOnce()
        root.querySelector('.person-form input').dispatchEvent(new KeyboardEvent('keydown', { key: 'G', bubbles: true }))
        expect(cancelled).toEqual([])
        await choose('Cancel')
        expect(cancelled).toHaveLength(2)
    })

    it('whoever clicks another name meanwhile takes the mark away as well: it stayed for ever', async () => {
        const marked = new Set()
        for (const element of page.children) element.animate = vi.fn(() => { marked.add(element.textContent); return { cancel: () => marked.delete(element.textContent) } })
        component.open()
        await nextTick()
        expect(marked.size).toBe(2)
        await clickName(0)
        expect(flat(root)).toContain('Guten Morgen.')
        expect([...marked]).toEqual([])
    })

    it.each(['Tab', 'Shift', 'Escape'])('whoever only passes the text has not been there: %s', async (key) => {
        cursor = 2
        page.dispatchEvent(new KeyboardEvent('keydown', { key }))
        component.open()
        await nextTick()
        expect(flat(root)).toContain('Bis Freitag.')
    })

    it('the cursor says nothing any more after the text was opened anew, for example the more accurate one', async () => {
        app.unmount()
        root.remove()
        page.remove()
        const state = reactive({ isAway: false })
        await show(state)
        goInto(0)
        state.isAway = true
        await nextTick()
        state.isAway = false
        cursor = 2
        await nextTick()
        component.open()
        await nextTick()
        expect(flat(root)).toContain('Bis Freitag.')
        await choose('Cancel')
        // … until somebody goes there again
        goInto(1)
        component.open()
        await nextTick()
        expect(flat(root)).toContain('Hallo zusammen.')
    })

    it('leads from one to the next, to go through all of them', async () => {
        goInto(0)
        component.open()
        await nextTick()
        expect(flat(root)).toContain('Guten Morgen.')
        expect(flat(root)).toContain('1 of 4')
        await choose('Next')
        expect(flat(root)).toContain('Hallo zusammen.')
        // At once: the form is put beside it
        expect(bringUp.mock.lastCall).toEqual([page.children[2], expect.any(Number), { isAtOnce: true }])
        await choose('Anna')
        expect(names()).toEqual(['Anna', 'Anna', 'Anna', 'Person 3']) // nothing else has moved
        // Whoever goes through all of them goes on with the next one
        expect(flat(root)).toContain('Das sollte reichen.')
        await choose('Next')
        expect(flat(root)).toContain('4 of 4')
        expect(button('Next')).toBeUndefined()
        await choose('Anna')
        expect(root.querySelector('form')).toBeNull()
    })
})

describe('whoever has come for the missing names', () => {
    const LENGTH = TALK.length
    afterEach(() => { TALK.length = LENGTH })
    const begin = async (...more) => {
        TALK.push(...more)
        app.unmount(); root.remove(); page.remove()
        await show()
        component.open()
        await nextTick()
    }
    it('is led to the next voice without one, also further up, and never to somebody who has a name', async () => {
        await begin(['Ben', 80, 90, 'Und Schluss.'], ['Person 7', 100, 110, 'Ich auch.'])
        expect(flat(root)).toContain('Bis Freitag.')
        expect([Boolean(button('Cancel')), Boolean(button('Done'))]).toEqual([true, false])
        await choose('Next')
        await choose('Next')
        expect(flat(root)).toContain('Ich auch.')
        await choose('Anna')
        expect(flat(root)).toContain('Bis Freitag.')
        // Something was applied: "Cancel" sounded as if it would be lost
        expect([Boolean(button('Cancel')), Boolean(button('Done'))]).toEqual([false, true])
    })
    it('a name that is only typed is not done: the button says so', async () => {
        await begin(['Person 7', 100, 110, 'Ich auch.'])
        await choose('Anna')
        const field = root.querySelector('input:not([type=radio])')
        field.value = 'Klara'
        field.dispatchEvent(new Event('input'))
        await nextTick()
        expect([Boolean(button('Cancel')), Boolean(button('Done'))]).toEqual([true, false])
        field.value = ''
        field.dispatchEvent(new Event('input'))
        await nextTick()
        expect(Boolean(button('Done'))).toBe(true)
    })
    it('is done after the last one, and hears so', async () => {
        await begin(['Ben', 80, 90, 'Und Schluss.'])
        await choose('Ben')
        expect([root.querySelector('form'), flat(root).includes('All voices have a name now.'), announcement.value]).toEqual([null, true, 'All voices have a name now.'])
        await nextTick()
        expect(document.activeElement).toBe(button('Done'))
        await choose('Done')
        expect(root.querySelector('.section-person')).toBeNull()
        expect(names()).toEqual(['Anna', 'Ben', 'Anna', 'Ben', 'Ben'])
        expect(done).not.toHaveBeenCalled()
    })
    it('can go on to all the others from there', async () => {
        await begin()
        await choose('Anna')
        await choose('Check the other names')
        expect(flat(root)).toContain('1 of 4')
        await choose('Anna stands here now')
        expect(flat(root)).toContain('2 of 4')
        await choose('Done')
        expect(root.querySelector('.section-person')).toBeNull()
    })
    it('where to change the name is one stop for Tab, and the arrow keys choose there', async () => {
        await begin(['Person 3', 80, 90, 'Und Schluss.'])
        const choices = [...root.querySelectorAll('fieldset input[type=radio]')]
        expect(new Set(choices.map(({ name }) => name)).size).toBe(1)
        expect(choices[0].name).not.toBe('')
        choices[0].focus()
        const event = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })
        choices[0].dispatchEvent(event)
        expect([event.defaultPrevented, document.activeElement]).toEqual([false, choices[0]])
    })
    it('names only this section: the rest of the voice still has none', async () => {
        await begin(['Person 3', 80, 90, 'Und Schluss.'])
        await scope('Only here')
        await choose('Ben')
        expect(flat(root)).toContain('Und Schluss.')
    })
})

describe('"That\'s me" in the form at a name', () => {
    const me = () => root.querySelector('.person-form__me')
    it('names the voice everywhere, as a choice from the list does', async () => {
        await clickName(3)
        expect(me().getAttribute('aria-label')).toBe("That's me: Person 3")
        me().click()
        await nextTick()
        expect(listSections(editor)[3]).toMatchObject({ name: 'Mia Ich', userId: 'me' })
        expect(showUndo).toHaveBeenCalledOnce()
    })
    it('comes right after the field with the arrow keys', async () => {
        await clickName(3)
        root.querySelector('form').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown' }))
        expect(document.activeElement).toBe(me())
    })
    it('is not there at their own name, but keeps its place for whoever goes from one name to the next', async () => {
        await clickName(3)
        me().click()
        await nextTick()
        await clickName(3)
        // The heading on the page is still the old one, the section is theirs
        expect(me()).toBeNull()
        await choose('Cancel')
        goInto(3)
        component.open()
        await nextTick()
        expect(me().classList).toContain('person-form__me--away')
    })
    it('not after reading along, or for whoever may only read', async () => {
        app.unmount()
        root.remove()
        page.remove()
        await show({ canBeMe: false })
        await clickName(3)
        expect(root.querySelector('form')).toBeTruthy()
        expect(me()).toBeNull()
    })
})

describe('with the sound of it', () => {
    let playback
    const seek = vi.fn()
    const again = async (props) => {
        app.unmount()
        root.remove()
        page.remove()
        seek.mockClear()
        playback = { hasTimes: ref(true), position: ref(0), playPart: vi.fn(), isPart: () => false, stopPart: vi.fn(), pause: vi.fn() }
        await show({ onSeek: seek, ...props }, playback)
    }
    const listen = () => [...root.querySelectorAll('button')].find(b => b.textContent.includes('Listen'))

    it('"Listen" plays the section the form is about', async () => {
        await again()
        await clickName(2)
        listen().click()
        expect(playback.playPart.mock.calls.map(([{ from, to }]) => [from, to])).toEqual([[40, 50]])
        await choose('Cancel')
        expect(playback.stopPart).toHaveBeenCalled()
    })
    it('"Only from this sentence on" plays from there, and not the voice before it', async () => {
        await again({ getCuts: () => [{ rest: 'Los!', isAtCursor: true, from: 47 }] })
        await clickName(2)
        await scope('From “Los!” on')
        listen().click()
        expect(playback.playPart.mock.calls.map(([{ from, to }]) => [from, to])).toEqual([[47, 50]])
    })
    it('not during a recording: the microphone would hear it', async () => {
        await again({ canUndo: false })
        await clickName(2)
        expect([Boolean(root.querySelector('form')), listen()]).toEqual([true, undefined])
    })
    it('going from section to section moves the sound along, and stops it first: "Listen" would play on without an end', async () => {
        await again()
        const order = []
        playback.pause.mockImplementation(() => order.push('stop'))
        seek.mockImplementation((start, index) => order.push([start, index]))
        goInto(0)
        component.open()
        await nextTick()
        await choose('Next')
        expect(order.filter(one => one === 'stop').length).toBe(order.filter(Array.isArray).length)
        expect([order.length > 2, order[0]]).toEqual([true, 'stop'])
        seek.mockReset()
    })
    it('a click on the times goes there, without a form and without the cursor', async () => {
        await again()
        const times = page.querySelectorAll('em')[1]
        const pressed = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
        times.dispatchEvent(pressed)
        times.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        await nextTick()
        expect([seek.mock.calls, pressed.defaultPrevented, root.querySelector('form')]).toEqual([[[11, 1]], true, null])
        playback.hasTimes.value = false
        const other = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
        times.dispatchEvent(other)
        times.dispatchEvent(new MouseEvent('click', { bubbles: true }))
        expect([seek.mock.calls.length, other.defaultPrevented]).toEqual([1, false])
    })
})
