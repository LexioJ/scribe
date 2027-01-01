import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { createApp, h, isReactive, nextTick, reactive, ref, shallowRef } from 'vue'

vi.mock('../../src/utils/bringUp.js', () => ({ bringUp: vi.fn() }))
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
vi.mock('@nextcloud/router', () => ({ generateUrl: (path) => path }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => fallback }))
vi.mock('@nextcloud/axios', () => ({ default: { post: vi.fn(async () => ({ data: { contacts: [
    { fullName: 'Anna Huber', isUser: true, uid: 'anna' }, { fullName: 'Extern', isUser: false, uid: 'x' },
] } })) } }))

import { showError, showUndo } from '@nextcloud/dialogs'
import { bringUp } from '../../src/utils/bringUp.js'
import TranscriptOverview from '../../src/components/TranscriptOverview.vue'
import { isUnnamed, listChoices, sectionAt, summarize } from '../../src/utils/overview.js'
import { appendSection, assignPerson, listSections } from '../../src/utils/transcriptDocument.js'
import { stepTopic } from '../../src/utils/topicSteps.js'
import { beginTopic, listTopics, removeTopic, renameTopic } from '../../src/utils/topics.js'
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
    let page, root, app, editor, element, marked, playback
    afterEach(() => { playback = null })
    describe('with the sound of it', () => {
        const LONG = [['Person 1', 0, 90, 'Guten Morgen zusammen, schön.'], ['Ben', 90, 120, 'Hallo.'], ['Person 1', 120, 180, 'Weiter geht es.'], ['Person 1', 190, 200, 'Gut.']]
        const flat = () => root.querySelector('.person__form')?.textContent.replace(/\s+/g, ' ')
        const press = async (text) => { [...root.querySelectorAll('.person__form button')].find(b => b.textContent.includes(text)).click(); await nextTick(); await nextTick() }
        beforeEach(() => { playback = { hasTimes: ref(true), position: ref(130), playPart: vi.fn(), isPart: () => false, stopPart: vi.fn() } })

        it('"Listen" plays what stands there, and "Another passage" goes on to the next longest one', async () => {
            await open(LONG)
            app._instance.setupState.namingKey = 'name:Person 1'
            await nextTick()
            expect(flat()).toContain('Guten Morgen zusammen')
            await press('Listen')
            await press('Another passage')
            expect(flat()).toContain('Weiter geht es.')
            await press('Another passage')
            await press('Another passage')
            expect(flat()).toContain('Guten Morgen zusammen')
            expect(playback.playPart.mock.calls.map(([{ from, to }]) => [from, to])).toEqual([[0, 90], [120, 180], [190, 200], [0, 90]])
        })
        it('whoever has said only one thing has no other passage', async () => {
            await open(LONG)
            app._instance.setupState.namingKey = 'name:Ben'
            await nextTick()
            expect(flat()).toContain('Hallo.')
            expect([flat().includes('Listen · 30 sec'), flat().includes('Another')]).toEqual([true, false])
        })
        it('a click on the timeline goes to that place in the sound, and the present one is marked', async () => {
            const seek = vi.fn()
            const heard = shallowRef({ start: 120, key: listSections(write(LONG))[2].key })
            await open(LONG, { onSeek: seek, heard: heard.value })
            root.querySelectorAll('.person__lane button')[1].click()
            expect(seek).toHaveBeenCalledWith(120, 2)
            expect([...root.querySelectorAll('.person__lane button')].map(b => b.classList.contains('is-now'))).toEqual([false, true, false, false])
            expect(root.querySelector('.topics__now').style.insetInlineStart).toBe('65%')
        })
        it('a click on a bar plays nothing, and "Listen" stands beside what was said there', async () => {
            await open(LONG)
            const field = () => root.querySelector('.overview__spoken')
            expect(field().textContent).not.toContain('Listen')
            root.querySelectorAll('.person__lane button')[1].click()
            await nextTick()
            expect(playback.playPart).not.toHaveBeenCalled()
            ;[...field().querySelectorAll('button')].find(b => b.textContent.includes('Listen')).click()
            expect(playback.playPart.mock.calls.map(([{ from, to }]) => [from, to])).toEqual([[120, 180]])
        })
        it('there is certainly none: the form says so, the field below the timeline does not', async () => {
            playback = { ...playback, hasTimes: ref(false), hasNone: ref(true) }
            await open(LONG)
            root.querySelectorAll('.person__lane button')[1].click()
            app._instance.setupState.namingKey = 'name:Person 1'
            await nextTick()
            expect(flat()).toContain('There is no audio recording of this transcript.')
            expect(root.querySelector('.overview__spoken').textContent).not.toContain('no audio recording')
        })
        describe('its line stands exactly below the handle of the slider', () => {
            const box = (left, right) => ({ left, right, width: right - left, top: 0, bottom: 0 })
            const measured = []
            const show = async (slider, props = {}) => {
                measured.length = 0
                vi.stubGlobal('innerWidth', props.width ?? 1400)
                vi.stubGlobal('ResizeObserver', class { constructor(measure) { this.observe = () => measure() } disconnect() {} })
                const { getBoundingClientRect } = Element.prototype
                Element.prototype.getBoundingClientRect = function() { return this.matches('.overview') ? box(0, 1000) : getBoundingClientRect.call(this) }
                try {
                    await open(LONG, { track: { getBoundingClientRect: () => slider, nodeType: 1 }, onScale: scale => measured.push(scale), ...props })
                } finally { Element.prototype.getBoundingClientRect = getBoundingClientRect }
                const { style } = root.querySelector('.overview__body')
                return ['--lane-start', '--lane-end'].map(name => parseFloat(style.getPropertyValue(name)))
            }
            // Without the style there is no padding around the timeline, only its own 8 px. The handle is 16 px wide.
            it('the bars begin and end where the middle of the handle does', async () => {
                expect(await show(box(400, 900))).toEqual([400, 100])
                expect(measured.at(-1)).toEqual({ seconds: 200, indent: 0, isNarrow: false })
            })
            it('where the names need more room, the slider begins later', async () => {
                await show(box(200, 900))
                expect(measured.at(-1).indent).toBe(76)
                app.unmount()
                // Then it stays there
                await show(box(276, 900), { indent: 76 })
                expect(measured.at(-1).indent).toBe(76)
                app.unmount()
                await show(box(200, 900), { showsTimes: true })
                expect(measured.at(-1).indent).toBe(300)
                app.unmount()
                await show(box(200, 900), { width: 800 }) // the names stand above the bars
                expect(measured.at(-1).indent).toBe(0)
            })
            it('several sounds: each has a slider of its own, so there is nothing to compare', async () => {
                playback.hasTimes.value = false
                expect(await show(box(400, 900))).toEqual([276, 0])
                expect(measured.at(-1)).toBeNull()
            })
            it('without a player the bars take all the room beside the names', async () => {
                expect(await show(null, { track: null })).toEqual([276, 0])
                expect(measured.at(-1)).toBeNull()
            })
            it.each([[205, 205], [100, 200], [230, 230]])('a sound of %s seconds and a text of 200: the timeline has %s for both, so each end can be reached', async (sound, wanted) => {
                playback.seconds = ref(sound)
                playback.isUsed = ref(true)
                playback.position = ref(50)
                await show(box(400, 900))
                expect(measured.at(-1).seconds).toBe(wanted)
                expect(root.querySelector('.topics__now').style.insetInlineStart).toBe(`${50 / wanted * 100}%`)
                // The file gets another name and is loaded anew: the bars stay
                playback.seconds.value = null
                await nextTick()
                expect(measured.at(-1).seconds).toBe(wanted)
            })
            it('before the first word somebody has said, the line is there as well', async () => {
                playback.isUsed = ref(true)
                playback.position = ref(1)
                await show(box(400, 900), { heard: null })
                expect(root.querySelector('.topics__now').style.insetInlineStart).toBe('0.5%')
            })
        })
        it('without a sound nothing of it is there', async () => {
            playback = null
            await open(LONG)
            app._instance.setupState.namingKey = 'name:Person 1'
            await nextTick()
            expect(flat()).toContain('Guten Morgen zusammen')
            expect([flat().includes('Listen'), root.querySelector('.topics__now')]).toEqual([false, null])
        })
    })
    const mount = async (sections, props = {}) => {
        editor = write(sections)
        const all = {
            document: page,
            getSections: () => listSections(editor),
            getElement: ({ pos }) => pos === undefined ? null : element, // as the real one, it needs something to look for
            namePerson: (key, person) => { assignPerson(editor, key, person); return () => true },
        }
        app = isReactive(props) ? createApp({ render: () => h(TranscriptOverview, { ...all, ...props }) }) : createApp(TranscriptOverview, { ...all, ...props })
        if (playback) app.provide('scribePlayback', playback)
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
        element = text.firstChild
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

        it('stays as it is while the document is closed for a moment, for a new title', async () => {
            const props = reactive({ isAway: false, onPeople: vi.fn() })
            let sections = null
            await mount(NAMED, Object.assign(props, { getSections: () => sections ?? listSections(editor) }))
            const before = root.innerHTML
            props.isAway = true
            sections = []
            page.append('x')
            await vi.advanceTimersByTimeAsync(600)
            expect([root.innerHTML, props.onPeople.mock.calls]).toEqual([before, [[2]]])
            props.isAway = false
            await nextTick()
            expect(props.onPeople).toHaveBeenLastCalledWith(0)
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
        expect(bringUp.mock.lastCall[1]).toBe(.3)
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

    describe('topics', () => {
        const titles = { 0: '1. Budget', 90: '2. Sommerfest', 120: 'Budget' }
        const heads = () => [...root.querySelectorAll('.topic')]
        const field = () => root.querySelector('.overview__spoken')
        const button = (label) => [...root.querySelectorAll('button')].find(({ textContent }) => textContent.trim() === label)
        const over = async (element, isOver = true, pointerType = 'mouse') => { element.dispatchEvent(Object.assign(new Event(isOver ? 'pointerenter' : 'pointerleave'), { pointerType })); await nextTick(); await nextTick() }
        const divided = async (props = {}, wanted = titles) => {
            await open(TALK, Object.assign(props, {
                getTopics: () => listTopics(editor),
                changeTopic: 'changeTopic' in props ? props.changeTopic : (what, place, title) => {
                    const before = editor.state.doc
                    ;({ rename: renameTopic, remove: removeTopic, begin: beginTopic })[what](editor, place, title)
                    return before === editor.state.doc ? null : () => { editor.state.doc = before; return true }
                },
            }))
            for (const [start, title] of Object.entries(wanted)) beginTopic(editor, listSections(editor).find(section => section.start === Number(start)), title)
            page.append('x')
            await vi.advanceTimersByTimeAsync(600)
        }

        it('without any, nothing is there', async () => {
            await open(TALK, { getTopics: () => listTopics(editor) })
            expect(root.querySelectorAll('.topics__layer, .topics__row, .topic')).toHaveLength(0)
            expect(root.textContent).not.toContain('Topic')
        })

        it('stand above the people, each as long as it took, with a line where it begins', async () => {
            await divided()
            expect(heads().map(({ textContent }) => textContent)).toEqual(['1Budget2 min', '2Sommerfest30 sec', 'Budget1 min'])
            expect(heads().map(({ style }) => [style.insetInlineStart, style.width])).toEqual([['0%', '50%'], ['50%', `${30 / 180 * 100}%`], [`${120 / 180 * 100}%`, `${60 / 180 * 100}%`]])
            expect(root.querySelectorAll('.topics__line')).toHaveLength(3)
            expect(root.querySelectorAll('.is-pointed')).toHaveLength(0)
        })

        it('while the mouse is there its area is shown, that of the same title as well, and the field says how long it took', async () => {
            await divided()
            await over(heads()[2])
            expect([...root.querySelectorAll('.topics__area')].map(area => area.classList.contains('is-pointed'))).toEqual([true, false, true])
            expect(field().textContent).toBe('Budget00:00:00 – 00:01:30, 00:02:00 – 00:03:00 · about 3 min in total')
            expect(field().firstElementChild.getAttribute('aria-hidden')).toBe('true')
            await over(heads()[2], false)
            expect(root.querySelectorAll('.is-pointed')).toHaveLength(0)
            await over(heads()[0], true, 'touch')
            expect(root.querySelectorAll('.is-pointed')).toHaveLength(0)
        })

        it('both ways are there from the beginning, and the focus stays on the same button; where it ends the button says so and does nothing', async () => {
            const before = [], settled = async () => { for (let i = 0; i < 8; i++) await nextTick() }
            const moveTopic = vi.fn((topic, direction) => {
                const step = stepTopic(editor, topic, direction)
                if (typeof step === 'string') return step
                const { doc } = editor.state
                before.push(doc)
                editor.view.dispatch(step.tr)
                return { canGoBack: direction === 'earlier', begins: step.begins, quote: step.quote, takeBack: () => { editor.state.doc = doc; return true } }
            })
            let reach = { earlier: true, later: true }
            await divided({ moveTopic, getReach: () => reach }, { 90: 'Fest' })
            heads()[0].click()
            await nextTick()
            const later = button('One sentence later')
            expect([later.getAttribute('aria-disabled'), later.title]).toEqual(['false', ''])
            const earlier = button('One sentence earlier')
            earlier.focus()
            earlier.click()
            await settled()
            expect([moveTopic.mock.calls.length, moveTopic.mock.calls[0][1], document.activeElement === button('One sentence earlier'), button('One sentence earlier') === earlier]).toEqual([1, 'earlier', true, true])
            expect(field().textContent).toContain('Fest')
            expect(bringUp.mock.lastCall[2]).toEqual({ keeps: field() })
            expect(listTopics(editor)[0].start).toBeLessThan(90)
            expect(showUndo.mock.calls.at(-1)[0]).toContain('now begins with')
            reach = { earlier: true, later: false }
            later.focus()
            later.click()
            await settled()
            expect([button('One sentence later') === later, document.activeElement === later, later.getAttribute('aria-disabled'), later.title]).toEqual([true, true, 'true', expect.stringContaining('No further')])
            // Somebody opens it as well, and nothing else changes
            reach = { earlier: true, later: false, isPassage: true }
            await vi.advanceTimersByTimeAsync(2100)
            expect([button('One passage later') === later, document.activeElement === later]).toEqual([true, true])
            // The way there is open, so nobody would know why it is more than a sentence
            expect(button('One passage earlier').title).toContain('open elsewhere')
            const { length } = moveTopic.mock.calls
            later.click()
            await settled()
            expect(moveTopic.mock.calls.length).toBe(length)
        })
        it('chosen with the cursor in its heading: the same one, but nothing scrolls, the sound stays, and its name may change meanwhile', async () => {
            const seek = vi.fn(), view = ref(null)
            await divided(reactive({ onSeek: seek, ref: (own) => { view.value = own } }))
            const [, fest] = listTopics(editor)
            bringUp.mockClear()
            view.value.chooseInText(fest)
            await nextTick()
            expect([view.value.chosenTopic.own, field().textContent.includes('2. Sommerfest'), Boolean(button('Rename')), bringUp.mock.calls.length, seek.mock.calls.length]).toEqual(['2. Sommerfest', true, true, 0, 0])
            editor.type('2. Sommerfest', '2. Herbstfest')
            page.append('x')
            await vi.advanceTimersByTimeAsync(600)
            expect(view.value.chosenTopic.own).toBe('2. Herbstfest')
            expect(view.value.renameChosen('Winterfest')).toBe(true)
            expect([listTopics(editor)[1].own, view.value.chosenTopic.own]).toEqual(['Winterfest', 'Winterfest'])
            expect(view.value.removeChosen()).toBe(true)
            expect([listTopics(editor).map(({ own }) => own), view.value.chosenTopic]).toEqual([['1. Budget', 'Budget'], null])
            view.value.chooseInText(listTopics(editor)[0])
            view.value.chooseInText(null)
            expect(view.value.chosenTopic).toBe(null)
            // One chosen in the timeline is nothing the cursor could take away
            heads()[0].click()
            await nextTick()
            view.value.chooseInText(null)
            expect(view.value.chosenTopic.own).toBe('1. Budget')
        })
        describe('chosen from the text, with the buttons in sight', () => {
            const view = ref(null), way = () => ({ back: vi.fn(), resume: vi.fn(), goOn: vi.fn(), moved: vi.fn(), removed: vi.fn() })
            let own, place
            const settled = async () => { for (let i = 0; i < 8; i++) await nextTick() }
            const press = (target, key, more = {}) => { const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more }); target.dispatchEvent(event); return event }
            beforeEach(async () => {
                place = { top: 200, bottom: 270, height: 70 }
                vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function () { return this.matches('.overview__spoken') ? { ...place, left: 0, right: 0, width: 0 } : this.matches('.overview__action') ? { top: place.top, bottom: place.top + 24, left: 0, right: 0, height: 24, width: 50 } : { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 } })
                const moveTopic = vi.fn((topic, direction) => { const step = stepTopic(editor, topic, direction); if (typeof step === 'string') return step; editor.view.dispatch(step.tr); return { canGoBack: true, begins: step.begins, quote: step.quote, takeBack: () => true } })
                await divided(reactive({ moveTopic, onSeek: vi.fn(), ref: (one) => { view.value = one } }), { 90: 'Fest' })
                own = way()
                view.value.chooseInText(listTopics(editor)[0], own)
                await settled()
            })
            afterEach(() => vi.restoreAllMocks())

            it('says whether they are: not if the timeline is closed or has scrolled away', async () => {
                expect(view.value.showsActions).toBe(true)
                const toggle = root.querySelector('.overview__header button')
                toggle.click()
                await settled()
                expect([view.value.showsActions, view.value.chosenTopic.own]).toEqual([false, 'Fest'])
                toggle.click()
                await settled()
                expect([view.value.showsActions, view.value.chosenTopic.own]).toEqual([true, 'Fest'])
                place = { top: -40, bottom: 30, height: 70 }
                document.dispatchEvent(new Event('scroll'))
                await vi.advanceTimersByTimeAsync(50)
                expect([view.value.showsActions, view.value.focusActions()]).toEqual([false, false])
            })
            it('Tab and Shift+Tab lead back into the text or on behind it, and so does Esc', async () => {
                expect([view.value.focusActions(), document.activeElement]).toEqual([true, button('Rename')])
                expect(press(button('Rename'), 'Tab', { shiftKey: true }).defaultPrevented).toBe(true)
                expect(press(button('One sentence later'), 'Tab').defaultPrevented).toBe(true)
                view.value.focusActions()
                press(button('Rename'), 'Escape')
                expect([own.resume, own.goOn, own.back].map(({ mock }) => mock.calls.length)).toEqual([1, 1, 1])
            })
            it('the mouse rests on a bar: Tab from the heading leads to the buttons all the same', async () => {
                const lane = root.querySelector('.person__lane')
                lane.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 0 }))
                await settled()
                expect([view.value.showsActions, Boolean(button('Rename'))]).toEqual([true, false])
                const is = view.value.focusActions()
                await settled()
                expect([is, document.activeElement?.textContent]).toEqual([true, 'Rename'])
            })
            it('nobody is at a heading any more: what was measured then does not count for the next one', async () => {
                view.value.chooseInText(null)
                await settled()
                place = { top: -400, bottom: -330, height: 70 }
                document.dispatchEvent(new Event('scroll'))
                await vi.advanceTimersByTimeAsync(50)
                expect(view.value.showsActions).toBe(false)
            })
            it('somebody else moves it or takes it away: nothing is chosen any more, and the next click is an ordinary one', async () => {
                removeTopic(editor, listTopics(editor)[0])
                page.append('x')
                await vi.advanceTimersByTimeAsync(600)
                expect(view.value.chosenTopic).toBe(null)
                const failed = vi.fn()
                window.addEventListener('error', failed)
                root.querySelector('.overview__spoken').click()
                window.removeEventListener('error', failed)
                expect(failed).not.toHaveBeenCalled()
            })
            it('a step brings the heading into sight, and the cursor and the choice go along', async () => {
                bringUp.mockClear()
                button('One sentence earlier').click()
                await settled()
                expect([own.moved.mock.calls.length, bringUp.mock.calls.length, view.value.isFromText, view.value.chosenTopic.own]).toEqual([1, 1, true, 'Fest'])
            })
            it('renamed or removed there, people are back in the text', async () => {
                button('Rename').click()
                await settled()
                const input = root.querySelector('.overview__form input')
                input.value = 'Feier'
                input.dispatchEvent(new Event('input', { bubbles: true }))
                root.querySelector('.overview__form').dispatchEvent(new Event('submit', { cancelable: true }))
                await settled()
                expect([listTopics(editor)[0].own, own.resume.mock.calls.length]).toEqual(['Feier', 1])
                view.value.chooseInText(listTopics(editor)[0], own)
                await settled()
                button('Remove').click()
                expect([listTopics(editor).length, own.removed.mock.calls.length]).toEqual([0, 1])
            })
        })
        it('a click goes to that place in the sound as well', async () => {
            const seek = vi.fn()
            await divided({ onSeek: seek })
            heads()[1].click()
            expect(seek.mock.calls).toEqual([[90, 1]])
        })

        it('a click leads to the heading and marks it, and nothing stays in the timeline', async () => {
            await divided()
            element.textContent = '2. Sommerfest'
            window.dispatchEvent(new Event('pointerdown'))
            heads()[1].focus()
            heads()[1].click()
            await nextTick()
            expect(bringUp.mock.lastCall[1]).toBe(.2)
            expect(root.querySelectorAll('.is-pointed, .is-chosen')).toHaveLength(0)
            expect(field().textContent).toContain('2. Sommerfest')
            expect(field().textContent).toContain('00:01:30 – 00:02:00 · about 30 sec')
            root.querySelector('.person__lane button').click()
            await nextTick()
            expect(field().textContent).toContain('Guten Morgen.')
        })

        it('without a mouse: one stop, arrows, and a name that says everything', async () => {
            await divided()
            expect(heads().map(({ tabIndex }) => tabIndex)).toEqual([0, -1, -1])
            expect(heads().map(head => head.getAttribute('aria-label'))).toEqual(['1. Budget, 2 minutes, from 00:00:00. Go to the text', '2. Sommerfest, 1 minute, from 00:01:30. Go to the text', 'Budget, 1 minute, from 00:02:00. Go to the text'])
            window.dispatchEvent(new Event('keydown'))
            heads()[0].focus()
            heads()[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
            await nextTick()
            expect(document.activeElement).toBe(heads()[1])
            expect(heads().map(({ tabIndex }) => tabIndex)).toEqual([-1, 0, -1])
            expect(heads()[1].classList.contains('is-pointed')).toBe(true)
            heads()[1].blur()
            await nextTick()
            expect(root.querySelectorAll('.is-pointed')).toHaveLength(0)
        })

        it('can get another name and be removed, and both can be undone', async () => {
            await divided()
            window.dispatchEvent(new Event('keydown'))
            expect(button('Rename')).toBeUndefined()
            heads()[1].click()
            await nextTick()
            button('Rename').click()
            await nextTick()
            const input = root.querySelector('.overview__form input')
            expect([input.value, document.activeElement === input]).toEqual(['2. Sommerfest', true])
            input.value = '2. Gartenfest'
            input.dispatchEvent(new Event('input'))
            root.querySelector('.overview__form').dispatchEvent(new Event('submit'))
            await nextTick()
            expect(heads()[1].textContent).toContain('Gartenfest')
            expect(showUndo.mock.lastCall[0]).toBe('The topic is now called “2. Gartenfest”')
            await vi.advanceTimersByTimeAsync(10)
            expect(document.activeElement).toBe(heads()[1])
            expect(button('Remove')).toBeUndefined() // what was done is done
            heads()[1].click()
            await nextTick()
            button('Remove').click()
            await nextTick()
            expect(heads()).toHaveLength(2)
            expect(listSections(editor)).toHaveLength(3)
            showUndo.mock.lastCall[1]()
            await vi.advanceTimersByTimeAsync(10)
            expect(heads()).toHaveLength(3)
        })

        describe('nobody gets stuck in a topic', () => {
            const TALKS = [['Person 1', 0, 60, 'Guten Morgen.'], ['Person 2', 60, 120, 'Hallo.'], ['Person 3', 120, 180, 'Zum Zelt.'], ['Person 1', 180, 240, 'Gut.'], ['Person 3', 240, 300, 'Und das Essen.']]
            const WAYS = [['with the mouse', 'pointerdown'], ['without one', 'keydown']]
            const hint = 'Click the timeline'
            const settle = async () => { for (let i = 0; i < 4; i++) await nextTick(); await vi.advanceTimersByTimeAsync(10) }
            const press = async (element) => { expect(element).toBeTruthy(); element.focus(); element.click(); await settle() }
            const escape = async (from = document.body) => { from.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); await settle() }
            const bar = start => root.querySelector(`[data-section="${listSections(editor).findIndex(section => section.start === start)}"]`)
            const label = () => root.querySelector('.overview__form label')?.textContent
            const save = async (title) => {
                const input = root.querySelector('.overview__form input')
                input.value = title
                input.dispatchEvent(new Event('input'))
                // Whoever has clicked before types the title all the same, and presses Enter
                window.dispatchEvent(new Event('keydown'))
                root.querySelector('.overview__form').dispatchEvent(new Event('submit'))
                await settle()
            }
            const topicsNow = () => listTopics(editor).map(({ title, start }) => `${title} ${start}`)
            /** Somebody clicks into the text, and the cursor is in this section */
            let cursor, added, refusal
            beforeEach(() => { added = []; refusal = null })
            const clickText = async (index) => { cursor = index; page.dispatchEvent(new Event('click', { bubbles: true })); await settle() }
            const talk = async (wanted = { 0: 'Begrüßung' }, props = {}) => {
                cursor = 4 // Text puts it at the end of every document it opens
                document.body.append(page)
                await open(TALKS, Object.assign(props, {
                    getPlace: () => { const section = listSections(editor)[cursor]; return section ? { section, isBegin: cursor !== 4, words: section.text, rest: section.text } : null },
                    addTopicAt: async (place, title) => { added.push([place.section.start, title]); if (refusal) return refusal; beginTopic(editor, place.section, title); return { start: place.section.start, takeBack: () => true } },
                    getTopics: () => listTopics(editor),
                    changeTopic: (what, place, title) => {
                        const before = editor.state.doc
                        ;({ rename: renameTopic, remove: removeTopic, begin: beginTopic })[what](editor, place, title)
                        return before === editor.state.doc ? null : () => { editor.state.doc = before; return true }
                    },
                }))
                for (const [start, title] of Object.entries(wanted)) beginTopic(editor, listSections(editor).find(section => section.start === Number(start)), title)
                page.append('x')
                await vi.advanceTimersByTimeAsync(600)
            }
            afterEach(() => page.remove())

            it.each(WAYS)('after one was added, renamed or removed, nothing is chosen: %s', async (_, way) => {
                await talk()
                window.dispatchEvent(new Event(way))
                await press(bar(120))
                await press(button('Topic begins here'))
                await save('Zelt')
                expect([field().textContent.startsWith(hint), button('Rename'), document.activeElement === button('New topic')]).toEqual([true, undefined, true])
                window.dispatchEvent(new Event(way))
                await press(heads()[1])
                await press(button('Rename'))
                await save('Großes Zelt')
                expect(button('Rename')).toBeUndefined()
                // Whoever works without a mouse is at the topic, and there its name is always shown
                expect([document.activeElement === (way === 'keydown' ? heads()[1] : button('New topic')), field().textContent.startsWith(hint)]).toEqual([true, way !== 'keydown'])
                window.dispatchEvent(new Event(way))
                await press(heads()[1])
                await press(button('Remove'))
                expect([topicsNow(), button('Rename')]).toEqual([['Begrüßung 0'], undefined])
                expect(document.activeElement).toBe(way === 'keydown' ? heads()[0] : document.body)
            })

            it('its buttons come with a click on its heading, and go with Esc, a click elsewhere, or when it gets another name after all', async () => {
                await talk({ 0: 'Begrüßung', 120: 'Zelt' })
                window.dispatchEvent(new Event('pointerdown'))
                await over(heads()[1])
                expect(button('Rename')).toBeUndefined()
                const choose = async () => { await press(heads()[1]); await over(heads()[1], false); expect(button('Rename')).toBeDefined() }
                const elsewhere = document.body.appendChild(document.createElement('div'))
                for (const leave of [() => escape(), () => escape(button('Rename')), () => clickText(0), () => press(elsewhere), () => press(root.querySelector('.overview__axis'))]) {
                    await choose()
                    await leave()
                    expect([button('Rename'), field().textContent.startsWith(hint)]).toEqual([undefined, true])
                }
                elsewhere.remove()
                // With Esc the focus does not go to the heading, where its name would still be shown, unless it was chosen with a key
                for (const [way, place] of [['pointerdown', () => button('New topic')], ['keydown', () => heads()[1]]]) {
                    window.dispatchEvent(new Event(way))
                    await choose()
                    button('Rename').focus()
                    window.dispatchEvent(new Event('keydown'))
                    await escape(button('Rename'))
                    expect([button('Rename'), document.activeElement === place()]).toEqual([undefined, true])
                }
                document.activeElement.blur()
                window.dispatchEvent(new Event('pointerdown'))
                await choose()
                field().click() // beside its buttons
                await settle()
                expect(button('Rename')).toBeDefined()
                await press(button('Rename'))
                await escape(root.querySelector('.overview__form input'))
                expect([root.querySelector('.overview__form'), button('Rename')]).toEqual([null, undefined])
            })

            it('the sound goes on within the topic, and then somewhere else', async () => {
                playback = { hasTimes: ref(true), isUsed: ref(false), isPlaying: ref(false), position: ref(0), seconds: ref(300), part: ref(null), isLoading: ref(false), problem: ref(null), playPart() {}, stop() {} }
                await talk({ 0: 'Begrüßung', 120: 'Zelt' }, { onSeek: (start) => { playback.position.value = start - .3 } })
                await press(heads()[1])
                playback.position.value = 250
                await settle()
                expect(button('Rename')).toBeDefined()
                playback.position.value = 60
                await settle()
                expect(button('Rename')).toBeUndefined()
            })

            describe('“New topic”', () => {
                it('stands beside “Topics”, and nowhere else without any', async () => {
                    await talk()
                    expect(button('New topic').closest('.topics__row')).toBeTruthy()
                    await press(heads()[0])
                    await press(button('Remove'))
                    expect(button('New topic')).toBeUndefined()
                })
                it.each([['reading only', { changeTopic: null }], ['the more accurate text is on its way', { canName: false }]])('not if nothing can be changed: %s', async (_, props) => {
                    await divided(props)
                    expect(button('New topic')).toBeUndefined()
                })
                it('without a place it says what to do, until somebody does something', async () => {
                    await talk()
                    await press(button('New topic'))
                    expect([root.querySelector('.overview__form'), field().textContent]).toEqual([null, 'Click in the timeline or in the text where the topic shall begin. Then press “New topic” again.'])
                    await escape()
                    expect(field().textContent.startsWith(hint)).toBe(true)
                    await press(button('New topic'))
                    await clickText(1)
                    expect(field().textContent.startsWith(hint)).toBe(true)
                })
                it('at the bar that was clicked, with its time and its name before anything is saved', async () => {
                    await talk()
                    await press(bar(120))
                    await press(button('New topic'))
                    expect([label(), topicsNow()]).toEqual(['Name of the topic that begins at 00:02:00, Person 3', ['Begrüßung 0']])
                    await escape(root.querySelector('.overview__form input'))
                    expect([root.querySelector('.overview__form'), document.activeElement]).toEqual([null, button('New topic')])
                })
                it('where the cursor is, if that came last', async () => {
                    await talk()
                    await press(bar(60))
                    await clickText(2)
                    await press(button('New topic'))
                    expect(label()).toBe('New topic before “Zum Zelt.”')
                    await escape(root.querySelector('.overview__form input'))
                    await press(bar(60))
                    await press(button('New topic'))
                    expect(label()).toContain('00:01:00, Person 2')
                })
                it('in the middle of a speech as well, and if somebody is writing there what was typed stays', async () => {
                    await talk()
                    await clickText(4)
                    await press(button('New topic'))
                    expect(label()).toBe('New topic before “Und das Essen.”')
                    refusal = 'busy'
                    await save('Essen')
                    expect([added, root.querySelector('.overview__form input').value, showError.mock.lastCall[0]]).toEqual([[[240, 'Essen']], 'Essen', 'Somebody is writing there right now. Please try again in a moment.'])
                    refusal = null
                    await save('Essen')
                    expect([root.querySelector('.overview__form'), topicsNow(), showUndo.mock.lastCall[0], document.activeElement === button('New topic')]).toEqual([null, ['Begrüßung 0', 'Essen 240'], 'Topic “Essen” begins at 00:04:00', true])
                })
                it('the keys that only pass the text are no cursor, and the overview is no place', async () => {
                    await talk()
                    page.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }))
                    await press(button('New topic'))
                    expect(label()).toBeUndefined()
                    page.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }))
                    cursor = 3
                    await press(button('New topic'))
                    expect(label()).toBe('New topic before “Gut.”')
                    await escape(root.querySelector('.overview__form input'))
                    await clickText(-1)
                    await press(button('New topic'))
                    expect(label()).toBeUndefined()
                })
                it('where the sound stands, if it was used', async () => {
                    playback = { hasTimes: ref(true), isUsed: ref(false), isPlaying: ref(false), position: ref(0), seconds: ref(300), part: ref(null), isLoading: ref(false), problem: ref(null), playPart() {}, stop() {} }
                    await talk({ 60: 'Zelt' })
                    await press(button('New topic'))
                    expect(label()).toBeUndefined()
                    playback.isUsed.value = true
                    playback.position.value = 250
                    await press(button('New topic'))
                    expect(label()).toBe('Name of the topic that begins at 00:04:00, Person 3')
                })
                it('where one begins already, it says so', async () => {
                    await talk()
                    await press(bar(0))
                    await press(button('New topic'))
                    expect([label(), field().textContent]).toEqual([undefined, 'A topic begins at 00:00:00 already. Click in the timeline or in the text where the next one shall begin. Then press “New topic” again.'])
                    // Also if somebody has just looked at that topic
                    await press(heads()[0])
                    await clickText(0)
                    await press(button('New topic'))
                    expect(label()).toBeUndefined()
                })
                it.each(WAYS)('several, one after the other, as after an import with one at the beginning: %s', async (_, way) => {
                    await talk()
                    for (const [start, title] of [[120, 'Zelt'], [240, 'Essen'], [60, 'Ankunft']]) {
                        window.dispatchEvent(new Event(way))
                        await press(bar(start))
                        await press(button('New topic'))
                        await save(title)
                        expect(field().textContent.startsWith(hint)).toBe(true)
                    }
                    expect(topicsNow()).toEqual(['Begrüßung 0', 'Ankunft 60', 'Zelt 120', 'Essen 240'])
                    showUndo.mock.lastCall[1]()
                    await settle()
                    expect([topicsNow(), button('Rename')]).toEqual([['Begrüßung 0', 'Zelt 120', 'Essen 240'], undefined])
                })
            })
        })

        it('one can begin at a bar where none begins yet', async () => {
            await divided({}, { 0: 'Budget' })
            const [first, , ] = root.querySelectorAll('.person__lane button')
            first.click()
            await nextTick()
            expect(button('Topic begins here')).toBeUndefined()
            const bar = root.querySelectorAll('.person')[1].querySelector('.person__lane button')
            bar.click()
            await nextTick()
            button('Topic begins here').click()
            await nextTick()
            root.querySelector('.overview__form input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
            await nextTick()
            await nextTick()
            expect([root.querySelector('.overview__form'), document.activeElement === bar]).toEqual([null, true])
            button('Topic begins here').click()
            await nextTick()
            const input = root.querySelector('.overview__form input')
            input.value = 'Zelt'
            input.dispatchEvent(new Event('input'))
            root.querySelector('.overview__form').dispatchEvent(new Event('submit'))
            await nextTick()
            expect(heads().map(({ textContent }) => textContent)).toEqual(['Budget2 min', 'Zelt2 min'])
            expect(showUndo.mock.lastCall[0]).toBe('Topic “Zelt” begins at 00:01:30')
        })

        const tab = async (from, shiftKey = false) => {
            window.dispatchEvent(new Event('keydown'))
            const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true, cancelable: true })
            from.dispatchEvent(event)
            await nextTick()
            await nextTick()
            return event.defaultPrevented
        }
        it('without a mouse, what can be done with it comes right behind it, and then the way goes on', async () => {
            await divided()
            heads()[1].focus()
            expect(await tab(heads()[1])).toBe(false) // nothing is chosen yet
            heads()[1].click()
            await nextTick()
            expect(await tab(heads()[1])).toBe(true)
            expect(document.activeElement).toBe(button('Rename'))
            expect(await tab(button('Rename'))).toBe(false)
            expect(await tab(button('Rename'), true)).toBe(true)
            expect(document.activeElement).toBe(heads()[1])
            await tab(heads()[1])
            button('Remove').focus()
            expect(await tab(button('Remove'))).toBe(true)
            expect(document.activeElement).toBe(root.querySelector('.person__name'))
            // The last one of all: the browser goes on by itself, to what stands behind the timeline
            const bar = root.querySelectorAll('.person')[1].querySelector('.person__lane button')
            removeTopic(editor, listTopics(editor)[1])
            await vi.advanceTimersByTimeAsync(600)
            page.append('y')
            await vi.advanceTimersByTimeAsync(600)
            const last = root.querySelectorAll('.person')[1].querySelector('.person__lane button')
            last.focus()
            last.click()
            await nextTick()
            expect([bar.isConnected, await tab(last)]).toEqual([true, true])
            expect(document.activeElement).toBe(button('Topic begins here'))
            expect(await tab(button('Topic begins here'))).toBe(false)
            button('Topic begins here').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
            await nextTick()
            expect(document.activeElement).toBe(last)
        })

        describe('while others change the text', () => {
            const titlesNow = () => listTopics(editor).map(({ title, start }) => `${title} ${start}`)
            const save = async (title) => {
                const input = root.querySelector('.overview__form input')
                input.value = title
                input.dispatchEvent(new Event('input'))
                root.querySelector('.overview__form').dispatchEvent(new Event('submit'))
                await nextTick()
            }
            const click = async (element) => { element.click(); await nextTick() }
            const section = (start) => listSections(editor).find(other => other.start === start)
            it('the right topic gets the name, and is removed', async () => {
                await divided({}, { 90: 'Fest', 120: 'Budget' })
                await click(heads()[0])
                await click(button('Rename'))
                beginTopic(editor, section(0), 'Von Ben')
                await save('Gartenfest')
                expect(titlesNow()).toEqual(['Von Ben 0', 'Gartenfest 90', 'Budget 120'])
                heads()[2].focus()
                await click(heads()[2])
                removeTopic(editor, listTopics(editor)[0])
                await click(button('Remove'))
                expect(titlesNow()).toEqual(['Gartenfest 90'])
            })
            it('nothing happens to another one if it is gone', async () => {
                await divided({}, { 90: 'Fest', 120: 'Budget' })
                await click(heads()[0])
                await click(button('Rename'))
                removeTopic(editor, listTopics(editor)[0])
                await save('Gartenfest')
                expect(titlesNow()).toEqual(['Budget 120'])
            })
            it('a topic begins at the bar that was clicked', async () => {
                await divided({}, {})
                await click(root.querySelectorAll('.person')[1].querySelector('.person__lane button'))
                await click(button('Topic begins here'))
                // The first section goes, with its heading
                const [first, second] = listSections(editor)
                editor.view.dispatch(editor.state.tr.delete(first.pos, second.pos))
                await save('Fest (00:00:00 - 00:01:00)')
                expect(titlesNow()).toEqual(['Fest 90'])
                expect(showUndo.mock.lastCall[0]).toBe('Topic “Fest” begins at 00:01:30')
            })
            it('nor while the more accurate text has begun to be on its way', async () => {
                const props = reactive({ canName: true })
                await divided(props, { 90: 'Fest' })
                await click(heads()[0])
                await click(button('Rename'))
                props.canName = false
                await nextTick()
                expect(root.querySelector('.overview__form')).toBeNull()
                expect(titlesNow()).toEqual(['Fest 90'])
            })
        })

        it.each([['who may only read', { changeTopic: null }], ['while the more accurate text is on its way', { canName: false }]])('nothing can be changed there: %s', async (name, props) => {
            await divided(props)
            for (const place of [heads()[1], root.querySelector('.person__lane button')]) {
                place.click()
                await nextTick()
                expect(['Rename', 'Remove', 'Topic begins here'].filter(button)).toEqual([])
            }
        })
    })
})
