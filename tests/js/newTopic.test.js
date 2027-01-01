import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({ platformName: 'Cloud' }) }))
vi.mock('@nextcloud/dialogs', () => ({ showError: vi.fn() }))
vi.mock('@nextcloud/router', () => ({ generateUrl: path => path }))
vi.mock('@nextcloud/axios', () => ({ default: {} }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'anna', displayName: 'Anna' }) }))
vi.mock('../../src/composables/useAiTask.js', () => ({ runTextTask: vi.fn() }))
vi.mock('../../src/composables/useAudioUpload.js', () => ({ startAudioUpload: vi.fn() }))
const fake = vi.hoisted(() => ({}))
vi.mock('../../src/composables/useTranscriptionEngine.js', async (original) => ({ ...await original(), useTranscriptionEngine: () => fake.engine }))
vi.mock('../../src/composables/useAudioCapture.js', () => ({ useAudioCapture: () => fake.capture }))

import { createFakeTiptap } from './fakeTiptap.js'
import { useSession } from '../../src/composables/useSession.js'
import { listBlocks, parseHeading } from '../../src/utils/transcriptDocument.js'

/** A word takes 0.35 seconds */
const WORD_S = 0.35
const WORDS = {
    hello: [2, 1, 'Guten Morgen zusammen, schön dass alle da sind.'], // until 4.8
    old: [6, 1, 'Damit ist das Budget für heuer beschlossen und erledigt.'], // until 9.2
    next: [11, 1, 'Reden wir jetzt über das Sommerfest im Juli.'], // until 13.8
    other: [11, 2, 'Ich habe schon ein großes Zelt bestellt.'], // until 13.5
}

let app, session, handlers, tiptap, talk, lag, timer, provider, sent, files, kept
const now = () => fake.capture.elapsedSeconds.value
const until = async (seconds) => { while (now() < seconds - 0.01) await vi.advanceTimersByTimeAsync(100) }
const heard = ([from, , text], at) => text.split(' ').map((word, i) => ({ text: word, start: from + i * WORD_S, end: from + (i + 1) * WORD_S })).filter(({ end }) => end <= at)

/** As the three kinds of speech recognition deliver it */
const deliver = {
    // Everything so far, many times a second
    whisperlivekit() {
        fake.engine.transcriptionLag.value = lag
        handlers.onSegments(talk.map(piece => ({ type: 'segment', speaker: String.fromCharCode(64 + piece[1]), text: ` ${heard(piece, now() - lag).map(({ text }) => text).join(' ')}` })).filter(({ text }) => text.trim()))
    },
    // The running sentence, and its final text half a second after its end. No full stops.
    webspeech() {
        talk.forEach((piece, i) => {
            const words = heard(piece, now() - lag)
            const isEnd = words.length === piece[2].split(' ').length && now() - lag >= words.at(-1).end + 0.5
            const text = words.map(({ text }) => text.replace(/[.,]/g, '')).join(' ')
            if (!words.length || sent.has(i)) return
            if (!isEnd) return handlers.onBuffer({ text })
            sent.add(i)
            fake.segments = [...fake.segments ?? [], { text }]
            handlers.onSegments(fake.segments)
        })
    },
    // Seven seconds at once, some seconds later, with the times of the words
    transformers() {
        const window = Math.floor((now() - lag - 2) / 7)
        if (window < 1 || sent.has(window)) return
        sent.add(window)
        const words = talk.flatMap(piece => heard(piece, Infinity)).filter(({ start }) => start >= (window - 1) * 7 && start < window * 7)
        if (!words.length) return
        fake.segments = [...fake.segments ?? [], { text: words.map(({ text }) => text).join(' '), start: words[0].start, end: words.at(-1).end, words }]
        handlers.onSegments(fake.segments)
    },
}

async function record(engine, delay, ...sentences) {
    provider = engine
    lag = delay
    talk = sentences
    fake.engine.activeProvider.value = engine
    fake.engine.getProviderInfo = () => ({ supportsDiarization: engine === 'whisperlivekit' })
    const started = session.start({ purpose: 'meeting', source: 'microphone', keep: 'text', language: 'de', container: document.createElement('div') })
    await vi.advanceTimersByTimeAsync(500)
    await started
    timer = setInterval(() => {
        if (session.state.value === 'recording') fake.capture.elapsedSeconds.value = Math.round(now() * 10 + 1) / 10
        deliver[provider]()
    }, 100)
}
/** What stands there from the first section or heading on: names for sections, "#" for a topic, and the text without its signs */
function read() {
    const bare = (text) => text.replace(/[.,]/g, '')
    const all = kept ?? listBlocks(tiptap.state.doc).map(({ node, text }) => node.type.name === 'heading' ? `${'#'.repeat(node.attrs.level)} ${text}` : text)
    return all.filter(text => text && !/^# |^\*?Scribe - |^---/.test(text)).map((text) => {
        const heading = parseHeading(text.replace(/\*/g, ''))
        return heading ? `${heading.name}:` : text.startsWith('#') ? text : bare(text)
    })
}
const bare = ([, , text]) => text.replace(/[.,]/g, '')
const said = (...pieces) => pieces.map(bare).join(' ')

beforeEach(async () => {
    vi.useFakeTimers({ now: new Date('2026-12-28T10:00:00') })
    vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {}, removeItem() {}, length: 0 })
    vi.stubGlobal('localStorage', { getItem: () => null, setItem() {} })
    sent = new Set()
    kept = null
    fake.segments = undefined
    fake.engine = {
        connectionState: ref('connected'), hasStopped: ref(false), connectStep: ref('idle'), activeProvider: ref(), transcriptionLag: ref(0),
        connect: async (options) => { handlers = options }, finish: async () => { await until(now()); return true }, disconnect() {}, pause() {}, resume() {}, sendAudio() {},
    }
    fake.capture = {
        isRecording: ref(false), micLevel: ref(0), screenLevel: ref(0), elapsedSeconds: ref(0), exactSeconds() { return this.elapsedSeconds.value }, formattedTime: ref('00:00'),
        startCapture: async () => { fake.capture.isRecording.value = true }, stopCapture() {}, discardPrepared() {}, pauseCapture() {}, resumeCapture() {}, getStream: () => null, changeFormat: async () => {},
    }
    window.OCA = { Text: { createEditor: async ({ el, onLoaded }) => {
        tiptap = createFakeTiptap()
        el.innerHTML = '<div class="ProseMirror"></div>'
        el.firstChild.editor = tiptap
        setTimeout(onLoaded, 0)
        return { save: async () => {}, destroy() { el.innerHTML = '' } }
    } } }
    files = { create: async title => ({ fileId: 7, title, path: '/x.md' }), remove: vi.fn(async () => {}), whenUnlocked: change => change(), look: async () => ({ path: '/x.md', content: tiptap.getText() }), discard: async () => {}, keep: vi.fn(async (file, text) => { kept = text.split('\n\n'); return file }) }
    app = createApp({ setup() { session = useSession({ user: { uid: 'anna', displayName: 'Anna' }, files }); return () => null } })
    app.mount(document.createElement('div'))
})
afterEach(() => {
    clearInterval(timer)
    app.unmount()
    delete window.OCA
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

// Chrome hears on this computer and is never far behind. It would not say so either.
const cases = Object.entries({ whisperlivekit: [0, 1, 4, 10], webspeech: [0, 0.5, 1], transformers: [0, 1, 4, 10] }).flatMap(([engine, delays]) => delays.map(delay => [engine, delay]))
describe.each(cases)('a new topic with %s, %s s late', (engine, delay) => {
    const { hello, old, next, other } = WORDS
    const nameOf = (piece) => engine === 'whisperlivekit' ? { 1: 'Person 1:', 2: 'Person 2:' }[piece[1]] : 'Anna:'

    it.each([
        ['in a silence', 10, 10],
        ['in the middle of the sentence before', 7.5, 7.5],
        ['entered at once, while the sentence before is still on its way', 9.3, 9.4],
        ['entered for a long time: what was said meanwhile is there already', 10, 30],
    ])('%s: above it stands what has begun before, below it everything else', async (name, at, entered) => {
        await record(engine, delay, hello, old, next)
        await until(at)
        const from = session.beginTopic()
        await until(entered)
        expect(session.addTopic('Sommerfest', from)).toBeTruthy()
        await until(45)
        const [above, below] = [read().slice(0, read().indexOf('#### Sommerfest')), read().slice(read().indexOf('#### Sommerfest') + 1)]
        expect(above.filter(text => !text.endsWith(':')).join(' ')).toBe(said(hello, old))
        expect(below).toEqual([nameOf(next), bare(next)])
        expect(session.topic.value).toBe('Sommerfest')
    })
    it('whenever the key is pressed: no sentence is torn apart, and those far from it are on the right side', async () => {
        const wrong = []
        // One that has just begun, at 6 s, announces the topic. In the browser it only shows a little later.
        const isJustBegun = at => engine === 'webspeech' && at < 7 + delay
        for (const at of [6.8, 7, 7.2, 7.6, 8.4, 9, 9.6, 10.4].filter(at => !isJustBegun(at))) {
            sent = new Set()
            fake.segments = undefined
            fake.capture.elapsedSeconds.value = 0
            await record(engine, delay, hello, old, next)
            await until(at)
            const from = session.beginTopic()
            await until(at + 2)
            session.addTopic('Fest', from)
            await until(40)
            const lines = read(), i = lines.indexOf('#### Fest'), text = part => part.filter(line => !line.endsWith(':')).join(' ')
            if (text(lines.slice(0, i)) !== said(hello, old) || text(lines.slice(i + 1)) !== bare(next)) wrong.push([at, ...lines])
            clearInterval(timer)
            const stopped = session.stop()
            await vi.advanceTimersByTimeAsync(10_000)
            await stopped
            const closed = session.close({ isSure: true })
            await vi.advanceTimersByTimeAsync(10_000)
            await closed
        }
        expect(wrong).toEqual([])
    })
    it('somebody else begins to speak', async () => {
        await record(engine, delay, hello, old, other)
        await until(10)
        session.addTopic('Fest', session.beginTopic())
        await until(45)
        expect(read().slice(-3)).toEqual(['#### Fest', nameOf(other), bare(other)])
        expect(read().join(' ')).toContain(bare(old))
    })
    it('announced before the key was pressed: one step up, and what comes later still goes on below', async () => {
        await record(engine, delay, hello, old, next, [20, 1, 'Der Zaun beim Eingang ist leider kaputt.'], [26, 2, 'Den sehe ich mir am Montag an.'])
        await until(15)
        session.addTopic('Sommerfest', session.beginTopic())
        await until(45)
        const own = { own: 'Sommerfest' }, before = read()
        // Late, or with the next sentence: until then it stands above, however the recognizer divides it
        expect((await session.moveTopic(own, 'earlier')).quote.replace(/[.,]/g, '')).toBe(bare(next))
        const lines = read()
        expect(lines.slice(0, lines.indexOf('#### Sommerfest')).filter(line => !line.endsWith(':')).join(' ')).toBe(said(hello, old))
        expect(session.topic.value).toBe('Sommerfest')
        expect((await session.moveTopic(own, 'later')).canGoBack).toBe(false)
        expect(read()).toEqual(before)
        expect(await session.moveTopic(own, 'later')).toBe('limit')
    })
    it('… and at once, while people go on speaking: no word is lost or twice, and nothing after it lands above', async () => {
        const late = [20, 1, 'Der Zaun beim Eingang ist leider kaputt.']
        await record(engine, delay, hello, old, next, late)
        await until(14.5)
        session.addTopic('Fest', session.beginTopic())
        await until(15.5)
        const step = await session.moveTopic({ own: 'Fest' }, 'earlier')
        await until(50)
        const lines = read(), i = lines.indexOf('#### Fest'), text = part => part.filter(line => !line.endsWith(':')).join(' ')
        expect(text(lines.filter(line => !line.startsWith('#')))).toBe(said(hello, old, next, late))
        expect(text(lines.slice(i))).toContain(bare(late))
        if (typeof step !== 'string') expect(text(lines.slice(0, i))).not.toContain('Zaun')
    })
    it('two in a row, and the first one had a sentence', async () => {
        await record(engine, delay, hello, old, next, [20, 1, 'Der Zaun beim Eingang ist leider kaputt.'])
        await until(10)
        session.addTopic('Fest', session.beginTopic())
        await until(18)
        session.addTopic('Zaun', session.beginTopic())
        await until(50)
        expect(read().slice(-6)).toEqual(['#### Fest', nameOf(next), bare(next), '#### Zaun', nameOf(next), 'Der Zaun beim Eingang ist leider kaputt'])
    })
    it('closed again without a title: no word is lost, and no heading comes', async () => {
        await record(engine, delay, hello, old, next)
        await until(7.5)
        session.beginTopic()
        await until(45)
        expect(read().filter(text => !text.endsWith(':')).join(' ')).toBe(said(hello, old, next))
        expect(session.topic.value).toBe(null)
    })
    it('right before the end: the last words still come above it', async () => {
        await record(engine, delay, hello, old)
        await until(9.3 + delay)
        session.addTopic('Allfälliges', session.beginTopic())
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(20_000)
        await stopped
        expect(read().at(-1)).toBe('#### Allfälliges')
        expect(session.state.value).toBe('done')
    })
})

/** How many have the document open, as Text tells it */
const openFor = (count, setLocalState = () => {}) => { tiptap.extensionManager = { extensions: [{ name: 'collaborationCaret', options: { provider: { awareness: { getStates: () => new Map(Array.from({ length: count }, (_, i) => [i, {}])), getLocalState: () => ({}), setLocalState } } } }] } }
describe('a new topic', () => {
    const { hello, old, next } = WORDS
    it('in a pause', async () => {
        await record('webspeech', 0, hello, old, [17, 1, 'Weiter geht es mit dem Fest.'])
        await until(9.9)
        session.pause()
        const at = session.beginTopic()
        await vi.advanceTimersByTimeAsync(20_000)
        session.addTopic('Fest', at)
        session.resume()
        await until(30)
        expect(read()).toEqual(['Anna:', said(hello, old), '#### Fest', 'Anna:', 'Weiter geht es mit dem Fest'])
    })
    it('before anybody has said anything', async () => {
        await record('whisperlivekit', 1, hello, old)
        await until(1)
        session.addTopic('Begrüßung', session.beginTopic())
        expect(read()).toEqual(['#### Begrüßung'])
        await until(30)
        expect(read()).toEqual(['#### Begrüßung', 'Person 1:', said(hello, old)])
    })
    it('without a pause: a sentence with a full stop ends there, one without after ten seconds at most', async () => {
        const long = Array.from({ length: 60 }, (_, i) => `wort${i}`).join(' ')
        await record('webspeech', 0, [1, 1, long])
        await until(5)
        session.addTopic('Fest', session.beginTopic())
        await until(40)
        const lines = read()
        expect(lines.filter(line => !/^#|:$/.test(line)).join(' ')).toBe(long)
        // Pressed at 5 s, which is word 11, and 10 s later it is word 40
        expect(lines[1].split(' ').length).toBeGreaterThan(35)
        expect(lines[1].split(' ').length).toBeLessThan(45)
    })
    it('Chrome finishes the sentence before first, with a full stop: the one that is under way still comes above the heading', async () => {
        await record('webspeech', 0)
        await until(6)
        handlers.onBuffer({ text: 'Das Budget ist' })
        await until(8)
        handlers.onBuffer({ text: 'Das Budget ist beschlossen. Danke euch allen für' })
        const at = session.beginTopic()
        const first = { text: 'Das Budget ist beschlossen.', isSentence: true }
        handlers.onSegments([first])
        handlers.onBuffer({ text: 'Danke euch allen für die Geduld' })
        await until(9.5)
        handlers.onSegments([first, { text: 'Danke euch allen für die Geduld.', isSentence: true }])
        session.addTopic('Fest', at)
        await until(14)
        handlers.onBuffer({ text: 'Reden wir über das Sommerfest' })
        await until(20)
        expect(read().filter(line => !line.endsWith(':'))).toEqual(['Das Budget ist beschlossen Danke euch allen für die Geduld', '#### Fest', 'Reden wir über das Sommerfest'])
    })
    it('Whisper: two topics in what it delivers at once, and one that was closed again', async () => {
        const one = [8, 1, 'Das Budget ist erledigt.'], two = [10, 1, 'Das Zelt kommt.'], three = [12, 1, 'Der Zaun fehlt.']
        await record('transformers', 1, hello, one, two, three)
        await until(9.9)
        session.addTopic('Zelt', session.beginTopic())
        await until(11.6)
        session.beginTopic() // Esc
        await until(11.9)
        session.addTopic('Zaun', session.beginTopic())
        await until(45)
        expect(read().filter(text => !text.endsWith(':'))).toEqual([said(hello, one), '#### Zelt', bare(two), '#### Zaun', bare(three)])
    })
    it('a name given to this section goes on below the topic: the same person speaks', async () => {
        await record('webspeech', 0, hello, [6, 1, 'Damit ist das Budget für heuer beschlossen.'], [13.3, 1, 'Reden wir jetzt über das Fest.'], [28, 1, 'Nach einer langen Pause ist es wieder die Stimme.'])
        await until(13)
        session.addSpeaker({ name: 'Ben' })
        const [section] = session.getSections()
        session.namePerson(section.key, { name: 'Ben', userId: null }, section)
        session.addTopic('Fest', session.beginTopic())
        await until(40)
        expect(read()).toEqual(['Ben:', 'Guten Morgen zusammen schön dass alle da sind Damit ist das Budget für heuer beschlossen', '#### Fest', 'Ben:', 'Reden wir jetzt über das Fest', 'Anna:', 'Nach einer langen Pause ist es wieder die Stimme'])
    })
    describe('somebody finishes while they type a title, and Text takes no changes', () => {
        const refuse = () => { const { dispatch } = tiptap.view; tiptap.view.dispatch = () => {}; return () => { tiptap.view.dispatch = dispatch } }
        const finish = async () => { session.keepTopic('Allfälliges', session.beginTopic()); const stopped = session.stop(); await vi.advanceTimersByTimeAsync(20_000); await stopped }
        it('it comes as soon as the connection is there, and until then the page says that something is missing', async () => {
            await record('whisperlivekit', 0, hello, old)
            await until(15)
            const goOn = refuse()
            await finish()
            expect([session.isTextUnsaved.value, session.unwrittenTopics.value, read().at(-1)]).toEqual([true, ['Allfälliges'], said(hello, old)])
            goOn()
            const again = session.saveAgain()
            await vi.advanceTimersByTimeAsync(20_000)
            await again
            expect([session.isTextUnsaved.value, session.unwrittenTopics.value, read().at(-1)]).toEqual([false, [], '#### Allfälliges'])
        })
        it('and nobody has said a word: the title is all there is, so the file stays', async () => {
            await record('whisperlivekit', 0)
            await until(3)
            const goOn = refuse()
            await finish()
            expect([files.remove.mock.calls.length, session.isTextUnsaved.value]).toEqual([0, true])
            goOn()
            const again = session.saveAgain()
            await vi.advanceTimersByTimeAsync(20_000)
            await again
            expect(read()).toEqual(['#### Allfälliges'])
        })
        // Each of these closes the document, and afterwards nobody would try it any more
        const ways = {
            'gives the recording another title': () => session.rename('Vorstand'),
            'closes the transcript': () => session.close(),
            'gets the more accurate text': () => session.replaceText(async () => ({ data: { isReplaced: true } })),
        }
        describe.each(Object.entries(ways))('and then somebody %s before it was tried again', (name, act) => {
            let goOn, before, isClosed
            const headings = () => listBlocks(before.state.doc).filter(({ node }) => node.type.name === 'heading' && node.attrs.level === 4).map(({ text }) => text)
            beforeEach(async () => {
                files.rename = vi.fn(async (file, title) => { isClosed = headings(); return { title, path: `/${title}.md` } })
                await record('whisperlivekit', 0, hello, old)
                await until(15)
                goOn = refuse()
                await finish()
                before = tiptap
                files.look = async () => ({ path: '/x.md', content: before.getText() })
                expect([session.unwrittenTopics.value, headings()]).toEqual([['Allfälliges'], []])
            })
            it('the connection is back: the heading is there first', async () => {
                goOn()
                const done = Promise.resolve(act()).catch(() => {})
                await vi.advanceTimersByTimeAsync(30_000)
                await done
                expect([headings(), session.unwrittenTopics.value, session.isTextUnsaved.value]).toEqual([['Allfälliges'], [], false])
                if (files.rename.mock.calls.length) expect(isClosed).toEqual(['Allfälliges'])
            })
            it('Text still refuses: the document stays open, and the title is not forgotten', async () => {
                const done = Promise.resolve(act()).then(answer => answer, () => false)
                await vi.advanceTimersByTimeAsync(30_000)
                expect([await done, files.rename.mock.calls.length, session.state.value, session.isTextUnsaved.value, session.unwrittenTopics.value]).toEqual([false, 0, 'done', true, ['Allfälliges']])
                goOn()
                const again = session.saveAgain()
                await vi.advanceTimersByTimeAsync(20_000)
                await again
                expect([headings(), session.isTextUnsaved.value]).toEqual([['Allfälliges'], false])
            })
        })
        it('it was only gone for a moment: nobody notices', async () => {
            await record('whisperlivekit', 0, hello, old)
            await until(15)
            const goOn = refuse()
            session.keepTopic('Allfälliges', session.beginTopic())
            goOn()
            const stopped = session.stop()
            await vi.advanceTimersByTimeAsync(20_000)
            await stopped
            expect([session.isTextUnsaved.value, read().filter(text => text === '#### Allfälliges').length]).toEqual([false, 1])
        })
    })
    it('taken back: the heading goes, everything that was said stays', async () => {
        await record('whisperlivekit', 0, hello, old, next)
        await until(10)
        const takeBack = session.addTopic('Fest', session.beginTopic())
        await until(30)
        expect(takeBack()).toBe(true)
        expect([read().filter(text => !text.endsWith(':')).join(' '), session.topic.value]).toEqual([said(hello, old, next), null])
        expect(takeBack()).toBe(false)
    })
    it('taken back after it was moved: the section it divided is one again', async () => {
        await record('whisperlivekit', 0, hello, old, next)
        await until(15)
        const before = read()
        const takeBack = session.addTopic('Fest', session.beginTopic())
        await session.moveTopic({ own: 'Fest' }, 'earlier')
        expect(read()).not.toEqual(before)
        expect([takeBack(), read()]).toEqual([true, before])
    })
    it('down again to where nobody has said anything yet: whatever is late still goes above it', async () => {
        await record('whisperlivekit', 4, hello, old, [12, 1, 'Das ist gut so.'], [17, 1, 'Nun zum Zelt.'])
        await until(14)
        session.addTopic('Fest', session.beginTopic())
        expect(typeof await session.moveTopic({ own: 'Fest' }, 'earlier')).toBe('object')
        await session.moveTopic({ own: 'Fest' }, 'later')
        await until(40)
        const lines = read()
        expect(lines.slice(0, lines.indexOf('#### Fest')).join(' ')).toContain('Das ist gut so')
        expect(lines.at(-1)).toBe('Nun zum Zelt')
    })
    describe('after the end, exactly where the cursor is', () => {
        const put = (word, by = 0) => { const { state } = tiptap; let at; state.doc.descendants((node, pos) => { if (at === undefined && node.isText && node.text.includes(word)) at = pos + node.text.indexOf(word) + by }); state.selection = { ...state.selection, from: at, to: at, empty: true }; return session.getTopicPlace() }
        beforeEach(async () => {
            await record('whisperlivekit', 0, hello, old, next)
            await until(15)
            const stopped = session.stop()
            await vi.advanceTimersByTimeAsync(20_000)
            await stopped
            openFor(1)
        })
        const add = async (place, title = 'Zelt') => { const adding = session.addTopicAt(place, title); await vi.advanceTimersByTimeAsync(100); return adding }
        it('the speech is divided and no word is different, so it is no edit; removed, it is one again', async () => {
            const before = read(), words = before.filter(line => !line.endsWith(':')).join(' ')
            const place = put(next[2].split(' ')[2].replace(/\W/g, ''), 1)
            expect(place.isBegin).toBe(false)
            const { start, takeBack } = await add(place)
            expect(session.getTopics().map(({ own, isAbout }) => [own, isAbout])).toEqual([['Zelt', false]])
            expect(session.getTopics()[0].start).toBe(start)
            // The cursor is at the beginning of what goes on, and not in front of the next name
            expect(session.getTopicPlace()).toMatchObject({ isBegin: true, section: { start }, rest: place.rest })
            expect(tiptap.state.doc.nodeAt(tiptap.state.selection.from - 1).type.name).toBe('paragraph')
            expect(tiptap.state.doc.nodeAt(tiptap.state.selection.from - 1).plainText).toBe(place.rest)
            expect(read().filter(line => !line.endsWith(':') && !line.startsWith('#')).join(' ')).toBe(words)
            expect(tiptap.transactions.length).toBeGreaterThan(1)
            // In its heading: what stands there can be changed, and nothing new begins
            const [{ pos }] = session.getTopics()
            tiptap.commands.setTextSelection(pos + 2)
            expect([session.getTopicAtCursor()?.own, session.getTopicPlace()]).toEqual(['Zelt', null])
            expect(session.changeTopic('remove', session.getTopics()[0])).toBeTypeOf('function')
            expect(read()).toEqual(before)
            // Left in front of a name, the cursor goes to what was said
            const name = session.getSections().at(-1)
            tiptap.commands.setTextSelection(name.pos + 1)
            session.toSpoken()
            expect(tiptap.state.doc.nodeAt(tiptap.state.selection.from - 1).plainText).toBe(name.text)
            tiptap.commands.undo = () => false
            expect(takeBack()).toBe(false)
        })
        it('two in one speech, the later one first: removed in any order, the speech is one again', async () => {
            const before = read(), [early, late] = ['jetzt', 'Sommerfest']
            for (const order of [['Erstes', 'Zweites'], ['Zweites', 'Erstes']]) {
                await add(put(late, 1), 'Zweites')
                await add(put(early, 1), 'Erstes')
                expect(session.getTopics().map(({ own }) => own)).toEqual(['Erstes', 'Zweites'])
                for (const title of order) session.changeTopic('remove', session.getTopics().find(({ own }) => own === title))
                expect(read()).toEqual(before)
            }
        })
        it('somebody else has the document open: only the heading goes, because joining writes the text anew', async () => {
            await add(put(next[2].split(' ')[2].replace(/\W/g, ''), 1))
            const old = read()
            tiptap.extensionManager = { extensions: [{ name: 'collaborationCaret', options: { provider: { awareness: { getStates: () => new Map([[1, {}], [2, {}]]), getLocalState: () => ({}), setLocalState() {} } } } }] }
            session.changeTopic('remove', session.getTopics()[0])
            expect(read()).toEqual(old.filter(line => line !== '#### Zelt'))
        })
        it.each([['somebody else has it open', () => openFor(2)], ['nobody can tell', () => { tiptap.extensionManager = undefined }]])('%s: it begins with the whole passage, says so before, and no paragraph is written anew', async (name, tell) => {
            tell()
            const spoken = () => tiptap.state.doc.children.filter(node => node.type.name !== 'heading'), nodes = spoken(), word = next[2].split(' ')[2].replace(/\W/g, '')
            const place = put(word, 1), last = session.getSections().at(-1)
            expect(place).toMatchObject({ isPassage: true, isBegin: true, section: { start: last.start } })
            // The button stays where the cursor is
            expect([place.words.slice(0, 5), place.cursor.pos > place.pos]).toEqual([last.text.slice(0, 5), true])
            expect(await add(place)).toMatchObject({ start: last.start })
            expect([session.getTopics().map(({ own, start, isAbout }) => [own, start, isAbout]), spoken().every((node, i) => node === nodes[i])]).toEqual([[['Zelt', last.start, false]], true])
        })
        it('alone, also once others have gone again: exactly before every single word, and nothing is left of it afterwards', async () => {
            openFor(2)
            openFor(1)
            const before = read(), blocks = listBlocks(tiptap.state.doc).filter(({ node, text }) => node.type.name === 'paragraph' && !parseHeading(text) && text.includes(' ') && !text.startsWith('Scribe'))
            let count = 0
            for (const { pos, text } of blocks) {
                for (const { index, 0: word } of text.matchAll(/\S+/g)) {
                    for (const at of [index, index + word.length]) {
                        tiptap.commands.setTextSelection(pos + 1 + at)
                        const place = session.getTopicPlace()
                        expect([word, place.rest.startsWith(text.slice(index)), place.isPassage]).toEqual([word, true, undefined])
                    }
                    tiptap.commands.setTextSelection(pos + 1 + index)
                    expect(await add(session.getTopicPlace())).toBeTypeOf('object')
                    const own = tiptap.state.doc.children, h = own.findIndex(({ plainText }) => plainText === 'Zelt')
                    expect([word, own[h + 2].plainText]).toEqual([word, text.slice(index)])
                    session.changeTopic('remove', session.getTopics()[0])
                    expect(read()).toEqual(before)
                    count++
                }
            }
            expect(count).toBeGreaterThan(15)
        })
        it('somebody comes while the title is typed: nothing is divided, and the next Enter is for the whole passage', async () => {
            const word = next[2].split(' ')[2].replace(/\W/g, ''), place = put(word, 1), before = read()
            expect(place.isPassage).toBeUndefined()
            openFor(2)
            const adding = session.addTopicAt(place, 'Zelt')
            await vi.advanceTimersByTimeAsync(8000)
            expect([await adding, read()]).toEqual(['shared', before])
            expect(put(word, 1).isPassage).toBe(true)
        })
        it('at the beginning of a speech, the heading stands above it, and nothing is divided', async () => {
            const count = session.getSections().length
            const place = put(hello[2].split(' ')[0], 1)
            expect([place.isBegin, typeof await add(place), session.getSections().length]).toEqual([true, 'object', count])
        })
        it('nothing happens if the place is not there any more', async () => {
            const place = put(next[2].split(' ')[2].replace(/\W/g, ''), 1)
            tiptap.type(next[2].split(' ')[2].replace(/\W/g, ''), 'XX')
            expect([await add(place), session.getTopics()]).toEqual(['refused', []])
        })
    })
    it('after the end with somebody else in the document: it asks for their news before it decides, and finds the topic again', async () => {
        await record('whisperlivekit', 0, hello, old, next, [22, 2, 'Das Zelt hole ich am Freitag.'])
        await until(30)
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(20_000)
        await stopped
        session.changeTopic('begin', session.getSections().at(-1), 'Fest')
        const before = read(), place = session.getTopics()[0], setLocalState = vi.fn()
        tiptap.extensionManager = { extensions: [{ name: 'collaborationCaret', options: { provider: { awareness: { getStates: () => new Map([[1, {}], [2, {}]]), getLocalState: () => ({}), setLocalState } } } }] }
        const moving = session.moveTopic(place, 'earlier')
        await vi.advanceTimersByTimeAsync(100)
        expect([setLocalState.mock.calls.length, read()]).toEqual([1, before])
        // What they have typed arrives with the answer, and everything below it stands somewhere else now
        const word = hello[2].split(' ')[0]
        tiptap.type(word, `${word} wirklich`)
        await vi.advanceTimersByTimeAsync(7000)
        expect(await moving).toMatchObject({ begins: expect.any(Number) })
        expect(read()).not.toEqual(before)
        expect(read().join(' ')).toContain('wirklich')
        expect(session.getTopics()[0].start).toBeLessThan(place.start)
    })
    it.each([['somebody else has it open', () => openFor(2)], ['nobody can tell', () => {}]])('after the end, if %s, it goes by whole passages, and no spoken word is written anew', async (name, tell) => {
        await record('whisperlivekit', 0, hello, old, next, [20, 2, 'Das Zelt hole ich am Freitag. Wer hilft mir dabei?'], [26, 1, 'Ich komme mit. Dann reden wir noch über das Essen.'])
        await until(35)
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(20_000)
        await stopped
        const sections = session.getSections()
        session.changeTopic('begin', sections[1], 'Fest')
        tell()
        const spoken = () => tiptap.state.doc.children.filter(node => node.type.name !== 'heading')
        const nodes = spoken(), before = read(), topic = () => session.getTopics()[0]
        const move = async (direction) => {
            const moving = session.moveTopic(topic(), direction)
            await vi.advanceTimersByTimeAsync(8000)
            return moving
        }
        for (const { start } of sections.slice(2)) {
            expect(session.getTopicReach(topic())).toEqual({ earlier: true, later: true, isPassage: true })
            expect(await move('later')).toMatchObject({ begins: start, pos: topic().pos })
        }
        expect([session.getTopicReach(topic()).later, await move('later')]).toEqual([false, 'limit'])
        for (const _ of sections.slice(2)) await move('earlier')
        expect(read()).toEqual(before)
        await move('earlier')
        expect([topic().start, session.getTopicReach(topic()).earlier, await move('earlier')]).toEqual([sections[0].start, false, 'limit'])
        expect(spoken().every((node, i) => node === nodes[i])).toBe(true)
        // Alone again, by sentences
        openFor(1)
        expect(session.getTopicReach(topic())).toMatchObject({ later: true, isPassage: false })
        openFor(1)
        for (let i = 0; i < 20 && session.getTopicReach(topic()).later; i++) await move('later')
        expect(session.getSections().length).toBeGreaterThan(sections.length)
    })
    it('after the end as well, and the user can take back each step', async () => {
        await record('whisperlivekit', 0, hello, old, next)
        await until(15)
        session.addTopic('Fest', session.beginTopic())
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(20_000)
        await stopped
        openFor(1)
        tiptap.commands.undo = vi.fn(() => true)
        // Text joins what is less than half a second apart: two quick clicks are two steps all the same
        const seen = [], undoManager = { captureTimeout: 500, stopCapturing: () => seen.push(['step', tiptap.transactions.length]) }
        tiptap.state.plugins = [{ key: 'y-undo$', getState: () => ({ undoManager }) }]
        const { length } = tiptap.transactions
        const step = await session.moveTopic({ own: 'Fest' }, 'earlier')
        expect([seen, undoManager.captureTimeout]).toEqual([[['step', length], ['step', tiptap.transactions.length]], 500])
        expect(tiptap.transactions.length).toBeGreaterThan(length)
        expect([step.quote, step.takeBack(), tiptap.commands.undo.mock.calls.length]).toEqual(['Reden wir jetzt über das Sommerfest im Juli.', true, 1])
    })
    it('after the end up and down as far as people like, several topics in any order: what was said stays, and all the way back it is as before', async () => {
        await record('whisperlivekit', 0, hello, old, next, [20, 2, 'Das Zelt hole ich am Freitag. Wer hilft mir dabei?'], [26, 1, 'Ich komme mit. Dann reden wir noch über das Essen.'])
        await until(35)
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(20_000)
        await stopped
        openFor(1)
        const sections = session.getSections()
        session.changeTopic('begin', sections.at(-1), 'Essen')
        session.changeTopic('begin', session.getSections().at(-2), 'Zelt')
        const first = read(), spoken = lines => lines.filter(line => !line.endsWith(':') && !line.startsWith('#')).join(' ')
        const topic = own => session.getTopics().find(other => other.own === own)
        const go = async (own, direction) => { const moving = session.moveTopic(topic(own), direction); await vi.advanceTimersByTimeAsync(50); return moving }
        expect([session.getTopicReach(topic('Essen')), session.getTopicReach(topic('Zelt'))]).toEqual(Array(2).fill({ earlier: true, later: true, isPassage: false }))
        expect((await go('Essen', 'later')).quote).toBe('Dann reden wir noch über das Essen.')
        expect([session.getTopicReach(topic('Essen')).later, await go('Essen', 'later')]).toEqual([false, 'limit'])
        expect((await go('Zelt', 'later')).quote).toBe('Wer hilft mir dabei?')
        expect((await go('Zelt', 'later')).quote).toBe('Ich komme mit.')
        expect(session.getTopicReach(topic('Zelt')).later).toBe(false)
        expect((await go('Essen', 'earlier'))).toBe('limit')
        const count = {}
        for (const own of ['Zelt', 'Zelt', 'Zelt', 'Essen', 'Zelt', 'Essen', 'Essen']) { const step = await go(own, 'earlier'); if (typeof step !== 'string') { count[own] = (count[own] ?? 0) + 1; expect(topic(own).start).toBe(step.begins) } }
        expect([spoken(read()), session.getTopics().map(({ own }) => own)]).toEqual([spoken(first), ['Zelt', 'Essen']])
        for (let i = 0; i < count.Essen - 1; i++) await go('Essen', 'later')
        for (let i = 0; i < count.Zelt - 2; i++) await go('Zelt', 'later')
        expect(read()).toEqual(first)
    })
    it('somebody has given it another name in the text: that counts, and it cannot be taken back', async () => {
        await record('whisperlivekit', 0, hello, old, next)
        await until(10)
        const takeBack = session.addTopic('Fest', session.beginTopic())
        const heading = listBlocks(tiptap.state.doc).find(({ text }) => text === 'Fest')
        tiptap.view.dispatch(tiptap.state.tr.insertText('Sommer', heading.pos + 1, heading.pos + 1))
        await until(30)
        expect([session.topic.value, read().slice(-3)[0], takeBack()]).toEqual(['SommerFest', '#### SommerFest', false])
    })
    it.each([0, 4])('somebody types a heading into the text: the sentence before it still comes above, %s s late', async (delay) => {
        await record('whisperlivekit', delay, hello, old, next)
        await until(9)
        const { schema, tr, doc } = tiptap.state
        tiptap.view.dispatch(tr.insert(doc.content.size, [schema.nodes.heading.create({ level: 3 }, schema.text('F'))]))
        await until(11)
        const heading = listBlocks(tiptap.state.doc).find(({ text }) => text === 'F')
        tiptap.view.dispatch(tiptap.state.tr.insertText('est', heading.pos + 2, heading.pos + 2))
        await until(45)
        expect(read().filter(text => text !== 'Person 1:')).toEqual([said(hello, old), '### Fest', bare(next)])
    })
    it('a part of the overview that has landed below the last section is no topic', async () => {
        await record('whisperlivekit', 0, hello, old, next)
        await until(9)
        const { schema, tr, doc } = tiptap.state
        const node = (type, content, attrs) => schema.nodes[type].create(attrs ?? null, content)
        tiptap.view.dispatch(tr.insert(doc.content.size, [node('heading', schema.text('Overview'), { level: 2 }), node('heading', schema.text('Tasks'), { level: 4 }), node('bulletList', [node('listItem', [node('paragraph', schema.text('Ben: Gießen (00:00:03)'))])])]))
        await until(45)
        expect(read().filter(text => text === 'Person 1:')).toHaveLength(1)
        expect(session.topic.value).toBe(null)
    })
    it('a time in the title would be taken for a section', async () => {
        await record('whisperlivekit', 0, hello)
        await until(5)
        session.addTopic(' Fest (00:10:00 - 00:12:00) ', session.beginTopic())
        expect(read().at(-1)).toBe('#### Fest')
    })
    it('nobody has said anything: it is something somebody has written, so the file stays', async () => {
        await record('whisperlivekit', 0)
        await until(3)
        session.addTopic('Fest', session.beginTopic())
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(20_000)
        await stopped
        expect([files.remove.mock.calls.length, read()]).toEqual([0, ['#### Fest']])
    })
    it.each([0, 4])('the document does not open: it stands in the text on the page, and in the file, %s s late', async (delay) => {
        files.create = async () => { await vi.advanceTimersByTimeAsync(100); return { fileId: 7, title: 'Runde', path: '/x.md' } }
        window.OCA.Text.createEditor = async () => { throw new Error('no') }
        await record('whisperlivekit', delay, hello, old, next)
        await vi.advanceTimersByTimeAsync(6000)
        await until(10)
        const from = session.beginTopic()
        await until(12)
        session.addTopic('Fest', from)
        await until(14)
        session.addTopic('Zaun', session.beginTopic())()
        await until(45)
        session.addTopic('Allfälliges', session.beginTopic())
        expect(session.collectedText.value.split('\n\n').filter(line => /^(?:Fest|Zaun|Allfälliges)$/.test(line))).toEqual(['Fest', 'Allfälliges'])
        expect(session.getText({ isForMinutes: true })).not.toMatch(/^Fest$/m)
        const stopped = session.stop()
        await vi.advanceTimersByTimeAsync(20_000)
        await stopped
        expect(read()).toEqual(['Person 1:', said(hello, old), '#### Fest', 'Person 1:', bare(next), '#### Allfälliges'])
    })
})
