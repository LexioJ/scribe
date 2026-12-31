import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, nextTick } from 'vue'

vi.mock('@nextcloud/l10n', () => ({
    translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all),
}))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return {
        NcButton: { render() { return h('button', this.$slots.default()) } },
        NcAvatar: { props: ['user'], render() { return h('img', { 'data-user': this.user }) } },
        NcPopover: { props: ['shown'], render() { return h('div', [this.$slots.trigger(), this.shown ? this.$slots.default() : null]) } },
    }
})
vi.mock('@nextcloud/vue/composables/useIsDarkTheme', () => ({ useIsDarkTheme: () => ({ value: false }) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn(), showUndo: vi.fn() }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'me', displayName: 'Mia Ich' }) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path) => path }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => fallback }))
vi.mock('@nextcloud/axios', () => ({ default: { post: vi.fn(async () => ({ data: { contacts: [
    { fullName: 'Anna Huber', isUser: true, uid: 'anna' }, { fullName: 'Extern', isUser: false, uid: 'x' },
] } })) } }))

import { showUndo } from '@nextcloud/dialogs'
import TranscriptOverview from '../../src/components/TranscriptOverview.vue'
import { isUnnamed, listChoices, sectionAt, summarize } from '../../src/utils/overview.js'
import { appendSection, assignPerson, listSections } from '../../src/utils/transcriptDocument.js'
import { createFakeTiptap } from './fakeTiptap.js'

const TALK = [['Person 1', 0, 90, 'Guten Morgen.'], ['Ben <b>', 90, 120, 'Hallo.'], ['Person 1', 120, 180, 'Weiter.']]
const write = (sections) => {
    const editor = createFakeTiptap()
    sections.forEach(([name, startTime, endTime, text]) => appendSection(editor, { startTime, endTime, text }, name))
    return editor
}

describe('summarize', () => {
    const read = (sections) => summarize(listSections(write(sections)))

    it('adds up the time per person', () => {
        const { seconds, people } = read(TALK)
        expect(seconds).toBe(180)
        expect(people.map(({ name, seconds, percent }) => [name, seconds, percent])).toEqual([['Person 1', 150, 83], ['Ben <b>', 30, 17]])
    })

    it('has nothing to say without headings', () => {
        expect(read([])).toBe(null)
    })

    it('survives very short sections and wrong times', () => {
        const { people } = read([['A', 1, 1, 'x'], ['B', 1, 1, 'x'], ['B', 9, 2, 'x']])
        expect(people.map(person => person.percent)).toEqual([50, 50])
    })

    it('finds the closest section', () => {
        const sections = [{ start: 0, end: 10 }, { start: 50, end: 60 }]
        expect([5, 25, 35, 99].map(time => sections.indexOf(sectionAt(sections, time)))).toEqual([0, 0, 1, 1])
    })

    it('knows names given by Scribe', () => {
        expect(['Person 12', 'Anna', 'Person 1a'].map(isUnnamed)).toEqual([true, false, false])
    })
})

describe('who can be chosen for a voice', () => {
    const inText = [{ key: 'name:Anna', name: 'Anna', userId: null, start: 0 }, { key: 'name:Person 2', name: 'Person 2', userId: null, start: 9 }, { key: 'name:Anna', name: 'Anna', userId: null, start: 20 }]

    it('is everybody in the text, once', () => {
        expect(listChoices(inText)).toEqual([{ key: 'name:Anna', name: 'Anna', userId: null }, { key: 'name:Person 2', name: 'Person 2', userId: null }])
    })

    it('and before them whoever was entered, although nobody may have heard them', () => {
        const known = [{ name: 'Miriam Kaya', userId: null }, { name: 'Anna', userId: 'anna' }]
        // During the recording, somebody with an account is only a name in the text
        expect(listChoices(inText, known).map(({ key }) => key)).toEqual(['name:Miriam Kaya', 'user:anna', 'name:Person 2'])
    })
})

describe('TranscriptOverview', () => {
    let page, root, app, editor, element, marked
    const mount = async (sections, props = {}) => {
        editor = write(sections)
        app = createApp(TranscriptOverview, {
            document: page,
            getSections: () => listSections(editor),
            getElement: () => element,
            namePerson: (key, person) => { assignPerson(editor, key, person); return () => true },
            ...props,
        })
        app.mount(root)
        await nextTick()
    }
    const open = async (sections, props) => {
        await mount(sections, props)
        if (!root.querySelector('ul')) root.querySelector('button')?.click()
        await nextTick()
    }
    const names = () => [...root.querySelectorAll('.person__name > span:not(.avatar, .material-design-icon)')].map(span => span.textContent)
    beforeEach(() => {
        vi.useFakeTimers()
        vi.stubGlobal('matchMedia', () => ({ matches: true }))
        page = document.createElement('div')
        root = document.body.appendChild(document.createElement('div'))
        const text = document.createElement('div')
        text.innerHTML = '<p>Person 1 (00:02:00 - 00:03:00)</p><p>Weiter.</p><p>Ben (00:03:00 - 00:04:00)</p>'
        document.body.append(text)
        element = Object.assign(text.firstChild, { scrollIntoView: vi.fn() })
        const highlights = new Map()
        marked = () => [...highlights.get('scribe-marker')?.ranges ?? []].map(String)
        vi.stubGlobal('CSS', { highlights })
        vi.stubGlobal('Highlight', class { constructor(...ranges) { this.ranges = ranges } })
    })
    afterEach(() => {
        app.unmount()
        root.remove()
        element.parentElement.remove()
        vi.useRealTimers()
        vi.unstubAllGlobals()
        vi.restoreAllMocks()
    })

    it('stays away from texts without people', async () => {
        await open([])
        expect(root.textContent).toBe('')
    })

    it('has nothing to tell about a single voice without a name, e.g. after reading along', async () => {
        await mount([['Person 1', 0, 90, 'Guten Tag.'], ['Person 1', 100, 120, 'Auf Wiedersehen.']])
        expect(root.textContent).toBe('')
        app.unmount()
        await mount([['Anna', 0, 90, 'Guten Tag.']])
        expect(root.textContent).toContain('Who spoke when')
    })

    it('says what it shows', async () => {
        await open(TALK)
        expect(root.querySelector('section').getAttribute('aria-label')).toBe('Who spoke when')
        expect(root.querySelector('.overview__header button').textContent.trim()).toBe('Who spoke when')
    })

    describe('at first', () => {
        const NAMED = [['Anna', 0, 90, 'Guten Morgen.'], ['Ben', 90, 120, 'Hallo.']]
        const isOpen = () => root.querySelector('ul') !== null

        it('is open if several people have no name, so that nobody has to look for the place to enter them', async () => {
            await mount([...NAMED, ['Person 1', 120, 180, 'Ich auch.'], ['Person 2', 180, 200, 'Und ich.']])
            expect(isOpen()).toBe(true)
        })

        it('is closed if everybody has a name', async () => {
            await mount(NAMED)
            expect(isOpen()).toBe(false)
        })

        it('is open for a call, also if everybody has a name', async () => {
            await mount(NAMED, { startsOpen: true })
            expect(isOpen()).toBe(true)
        })

        it('is closed for a call as well if a small window would have no room left for the text', async () => {
            vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ bottom: window.innerHeight - 199 })
            await mount(NAMED, { startsOpen: true })
            await nextTick()
            expect(isOpen()).toBe(false)
            root.querySelector('.overview__header button').click()
            await nextTick()
            expect(isOpen()).toBe(true)
            app.unmount()
            // Names are missing: that is more important
            await mount([...NAMED, ['Person 1', 120, 180, 'Ich auch.'], ['Person 2', 180, 200, 'Und ich.']])
            await nextTick()
            expect(isOpen()).toBe(true)
        })

        it('stays closed after somebody has closed it, also if the text changes', async () => {
            await mount(NAMED, { startsOpen: true })
            root.querySelector('.overview__header button').click()
            await nextTick()
            expect(isOpen()).toBe(false)
            appendSection(editor, { startTime: 120, endTime: 130, text: 'Noch etwas.' }, 'Anna')
            page.append('x')
            await vi.advanceTimersByTimeAsync(600)
            expect(isOpen()).toBe(false)
        })
    })

    it('explains how to name people only if somebody has no name', async () => {
        await open([['Anna', 0, 90, 'Guten Morgen.'], ['Ben', 90, 120, 'Hallo.']])
        expect(root.querySelector('.overview__spoken').textContent.trim()).toBe('Click the timeline to see what was said there.')
        app.unmount()
        await open(TALK)
        expect(root.querySelector('.overview__spoken').textContent).toContain('say who it is')
    })

    it('shows times only if the admin allows it', async () => {
        await open(TALK)
        expect(root.textContent).not.toContain(' %')
        app.unmount()
        await open([...TALK, ['C', 180, 180, 'Ja.'], ['Ben <b>', 180, 300, 'Lang.']], { showsTimes: true })
        expect(root.textContent).toContain('3 min · 50 %')
        expect(root.textContent).toContain('1 sec · < 1 %')
    })

    it('shows what was said at a place and goes there', async () => {
        await open(TALK)
        root.querySelectorAll('.person__lane')[0].children[1].click()
        await nextTick()
        expect(root.querySelector('.overview__spoken').textContent).toContain('Weiter.')
        expect(element.scrollIntoView).toHaveBeenCalledOnce()
        // The name and what was said, until somebody does something: see showPassage()
        expect(marked()).toEqual(['Person 1 (00:02:00 - 00:03:00)', 'Weiter.'])
        root.dispatchEvent(new KeyboardEvent('keydown', { key: 'x', bubbles: true }))
        expect(marked()).toEqual([])
    })

    it('names a person from the contacts and shows the avatar', async () => {
        await open(TALK)
        app._instance.setupState.namingKey = 'name:Person 1'
        await vi.advanceTimersByTimeAsync(10)
        const choices = [...root.querySelectorAll('.person-form li button')]
        expect(choices.map(button => button.querySelector('span:last-child').firstChild.textContent.trim())).toEqual(['Ben <b>', 'Mia Ich', 'Anna Huber', 'Extern'])
        choices.find(button => button.textContent.includes('Anna Huber')).click()
        await nextTick()
        expect(names()).toEqual(['Anna Huber', 'Ben <b>'])
        expect(root.querySelector('.person__name img').dataset.user).toBe('anna')
        expect(showUndo).toHaveBeenLastCalledWith('Person 1 is now Anna Huber', expect.any(Function))
    })

    it('offers those who were entered for the recording, although no voice was taken for theirs', async () => {
        await open(TALK, { known: [{ name: 'Miriam Kaya', userId: null }, { name: 'Ben <b>', userId: null }] })
        app._instance.setupState.namingKey = 'name:Person 1'
        await nextTick()
        const offered = [...root.querySelectorAll('.person-form section:first-child li button > span:last-child')].map(name => name.textContent.trim())
        expect(offered).toEqual(['Miriam Kaya', 'Ben <b>'])
    })

    it('joins the rows of one person', async () => {
        await open(TALK)
        app._instance.setupState.namingKey = 'name:Person 1'
        await nextTick()
        const input = root.querySelector('.person-form input')
        input.value = 'Ben <b>'
        input.dispatchEvent(new Event('input'))
        root.querySelector('.person-form').dispatchEvent(new Event('submit', { cancelable: true }))
        await nextTick()
        expect(names()).toEqual(['Ben <b>'])
        expect(showUndo).toHaveBeenLastCalledWith('Person 1 and Ben <b> are now one person', expect.any(Function))
    })

    it('waits with names for the better text', async () => {
        await open(TALK, { canName: false })
        expect(root.querySelector('.person__name').disabled).toBe(true)
    })

    describe('"That\'s me"', () => {
        const VOICES = [['Person 1', 0, 9, 'Eins.'], ['Person 2', 20, 29, 'Zwei.'], ['Person 3', 40, 49, 'Drei.']]
        const offers = () => [...root.querySelectorAll('.person__me')].map(b => b.getAttribute('aria-label'))
        const settle = async () => { for (let i = 0; i < 4; i++) await nextTick() }
        it('names the voice with one click, can be taken back, and leads to the next one', async () => {
            await open(VOICES)
            expect(offers()).toEqual(["That's me: Person 1", "That's me: Person 2", "That's me: Person 3"])
            root.querySelectorAll('.person__me')[1].click()
            await settle()
            expect(names()).toEqual(['Person 1', 'Mia Ich', 'Person 3'])
            expect(offers()).toEqual([])
            expect(document.activeElement.dataset.person).toBe('name:Person 3')
            expect(showUndo).toHaveBeenLastCalledWith('Person 2 is now Mia Ich', expect.any(Function))
        })
        it('a typed name leads to the next voice without one as well, and the way back to the voice it was', async () => {
            await open(VOICES)
            app._instance.setupState.namingKey = 'name:Person 3'
            await nextTick()
            const input = root.querySelector('.person-form input')
            input.value = 'Hedwig'
            input.dispatchEvent(new Event('input'))
            root.querySelector('.person-form').dispatchEvent(new Event('submit', { cancelable: true }))
            await settle()
            expect(document.activeElement.dataset.person).toBe('name:Person 1')
        })
        it('stays in the form for a second voice of the same person, and joins both', async () => {
            await open(VOICES)
            root.querySelectorAll('.person__me')[0].click()
            await settle()
            app._instance.setupState.namingKey = 'name:Person 3'
            await nextTick()
            root.querySelector('.person-form__me').click()
            await settle()
            expect(names()).toEqual(['Mia Ich', 'Person 2'])
            app._instance.setupState.namingKey = 'user:me'
            await nextTick()
            expect(root.querySelector('.person-form')).toBeTruthy()
            expect(root.querySelector('.person-form__me')).toBeNull()
        })
        it('waits for the better text as well, and is not there where nobody has taken part', async () => {
            await open(VOICES, { canName: false })
            expect([...root.querySelectorAll('.person__me')].every(({ disabled }) => disabled)).toBe(true)
            app.unmount()
            await open(VOICES, { canBeMe: false })
            expect(offers()).toEqual([])
        })
    })

    it('follows changes in the text', async () => {
        await open(TALK)
        assignPerson(editor, 'name:Ben <b>', { name: 'Carla', userId: null })
        page.append('x')
        await vi.advanceTimersByTimeAsync(600)
        expect(names()).toEqual(['Person 1', 'Carla'])
    })
})
