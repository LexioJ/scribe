import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, provide, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return { NcButton: { render() { return h('button', { type: 'button' }, this.$slots.default?.()) } }, NcLoadingIcon: { render: () => h('i') } }
})
vi.mock('../../src/utils/webmIndex.js', () => ({ fetchHead: vi.fn(async () => new Uint8Array()), lacksIndex: vi.fn(() => false), withIndex: vi.fn(async blob => blob), readAll: vi.fn(async (response, tell) => { tell(.4); return response.blob() }) }))

import { fetchHead, lacksIndex, withIndex } from '../../src/utils/webmIndex.js'
import { usePlayback } from '../../src/composables/usePlayback.js'
import { useFollowSound } from '../../src/composables/useFollowSound.js'
import { holdQuiet } from '../../src/utils/quiet.js'
import HearButton from '../../src/components/HearButton.vue'
import SoundPlayer from '../../src/components/SoundPlayer.vue'

/** What a browser does with a file of 100 seconds. Time passes with tick(). */
class FakeAudio extends EventTarget {
    static all = []
    static broken = new Set()
    static lengths = {}
    currentTime = 0; duration = NaN; readyState = 0; seeking = false; playbackRate = 1; paused = true; address = null; error = null
    constructor() { super(); FakeAudio.all.push(this) }
    tell(name) { this.dispatchEvent(new Event(name)) }
    hasAttribute() { return this.address !== null }
    removeAttribute() { this.address = null }
    load() { this.readyState = 0; this.currentTime = 0 }
    set src(address) {
        this.address = address
        this.readyState = this.currentTime = 0
        setTimeout(() => {
            if (this.address !== address) return
            if (FakeAudio.broken.has(address)) { this.error = { code: 4 }; return this.tell('error') }
            this.readyState = 4
            this.duration = FakeAudio.lengths[address] ?? 100
            this.tell('durationchange')
            this.tell('loadedmetadata')
        })
    }
    async play() { this.paused = false; this.tell('play') }
    pause() { if (this.paused) return; this.paused = true; this.tell('pause') }
    tick(seconds) {
        if (this.paused) return
        this.currentTime = Math.min(100, this.currentTime + seconds * this.playbackRate)
        this.tell('timeupdate')
        if (this.currentTime === 100) { this.paused = true; this.tell('pause'); this.tell('ended') }
    }
}
const audio = () => FakeAudio.all[0]
const sound = (fileId, path = `Scribe/${fileId}.webm`) => ({ fileId, path })
let sounds, files, playback, app, root, held, channels
const settle = async () => { await vi.advanceTimersByTimeAsync(5); await nextTick() }

beforeEach(async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    FakeAudio.all = []
    FakeAudio.broken = new Set()
    FakeAudio.lengths = {}
    lacksIndex.mockReset().mockReturnValue(false)
    fetchHead.mockReset().mockResolvedValue(new Uint8Array())
    vi.stubGlobal('Audio', FakeAudio)
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, blob: async () => new Blob(['old']) })))
    URL.createObjectURL = vi.fn(() => 'blob:1')
    URL.revokeObjectURL = vi.fn()
    held = []
    channels = []
    vi.stubGlobal('BroadcastChannel', class { constructor() { channels.push(this) } postMessage(data) { for (const other of channels) if (other !== this) other.onmessage?.({ data }) } close() { channels = channels.filter(other => other !== this) } })
    Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (name, options, work) => { held.push({ name }); await work(); held = held.filter(lock => lock.name !== name) }, query: async () => ({ held }) } })
    sounds = [sound(8)]
    files = { lookForSounds: vi.fn(async () => ({ sounds, hasNone: sounds.length === 0 })), url: path => `/dav/${path}` }
    root = document.body.appendChild(document.createElement('div'))
})
afterEach(() => {
    app?.unmount()
    root.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    delete navigator.locks
})
/** @param {Function} render what is on the page */
async function mount(render = () => null, more = () => {}) {
    app = createApp({ setup() { playback = usePlayback(files); provide('scribePlayback', playback); more(); return render } })
    app.mount(root)
    await playback.open(7)
}

describe('the sound of a transcript', () => {
    it('is neither loaded nor played before somebody presses "Play"', async () => {
        await mount()
        playback.seekSection(40)
        await settle()
        expect([playback.sounds.value.length, FakeAudio.all.length, fetchHead.mock.calls.length, playback.position.value]).toEqual([1, 0, 0, 40])
        playback.toggle()
        await settle()
        expect([audio().address, audio().currentTime, playback.isPlaying.value, playback.seconds.value]).toEqual(['/dav/Scribe/8.webm', 39, true, 100])
    })
    it('without one that this user may read, nothing happens', async () => {
        sounds = []
        await mount()
        await playback.play()
        expect([FakeAudio.all.length, playback.hasTimes.value]).toEqual([0, false])
    })
    it('plays on after a jump if it was playing, and otherwise waits', async () => {
        await mount()
        playback.play(); await settle()
        playback.seekSection(60)
        expect([audio().currentTime, audio().paused]).toEqual([59, false])
        playback.toggle()
        playback.seekSection(20)
        expect([audio().currentTime, audio().paused]).toEqual([19, true])
        playback.seekSection(.4)
        expect([playback.position.value, audio().currentTime]).toEqual([.4, 0])
    })
    describe('a section begins a second earlier, so that its first word is whole, and the place shown is its beginning', () => {
        const both = () => [playback.position.value, audio().currentTime]
        beforeEach(async () => { await mount(); playback.play(); await settle(); playback.pause() })
        it('while that second plays the place stands still, and then it goes on with the sound', async () => {
            playback.seekSection(40)
            expect(both()).toEqual([40, 39])
            playback.play(); await settle()
            const seen = []
            for (const by of [.25, .25, .25, .25, .25, .25]) { audio().tick(by); seen.push(playback.position.value) }
            expect(seen).toEqual([40, 40, 40, 40, 40.25, 40.5])
        })
        it('5 seconds back count from what is heard, and if nothing plays from what is shown', async () => {
            playback.seekSection(40)
            playback.skip(-5)
            expect(both()).toEqual([35, 35])
            playback.seekSection(40)
            playback.play(); await settle()
            audio().tick(.5)
            playback.skip(-5)
            expect(both()).toEqual([34.5, 34.5])
            playback.stop()
            playback.seekSection(40)
            playback.play(); await settle()
            audio().tick(.5)
            playback.stop()
            playback.skip(-5)
            expect(both()).toEqual([34.5, 34.5])
        })
        it('stopped within that second: it begins anew, and the place does not jump back', async () => {
            playback.seekSection(40)
            playback.play(); await settle()
            audio().tick(.5)
            playback.stop()
            playback.resume(); await settle()
            expect(both()).toEqual([40, 39])
            audio().tick(5)
            playback.stop()
            playback.resume(); await settle()
            expect(both()).toEqual([42, 42])
        })
        it('a drag goes exactly there, also right after it', async () => {
            playback.seekSection(40)
            playback.seek(39.6)
            expect(both()).toEqual([39.6, 39.6])
            playback.play(); await settle()
            audio().tick(.1)
            expect(playback.position.value).toBeCloseTo(39.7)
        })
        it('"Listen" shows the beginning as well, and a new title in that second changes nothing', async () => {
            playback.playPart({ id: 'a', from: 40, to: 50 }); await settle()
            audio().tick(.5)
            expect(playback.position.value).toBe(40)
            sounds = [sound(8, 'Scribe/Budget.webm')]
            playback.refresh(); await settle()
            expect([playback.position.value, playback.isPlaying.value]).toEqual([40, true])
            audio().tick(1)
            expect(playback.position.value).toBeCloseTo(40.5)
        })
        it('if the browser cannot get near it, the place is the one that is heard', async () => {
            playback.seekSection(40)
            playback.play(); await settle()
            audio().currentTime = 12
            audio().tell('timeupdate')
            expect(playback.position.value).toBe(12)
        })
        it('at the very beginning and at the end', async () => {
            playback.seekSection(0)
            expect(both()).toEqual([0, 0])
            playback.seekSection(100)
            expect(both()).toEqual([100, 99])
            playback.play(); await settle()
            expect(both()).toEqual([100, 99]) // not from the beginning: the last second is what was chosen
        })
    })
    it('after a stop it goes on two seconds earlier, after a jump exactly there, and never before the beginning', async () => {
        await mount()
        playback.toggle(); await settle()
        audio().tick(30)
        playback.toggle()
        expect(playback.position.value).toBe(30)
        playback.toggle(); await settle()
        expect([audio().currentTime, audio().paused]).toEqual([28, false])
        playback.toggle()
        playback.seekSection(50)
        playback.toggle(); await settle()
        expect(audio().currentTime).toBe(49)
        playback.toggle()
        playback.skip(-100)
        playback.toggle(); await settle()
        audio().tick(1)
        playback.toggle()
        playback.toggle(); await settle()
        expect(audio().currentTime).toBe(0)
    })
    it('a passage ends by itself, right at its end', async () => {
        await mount()
        playback.playPart({ id: 'a', from: 10, to: 12 }); await settle()
        expect([audio().currentTime, playback.isPart('a'), playback.isPart('b')]).toEqual([9, true, false])
        audio().tick(2.8)
        expect(playback.isPlaying.value).toBe(true)
        await vi.advanceTimersByTimeAsync(150)
        expect(playback.isPlaying.value).toBe(true)
        await vi.advanceTimersByTimeAsync(60)
        expect([playback.isPlaying.value, playback.part.value]).toEqual([false, null])
        playback.play(); await settle()
        audio().tick(20)
        expect(playback.isPlaying.value).toBe(true)
    })
    it('at the end it begins anew', async () => {
        await mount()
        playback.play(); await settle()
        audio().tick(200)
        expect(playback.isPlaying.value).toBe(false)
        playback.play(); await settle()
        expect([audio().currentTime, playback.isPlaying.value]).toEqual([0, true])
    })
    it('several parts of a dictation follow one another, and their times say nothing', async () => {
        sounds = [sound(8), sound(9)]
        await mount()
        expect(playback.hasTimes.value).toBe(false)
        playback.play(); await settle()
        audio().tick(200); await settle()
        expect([playback.index.value, audio().address, playback.isPlaying.value]).toEqual([1, '/dav/Scribe/9.webm', true])
        audio().tick(200); await settle()
        expect(playback.isPlaying.value).toBe(false)
    })
    it('pressed again while it is loading: it does not begin', async () => {
        await mount()
        playback.toggle()
        playback.toggle()
        await settle()
        expect([playback.isPlaying.value, playback.isLoading.value, audio()?.paused ?? true]).toEqual([false, false, true])
    })
    it('recordings from before get their list of places only on the page', async () => {
        lacksIndex.mockReturnValue(true)
        await mount()
        // From the beginning it plays at once, and the whole file comes beside it
        playback.play(); await settle()
        expect([audio().address, playback.isPlaying.value, playback.loadedShare.value]).toEqual(['/dav/Scribe/8.webm', true, null])
        audio().tick(3)
        playback.toggle()
        playback.play(); await settle()
        expect([audio().address, audio().currentTime]).toEqual(['/dav/Scribe/8.webm', 3])
        playback.seekSection(60); await settle(); await settle()
        expect([withIndex.mock.calls.length, audio().address, audio().currentTime, playback.isPlaying.value]).toEqual([1, 'blob:1', 59, true])
        playback.close()
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:1')
    })
    it('… and are loaded once, however often somebody presses', async () => {
        lacksIndex.mockReturnValue(true)
        const loads = []
        vi.stubGlobal('fetch', vi.fn((address, { signal } = {}) => new Promise((resolve) => { loads.push({ signal, end: () => resolve({ ok: true, blob: async () => new Blob(['old']) }) }) })))
        await mount()
        for (const from of [10, 20, 30]) { playback.playPart({ id: 'a', from, to: from + 5 }); await settle() }
        playback.toggle(); await settle()
        expect([loads.length, playback.isLoading.value]).toEqual([1, false])
        playback.play(); await settle()
        loads[0].end(); await settle()
        expect([loads.length, playback.isPlaying.value, URL.createObjectURL.mock.calls.length]).toEqual([1, true, 1])
        // Another transcript: nobody needs the rest of it
        await playback.open(7)
        playback.play(); await settle()
        playback.close()
        expect([loads.length, loads[1].signal.aborted]).toEqual([2, true])
    })
    it('Firefox makes up a length for them: nobody is sent to the beginning because of it', async () => {
        lacksIndex.mockReturnValue(true)
        FakeAudio.lengths = { '/dav/Scribe/8.webm': 4 }
        await mount()
        playback.play(); await settle()
        expect([playback.isPlaying.value, playback.seconds.value]).toEqual([true, null])
        playback.seekSection(60); await settle(); await settle()
        expect([audio().address, audio().currentTime, playback.seconds.value]).toEqual(['blob:1', 59, 100])
    })
    it('… and the page tells how much is there, as long as somebody waits', async () => {
        lacksIndex.mockReturnValue(true)
        let end
        vi.stubGlobal('fetch', vi.fn(() => new Promise((resolve) => { end = () => resolve({ ok: true, blob: () => new Promise(() => {}) }) })))
        await mount()
        playback.seekSection(30)
        playback.play(); await settle()
        expect([playback.isLoading.value, playback.loadedShare.value]).toEqual([true, 0])
        end(); await settle()
        expect(playback.loadedShare.value).toBe(.4)
        playback.toggle()
        expect(playback.loadedShare.value).toBe(null)
    })
    it('with its places it is never loaded as a whole, and nobody waits for the look at its beginning', async () => {
        fetchHead.mockReturnValue(new Promise(() => {}))
        await mount()
        playback.play(); await settle()
        expect([playback.isPlaying.value, fetch.mock.calls.length]).toEqual([true, 0])
    })
    it('a load that has failed is tried again with the next press', async () => {
        lacksIndex.mockReturnValue(true)
        fetch.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline'))
        await mount()
        playback.seekSection(30)
        playback.play(); await settle()
        expect(playback.problem.value).toBe('unplayable')
        playback.play(); await settle()
        expect(playback.isPlaying.value).toBe(true)
    })
    it('a new title: it plays on from the same place', async () => {
        await mount()
        playback.play(); await settle()
        audio().tick(30)
        sounds = [sound(8, 'Scribe/Budget.webm')]
        playback.refresh(); await settle()
        expect([audio().address, audio().currentTime, playback.isPlaying.value]).toEqual(['/dav/Scribe/Budget.webm', 30, true])
    })
    it('… and lets go of the file before: Nextcloud locks it as long as somebody listens', async () => {
        let letGo
        files.beforeSoundMoves = (work) => { letGo = work }
        await mount()
        letGo(8)
        expect(playback.isLoading.value).toBe(false)
        playback.play(); await settle()
        audio().tick(30)
        // The sound of another transcript, whose title was changed just before
        letGo(99)
        expect(playback.isPlaying.value).toBe(true)
        letGo(8)
        expect([audio().address, playback.isPlaying.value, playback.isLoading.value, playback.position.value]).toEqual([null, false, true, 30])
        sounds = [sound(8, 'Scribe/Budget.webm')]
        playback.refresh(); await settle()
        expect([audio().address, audio().currentTime, playback.isPlaying.value]).toEqual(['/dav/Scribe/Budget.webm', 30, true])
        letGo(8)
        playback.toggle()
        playback.refresh(); await settle()
        expect(playback.isPlaying.value).toBe(false)
    })
    it('… also of an old one that is still loading', async () => {
        lacksIndex.mockReturnValue(true)
        let signal
        vi.stubGlobal('fetch', vi.fn((address, options) => { signal = options.signal; return new Promise(() => {}) }))
        let letGo
        files.beforeSoundMoves = (work) => { letGo = work }
        await mount()
        playback.play(); await settle()
        letGo(8)
        expect([signal.aborted, playback.isLoading.value]).toEqual([true, true])
        sounds = [sound(8, 'Scribe/Budget.webm')]
        playback.refresh(); await settle()
        expect(fetch.mock.lastCall[0]).toBe('/dav/Scribe/Budget.webm')
    })
    it('another sound arrives for the same transcript: it plays on', async () => {
        await mount()
        playback.play(); await settle()
        audio().tick(30)
        sounds = [sound(8), sound(9)]
        playback.refresh(); await settle()
        expect([playback.sounds.value.length, playback.isPlaying.value, playback.position.value]).toEqual([2, true, 30])
    })
    it('right after a recording the first answer may come last, and does not know the sound yet', async () => {
        await mount()
        let answer
        files.lookForSounds.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve }))
        const opening = playback.open(7)
        await playback.refresh()
        expect(playback.sounds.value).toHaveLength(1)
        answer({ sounds: [], hasNone: true })
        await opening
        expect(playback.sounds.value).toHaveLength(1)
    })
    it('renamed in Files meanwhile: looks once where it is', async () => {
        await mount()
        FakeAudio.broken.add('/dav/Scribe/8.webm')
        sounds = [sound(8, 'Ton/Neu.webm')]
        playback.play(); await settle(); await settle()
        expect([audio().address, playback.isPlaying.value, playback.problem.value]).toEqual(['/dav/Ton/Neu.webm', true, null])
    })
    it.each([['deleted', [], 'gone'], ['of a kind this browser does not know', [sound(8)], 'unplayable']])('%s: says so', async (name, now, problem) => {
        await mount()
        FakeAudio.broken.add('/dav/Scribe/8.webm')
        sounds = now
        playback.play(); await settle()
        expect([playback.isPlaying.value, playback.isLoading.value, playback.problem.value]).toEqual([false, false, problem])
    })
    it('another transcript: the sound of the first one ends, also if it was only on its way', async () => {
        await mount()
        playback.play()
        sounds = [sound(20)]
        await playback.open(19); await settle()
        expect([playback.isPlaying.value, audio()?.address ?? null, playback.position.value]).toEqual([false, null, 0])
    })
})

describe('the loudspeaker never gets into a recording', () => {
    it('one that begins in another window stops it', async () => {
        await mount()
        playback.play(); await settle()
        const release = holdQuiet()
        expect(audio().paused).toBe(true)
        playback.play(); await settle()
        expect([audio().paused, playback.problem.value]).toEqual([true, 'recording'])
        release(); await settle()
        playback.play(); await settle()
        expect([audio().paused, playback.problem.value]).toEqual([false, null])
    })
})

describe('the button in the forms for a name', () => {
    const passage = ref({ from: 10, to: 20 })
    const button = () => root.querySelector('button')
    beforeEach(async () => { passage.value = { from: 10, to: 20 }; await mount(() => passage.value && h(HearButton, passage.value)); await nextTick() })
    const label = () => button().textContent.replace(/\s+/g, ' ').trim()

    it('plays the passage, and stops it', async () => {
        expect(label()).toBe('Listen · 10 sec')
        button().click(); await settle()
        expect([audio().currentTime, label()]).toEqual([9, 'Stop · 10 sec'])
        button().click(); await settle()
        expect([audio().paused, label()]).toEqual([true, 'Listen · 10 sec'])
    })
    it.each([['about somebody else', { from: 50, to: 60 }], ['closed', null]])('the form is %s: it ends', async (name, next) => {
        button().click(); await settle()
        passage.value = next; await settle()
        expect(audio().paused).toBe(true)
    })
    it('without a sound it says so in its place, but only if that is certain', async () => {
        sounds = []
        await playback.open(7); await nextTick()
        expect([button(), root.textContent]).toEqual([null, 'There is no audio recording of this transcript.'])
        // Somebody else's transcript, or two sounds that may be the one
        files.lookForSounds.mockResolvedValueOnce({ sounds: [], hasNone: false })
        await playback.open(7); await nextTick()
        expect([button(), root.textContent]).toEqual([null, ''])
    })
})

describe('the player', () => {
    const moved = vi.fn()
    beforeEach(async () => { moved.mockClear(); await mount(() => h(SoundPlayer, { playback, speaker: 'Eva', expectedSeconds: 3600, title: 'Budget', onMoved: moved })); await nextTick() })
    const slider = () => root.querySelector('input')
    const press = async (key) => { slider().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })); await nextTick() }

    it('goes 5 seconds or a minute with the keys, and tells the time and who speaks', async () => {
        for (const key of ['PageUp', 'PageUp', 'ArrowRight', 'ArrowLeft', 'ArrowUp']) await press(key)
        expect([playback.position.value, slider().getAttribute('aria-valuetext'), playback.isPlaying.value]).toEqual([125, '2 minutes 5 seconds, Eva', false])
        for (const key of ['PageDown', 'PageDown', 'PageDown']) await press(key)
        expect(playback.position.value).toBe(0)
        expect(moved).toHaveBeenCalledTimes(8)
    })
    it('the last movement of the handle counts, also if the browser cannot get there yet', async () => {
        root.querySelector('button').click(); await settle()
        root.querySelector('button').click(); await settle()
        slider().value = '80'
        slider().dispatchEvent(new Event('input'))
        // The server has not sent that part so far: the browser goes as far as it can, and tells it
        audio().currentTime = 66
        audio().tell('timeupdate'); await nextTick()
        expect([playback.position.value, Number(slider().value)]).toEqual([80, 80])
        // "Play" tries it once more, and from then on it is the place that is really heard
        root.querySelector('button').click(); await settle()
        expect(audio().currentTime).toBe(80)
        audio().tick(3); await nextTick()
        expect(playback.position.value).toBe(83)
    })
    it('tells the beginning of what was chosen, in the slider and for a screen reader, and the key goes from what is heard', async () => {
        playback.seekSection(40)
        playback.play(); await settle()
        audio().tick(.5); await nextTick()
        expect([slider().value, slider().getAttribute('aria-valuetext')]).toEqual(['40', '0 minutes 40 seconds, Eva'])
        slider().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' })); await nextTick()
        expect([audio().currentTime, slider().value]).toEqual([44.5, '44.5'])
    })
    it('says nothing new while it plays: a screen reader would speak over it', async () => {
        const [play, back] = root.querySelectorAll('button')
        play.click(); await settle()
        const before = slider().getAttribute('aria-valuetext')
        audio().tick(30); await nextTick()
        expect([slider().value, slider().getAttribute('aria-valuetext')]).toEqual(['30', before])
        expect(root.querySelector('.player__time').textContent).toContain('00:00:30')
        back.click(); await nextTick()
        expect([audio().currentTime, slider().getAttribute('aria-valuetext')]).toEqual([25, '0 minutes 25 seconds, Eva'])
    })
    it('says why nothing plays', async () => {
        const release = holdQuiet(); await settle()
        root.querySelector('button').click(); await settle()
        expect(root.querySelector('.player__problem').textContent).toContain('recording in another window')
        release()
    })
})

describe('the text follows', () => {
    const SECTIONS = [{ start: 0, end: 9, name: 'Eva', key: 'e' }, { start: 10, end: 30, name: 'Paul', key: 'p' }, { start: 35, end: 60, name: 'Eva', key: 'e' }]
    const THREE = [...SECTIONS]
    let page, content, follow, scrolls, resized
    beforeEach(async () => {
        resized = []
        vi.stubGlobal('ResizeObserver', class { constructor(tell) { resized.push(tell) } observe() {} unobserve() {} disconnect() {} })
        // jsdom knows no layout: every section is 500 px high, the window 400
        page = document.body.appendChild(document.createElement('main'))
        page.style.overflowY = 'auto'
        page.innerHTML = `<div tabindex="0" contenteditable="true">${SECTIONS.map(() => '<p><strong>x</strong> <em>(00:00:00 - 00:00:01)</em></p>').join('')}</div>`
        content = page.firstChild
        let top = 0
        scrolls = []
        Object.defineProperties(page, { scrollHeight: { value: 1500 }, clientHeight: { value: 400 }, scrollTop: { get: () => top, set: (y) => { top = y } } })
        page.getBoundingClientRect = () => ({ top: 0, bottom: 400, left: 0 })
        page.scrollTo = ({ top: y }) => { top = Math.max(0, y); scrolls.push(Math.round(top)) }
        window.innerHeight = 400
        window.matchMedia = () => ({ matches: true })
        ;[...content.children].forEach((element, i) => { element.getBoundingClientRect = () => ({ top: i * 500 - top, bottom: (i + 1) * 500 - top }); element.getClientRects = () => [1] })
        await mount(undefined, () => { follow = useFollowSound({ playback, content: ref(content), page: ref(page), holder: ref(page), getSections: () => SECTIONS, getElement: (section) => content.children[SECTIONS.indexOf(section)] }) })
    })
    afterEach(() => page.remove())
    const at = async (seconds) => { audio().currentTime = seconds; audio().tell('timeupdate'); await nextTick(); await vi.advanceTimersByTimeAsync(800) }

    it('knows the section, and brings every one to the upper middle', async () => {
        expect(follow.now.value).toBe(null)
        playback.play(); await settle()
        await at(10.9) // "0:10" may be nearly 11: nobody is marked before they speak
        expect(follow.now.value.name).toBe('Eva')
        scrolls.length = 0
        await at(11) // the second one begins at 500 px
        expect([follow.now.value.name, scrolls]).toEqual(['Paul', [405]])
        await at(13) // 50 px further, that is still in the middle
        expect(scrolls).toHaveLength(1)
        await at(20) // the end of a long one would lie below the window
        expect(scrolls).toEqual([405, 630])
        await at(34) // a pause: the last one stays
        expect(follow.now.value.start).toBe(10)
        await at(36)
        expect([follow.now.value.start, scrolls.at(-1)]).toEqual([35, 880])
    })
    it('marks what was chosen from the click on, also while the second before it plays', async () => {
        playback.seekSection(10)
        follow.choose(10, 1)
        await nextTick()
        const seen = [follow.now.value.name]
        playback.play(); await settle()
        for (let i = 0; i < 6; i++) { audio().tick(.25); await nextTick(); seen.push(follow.now.value.name) }
        expect(seen).toEqual(Array(7).fill('Paul'))
        expect(playback.position.value).toBe(10.5)
    })
    describe('short passages, one after the other', () => {
        // From a real recording: [heading, where the voice begins in the sound, who]
        const SPOKEN = [[24, 24.1, 'Sonja'], [26, 25.5, 'Tobias'], [26, 26.5, 'Gerhard'], [31, 30.4, 'Katrin']]
        beforeEach(() => { SECTIONS.splice(0, 3, ...SPOKEN.map(([start,, name]) => ({ start, end: start, name, key: name }))) })
        afterEach(() => { SECTIONS.splice(0, 4, ...THREE) })
        async function listen(speed, from) {
            playback.setRate(speed)
            playback.play(); await settle()
            await at(from)
            const marked = []
            // The browser tells the place four times a second, and the sound goes on in between
            for (let ms = 0; audio().currentTime < 33; ms += 10) {
                audio().currentTime += .01 * speed
                if (ms % 250 === 0) audio().tell('timeupdate')
                await vi.advanceTimersByTimeAsync(10)
                const name = follow.now.value?.name
                if (marked.at(-1)?.name !== name) marked.push({ name, at: audio().currentTime })
            }
            return marked
        }
        it.each([1, 1.5, 2])('at %s×, each is marked, also two in the same second, and for half a second at least', async (speed) => {
            const marked = await listen(speed, 24.5)
            expect(marked.map(({ name }) => name)).toEqual(['Sonja', 'Tobias', 'Gerhard', 'Katrin'])
            marked.forEach(({ at }, i) => expect(Math.abs(at - [25, 26.5, 27, 32][i])).toBeLessThan(.06))
        })
        it('whoever has gone to the first of two in one second hears and sees that one first', async () => {
            playback.play(); await settle()
            playback.seekSection(26)
            follow.choose(26, 1)
            const seen = []
            for (let i = 0; i < 8; i++) { audio().tick(.25); await nextTick(); seen.push([playback.position.value, follow.now.value.name]) }
            expect(seen).toEqual([26, 26, 26, 26, 26.25, 26.5, 26.75, 27].map(at => [at, at < 27 ? 'Tobias' : 'Gerhard']))
        })
        it('… and to the second one: it stays marked', async () => {
            playback.play(); await settle()
            playback.seekSection(26)
            follow.choose(26, 2)
            for (let i = 0; i < 8; i++) { audio().tick(.25); await nextTick(); expect(follow.now.value.name).toBe('Gerhard') }
        })
        it('whoever goes back from there hears the one before, and sees it until it is over', async () => {
            playback.play(); await settle()
            playback.seekSection(31)
            follow.choose(31, 3)
            audio().tick(1.25); await nextTick()
            expect(follow.now.value.name).toBe('Katrin')
            playback.skip(-5); await nextTick()
            expect(follow.now.value.name).toBe('Sonja')
            await at(31.5)
            expect(follow.now.value.name).toBe('Gerhard')
        })
        it('whoever goes back before a section they had chosen: when the sound passes its beginning, the mark does not jump ahead for a moment', async () => {
            playback.play(); await settle()
            playback.seekSection(31)
            follow.choose(31, 3)
            audio().tick(1.25); await nextTick()
            playback.skip(-5); await nextTick()
            const seen = []
            for (const time of [30.5, 30.75, 31, 31.25, 31.9, 32.1]) { await at(time); seen.push(follow.now.value.name) }
            expect(seen).toEqual([...Array(5).fill('Gerhard'), 'Katrin'])
        })
        it('a place in the first second of a section belongs to that section, also during the second before', async () => {
            playback.play(); await settle()
            playback.seekSection(31.4)
            const seen = []
            for (let i = 0; i < 7; i++) { audio().tick(.25); await nextTick(); seen.push(follow.now.value.name) }
            expect(seen).toEqual(Array(7).fill('Katrin'))
        })
        it('the block moves from one to the other', async () => {
            playback.play(); await settle()
            const places = []
            for (const time of [26.6, 27.1]) { await at(time); places.push(follow.block.value.top) }
            expect(new Set(places).size).toBe(2)
        })
    })
    const wheel = () => page.dispatchEvent(new Event('wheel'))
    const type = () => content.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }))
    it.each([
        ['has scrolled', wheel, true],
        ['clicks into the text', () => click(), true],
        ['writes there', type, true],
        ['has the cursor there', () => content.focus(), false],
        ['only moves the mouse', () => page.dispatchEvent(new Event('mousemove')), false],
    ])('whoever %s', async (name, act, isLeft) => {
        content.focus()
        playback.play(); await settle()
        await at(1.5)
        const before = scrolls.length
        act()
        await at(20)
        expect([scrolls.length === before, follow.isAway.value]).toEqual([isLeft, isLeft])
        if (!isLeft) return
        follow.goToNow()
        expect([scrolls.at(-1), follow.isAway.value, document.activeElement === content]).toEqual([630, false, true])
    })
    const press = () => content.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, button: 0 }))
    const release = () => document.body.dispatchEvent(new MouseEvent('pointerup', { bubbles: true }))
    const click = () => { press(); release() }
    async function mark(is) {
        const selection = document.getSelection()
        is ? selection.selectAllChildren(content.children[1]) : selection.removeAllRanges()
        document.dispatchEvent(new Event('selectionchange'))
        await nextTick()
    }
    it.each([
        ['holds the button of the mouse', press, release],
        ['has marked something', () => mark(true), () => mark(false)],
    ])('whoever %s keeps the text where it is, however long that takes', async (name, begin, end) => {
        playback.play(); await settle()
        await at(12)
        const { length } = scrolls
        await begin()
        await vi.advanceTimersByTimeAsync(20_000)
        await at(20) // low in a long section, and still in sight
        await at(20.5)
        expect(scrolls).toHaveLength(length)
        await end()
        await at(20.7) // they may go on with something
        expect(scrolls).toHaveLength(length)
        await vi.advanceTimersByTimeAsync(3000)
        await at(21)
        await at(21.2)
        expect(scrolls.length).toBeGreaterThan(length)
    })
    it('"Go to what you hear" counts more than something that is still marked', async () => {
        playback.play(); await settle()
        await mark(true)
        await at(50)
        expect([scrolls, follow.isAway.value]).toEqual([[], true])
        follow.goToNow()
        expect(scrolls).toHaveLength(1)
        await mark(false)
    })
    it.each([['a turn of the wheel', wheel, 3000], ['a click into the text', click, 3000], ['the last letter', type, 5000]])('after %s it goes on by itself, once the place is in sight again', async (name, act, ms) => {
        playback.play(); await settle()
        await at(1.5)
        act()
        await at(20)
        await vi.advanceTimersByTimeAsync(10_000)
        await at(20.5) // out of sight, however long ago it was
        expect([scrolls, follow.isAway.value]).toEqual([[], true])
        page.scrollTop = 600
        act()
        await vi.advanceTimersByTimeAsync(ms - 900)
        await at(21) // too early: maybe they are not done yet
        await at(11)
        expect(scrolls).toEqual([])
        page.scrollTop = 650
        await at(36)
        await at(36.1)
        expect(scrolls).toEqual([900])
    })
    it('whoever starts the sound anew wants to read along, also right after a click', async () => {
        playback.play(); await settle()
        await at(1.5)
        click()
        await at(20)
        expect([scrolls, follow.isAway.value]).toEqual([[], true])
        playback.toggle(); playback.toggle(); await settle()
        await at(20)
        expect(scrolls).toEqual([580]) // two seconds earlier
    })
    it.each([
        ['that scrolls with the text', form => page.append(form), false],
        ['in a window beside a name', (form) => { const box = document.body.appendChild(document.createElement('div')); box.className = 'v-popper__popper'; box.append(form) }, false],
        ['somewhere else', form => document.body.append(form), true],
    ])('whoever works in a form %s keeps it where it is', async (name, put, isMoving) => {
        const form = document.createElement('form')
        form.innerHTML = '<input>'
        put(form)
        playback.play(); await settle()
        form.firstChild.focus()
        await at(20)
        expect([scrolls.length > 0, follow.isAway.value]).toEqual([isMoving, !isMoving])
        form.firstChild.blur()
        await at(20.2) // done: it goes on
        expect(scrolls).toHaveLength(1)
        ;(form.closest('.v-popper__popper') ?? form).remove()
    })
    it('the block never reaches beyond the edge, otherwise the text could be scrolled sideways', async () => {
        Object.defineProperty(page, 'clientWidth', { value: 400 })
        content.firstChild.getBoundingClientRect = () => ({ top: 0, bottom: 500, left: 14, width: 378 })
        playback.play(); await settle()
        await at(1.5)
        expect(follow.block.value).toMatchObject({ left: 2, width: 398 })
    })
    it('Tab and Esc in the text are no letters', async () => {
        playback.play(); await settle()
        await at(1.5)
        for (const key of ['Tab', 'Escape']) content.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
        await at(20)
        expect(scrolls).toEqual([630])
    })
    it('"Listen" in a form moves nothing: the form would go with it', async () => {
        playback.playPart({ id: 1, from: 20, to: 30 }); await settle()
        await at(22)
        expect([follow.now.value.name, scrolls]).toEqual(['Paul', []])
    })
    it('a letter above it: the block stays with its section, although the place of the section is an old one until it is read again', async () => {
        playback.play(); await settle()
        await at(12)
        const [first, second] = content.children
        const before = follow.block.value
        first.append('x') // the place of the second one now leads into a text
        const real = content.children
        Object.defineProperty(content, 'children', { configurable: true, get: () => [first, second.querySelector('em').firstChild, real[2]] })
        second.getBoundingClientRect = () => ({ top: 530 - page.scrollTop, bottom: 1030 - page.scrollTop, left: 0, width: 0 })
        for (const tell of resized) tell()
        expect(follow.block.value.top - before.top).toBe(30)
        delete content.children
    })
    it('the line of the search has opened above the text: the block follows, although the text is as large as before', async () => {
        playback.play(); await settle()
        await at(12)
        const { top } = follow.block.value
        content.children[1].getBoundingClientRect = () => ({ top: 547 - page.scrollTop, bottom: 1047 - page.scrollTop, left: 0, width: 0 })
        follow.measure()
        expect(follow.block.value).toMatchObject({ top: top + 47, isMoving: false })
    })
    it('one block behind the section, from its name to its end, and none after the end of the sound', async () => {
        expect(follow.block.value).toBe(null)
        playback.play(); await settle()
        await at(1.5)
        expect(follow.block.value).toMatchObject({ top: -4, height: 508, isMoving: false })
        await at(12)
        expect(follow.block.value).toMatchObject({ top: 496, height: 508 })
        audio().tick(100); await nextTick(); await nextTick()
        expect(follow.block.value).toBe(null)
    })
    describe('one mark at a time: the block', () => {
        const click = (detail = 1) => content.firstChild.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
        const choose = async (start, index) => { playback.seekSection(start); follow.choose(start, index); await nextTick(); await nextTick() }
        it('stands behind a section somebody has chosen, also as long as nothing plays', async () => {
            await choose(10, 1)
            expect(follow.block.value).toMatchObject({ top: 496 })
        })
        it('also behind the end of a sound that is shorter than the text', async () => {
            playback.play(); await settle()
            audio().tick(100); await nextTick()
            FakeAudio.lengths['/dav/Scribe/8.webm'] = 20
            playback.seconds.value = 20
            await choose(35, 2)
            expect([follow.now.value.start, follow.block.value?.top]).toEqual([35, 996])
        })
        it('goes with a click into the text, but not with the second one of a double click, and comes back with the same section', async () => {
            await choose(10, 1)
            click(2)
            expect(follow.block.value).toBeTruthy()
            click()
            expect([follow.block.value, follow.now.value.name]).toEqual([null, 'Paul'])
            await choose(10, 1)
            expect(follow.block.value).toBeTruthy()
        })
        it.each([['a letter', { key: 'a' }, true], ['an arrow key', { key: 'ArrowDown' }, false], ['Ctrl and C', { key: 'c', ctrlKey: true }, false]])('%s in the text', async (name, key, isGone) => {
            await choose(10, 1)
            content.dispatchEvent(new KeyboardEvent('keydown', { ...key, bubbles: true }))
            expect(follow.block.value === null).toBe(isGone)
        })
        it('stays as long as the sound plays, also after a click, and comes back with it', async () => {
            await choose(10, 1)
            click()
            playback.play(); await settle(); await nextTick()
            expect(follow.block.value).toBeTruthy()
            click()
            expect(follow.block.value).toBeTruthy()
            playback.toggle(); await nextTick()
            expect(follow.block.value).toBeTruthy()
        })
        it('at the beginning, where the sound cannot begin earlier, it is still the chosen one', async () => {
            const [a, b] = [SECTIONS[0], { start: 1, end: 9, name: 'Ida', key: 'i' }]
            SECTIONS.splice(1, 0, b)
            content.firstChild.after(content.firstChild.cloneNode(true))
            await choose(0, 0)
            expect(follow.now.value).toBe(a)
            await choose(1, 1)
            SECTIONS.splice(1, 1)
            expect(follow.now.value.name).toBe('Ida')
        })
    })
    it('nothing moves while it does not play', async () => {
        playback.seekSection(20); await nextTick()
        expect([follow.now.value.name, scrolls, follow.isAway.value]).toEqual(['Paul', [], false])
    })
})
