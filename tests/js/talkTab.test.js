import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, nextTick } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all), generateOcsUrl: path => path }))
const http = vi.hoisted(() => ({ get: null, post: null }))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('@nextcloud/vue', async () => {
    const { defineComponent, h } = await import('vue')
    const element = tag => defineComponent({ props: ['href'], setup: (props, { slots, attrs }) => () => h(props.href ? 'a' : tag, { ...attrs, href: props.href }, Object.values(slots).map(slot => slot())) })
    return { NcButton: element('button'), NcLoadingIcon: element('progress'), NcNoteCard: element('div') }
})
// The part for one call has tests of its own, see talkApp.test.js
const calls = vi.hoisted(() => [])
const posting = vi.hoisted(() => ({ work: null }))
vi.mock('../../src/TalkApp.vue', async () => {
    const { defineComponent, h, ref, watch } = await import('vue')
    return {
        __esModule: true,
        default: defineComponent({
            props: ['call', 'room', 'page'],
            emits: ['gone', 'progress'],
            setup(props, { emit, expose, slots }) {
                const state = ref('idle')
                const file = ref(null)
                const own = { props, state, file, emit, isRunning: false, posting: Promise.resolve(), stop: vi.fn(async () => { state.value = 'done' }) }
                calls.push(own)
                watch([state, file], () => emit('progress', state.value, file.value?.fileId ?? null), { immediate: true })
                expose({ stop: own.stop, idle: () => own.posting })
                const about = () => ({ file: file.value, isRunning: own.isRunning, isOwn: true, startedAt: Date.now() - 1500_000, seconds: 1500 })
                return () => h('div', { class: 'call-stub' }, [state.value, ...state.value === 'done' && file.value ? [slots.result?.(about()), h('div', { class: 'end-of-list' }, slots.next?.(about()))] : []])
            },
        }),
    }
})
vi.mock('../../src/components/KeptNotes.vue', async () => {
    const { defineComponent, h } = await import('vue')
    return { __esModule: true, default: defineComponent({ props: ['kept', 'transcript', 'token'], emits: ['busy'], setup: (props, { emit }) => () => h('p', { class: 'kept-stub', onClick: () => emit('busy', posting.work) }, `${props.kept.notes.length} of ${props.transcript.id}`) }) }
})

import TalkTab from '../../src/TalkTab.vue'

const item = (id, more = {}) => ({
    id, title: `Termin ${id}`, started: id * 1000, seconds: 600, isRunning: false, by: null,
    documents: [{ fileId: id, kind: 'transcript', title: `Termin ${id}`, isInChat: true, isOwn: true, path: `Scribe/Termin ${id}.md` }], ...more,
})
let app
let tab
let page
let empty
let stored
const settle = async () => { for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(0); await nextTick() }
const text = () => page.tab.textContent.replace(/\s+/g, ' ')
const entries = () => [...page.tab.querySelectorAll('details')].map(entry => entry.querySelector('strong').textContent + (entry.open ? ' (open)' : ''))
const asked = () => http.get.mock.calls.filter(([url]) => url.endsWith('/transcripts')).length
const enter = async (more = {}) => { await tab.enterCall({ call: { token: 'abc' }, room: { token: 'abc' }, onGone: vi.fn(), ...more }); await settle() }

async function open(first = { transcripts: stored, next: null }) {
    page = { tab: document.createElement('section'), bar: document.createElement('div'), sync: vi.fn(), isTabVisible: () => page.isVisible, isVisible: true }
    empty = vi.fn()
    app = createApp(TalkTab, { token: 'abc', page, first, onEmpty: empty })
    tab = app.mount(page.tab)
    await settle()
}

beforeEach(() => {
    vi.useFakeTimers()
    calls.length = 0
    stored = [item(3), item(2)]
    http.get = vi.fn(async () => ({ data: { transcripts: stored, next: null } }))
    sessionStorage.clear()
})
afterEach(() => {
    app.unmount()
    vi.useRealTimers()
})

it('lists the transcripts of the conversation, the latest one open', async () => {
    await open()
    expect(text()).toContain('Transcripts of this conversation')
    expect(entries()).toEqual(['Termin 3 (open)', 'Termin 2'])
    expect(asked()).toBe(0) // whoever opened it has just asked
    expect(calls).toHaveLength(0)
})

it('asks for the list by itself during a call', async () => {
    await open(null)
    await enter()
    expect(asked()).toBe(1)
    expect(text()).toContain('Earlier transcripts')
    expect(entries()).toEqual(['Termin 3', 'Termin 2'])
    expect(calls[0].props.call).toEqual({ token: 'abc' })
    expect(calls[0].props.page === page).toBe(true)
})

it('leaves all the room to a running transcript', async () => {
    await open()
    await enter()
    for (const state of ['connecting', 'recording', 'finishing']) {
        calls[0].state.value = state
        await settle()
        expect(entries()).toEqual([])
    }
})

it('shows the finished transcript on top, with its length as the server knows it, and the others below', async () => {
    await open()
    await enter()
    calls[0].state.value = 'recording'
    calls[0].file.value = { fileId: 4, title: 'Termin 4' }
    await settle()
    stored = [item(4, { isRunning: true }), ...stored] // the server hears of the end a moment later
    calls[0].state.value = 'done'
    await settle()
    const result = page.tab.querySelector('.call-stub')
    expect(result.textContent).toContain('Termin 4')
    expect(result.textContent).toContain('10 min')
    expect([...result.querySelectorAll('a')].map(a => a.getAttribute('href'))).toContain('/apps/scribe/#transcript=4&minutes')
    expect(entries()).toEqual(['Termin 3', 'Termin 2'])
})

it('leads to the minutes once more at the end of a long list, until there are some', async () => {
    const link = () => page.tab.querySelector('.end-of-list a')
    await open()
    await enter()
    calls[0].file.value = { fileId: 4, title: 'Termin 4' }
    stored = [item(4), ...stored]
    calls[0].state.value = 'done'
    await settle()
    expect(link().getAttribute('href')).toBe('/apps/scribe/#transcript=4&minutes')
    expect(link().textContent).toContain('Create minutes')
    const [{ documents: [transcript] }] = stored
    stored = [item(4, { documents: [transcript, { fileId: 44, kind: 'minutes', title: 'Protokoll Termin 4', isInChat: false, isOwn: true, path: 'Scribe/Protokoll.docx' }] }), ...stored.slice(1)]
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(link()).toBeNull()
})

it('shows a finished transcript even if the server does not answer', async () => {
    const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await open()
    await enter()
    http.get.mockRejectedValue(new Error('Network Error'))
    calls[0].file.value = { fileId: 4, title: 'Termin 4', path: 'Scribe/Termin 4.md' }
    calls[0].state.value = 'done'
    await settle()
    expect([...page.tab.querySelectorAll('.call-stub .call a')].map(a => a.getAttribute('href'))).toEqual(['/apps/scribe/#transcript=4', '/apps/scribe/#transcript=4&minutes'])
    // Shortly after midnight it began yesterday
    expect(page.tab.querySelector('.call__when').textContent).toMatch(new Date().getHours() ? /^Today, .+ · 25 min$/ : / · 25 min$/)
    log.mockRestore()
})

it('stays after the call if there are transcripts, and looks for new ones', async () => {
    await open()
    const onGone = vi.fn()
    await enter({ onGone })
    stored = [item(5, { by: 'Anna' }), ...stored]
    calls[0].emit('gone')
    await settle()
    expect(onGone).toHaveBeenCalled()
    expect(page.tab.querySelector('.call-stub')).toBeNull()
    expect(entries()).toEqual(['Termin 5 (open)', 'Termin 3', 'Termin 2'])
    expect(empty).not.toHaveBeenCalled()
})

it('goes away if there is nothing to show any more', async () => {
    stored = []
    await open(null)
    await enter()
    calls[0].emit('gone')
    await settle()
    expect(empty).toHaveBeenCalledOnce()
})

it('finishes one call before the next one begins', async () => {
    await open()
    await enter()
    const steps = []
    calls[0].stop.mockImplementation(async () => { await vi.advanceTimersByTimeAsync(10); steps.push('finished') })
    await enter()
    steps.push('next')
    expect(steps).toEqual(['finished', 'next'])
    expect(calls).toHaveLength(2)
    await tab.finish()
    expect(calls[1].stop).toHaveBeenCalledWith({ isLeaving: true })
})

it('looks for news when the user comes back to the page, and now and then', async () => {
    await open()
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(asked()).toBe(1) // minutes may have been made in the other browser tab
    await vi.advanceTimersByTimeAsync(240_000)
    expect(asked()).toBe(1)
    await vi.advanceTimersByTimeAsync(61_000)
    expect(asked()).toBe(2)
    stored = [item(4, { isRunning: true }), ...stored] // now it is worth looking more often
    await vi.advanceTimersByTimeAsync(300_000)
    expect(asked()).toBe(3)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(asked()).toBe(4)
    page.isVisible = false
    await vi.advanceTimersByTimeAsync(600_000)
    expect(asked()).toBe(4)
    page.isVisible = true
    await enter()
    calls[0].state.value = 'recording'
    await settle()
    const before = asked()
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.advanceTimersByTimeAsync(180_000)
    expect(asked()).toBe(before)
})

it('keeps its place in Talk', async () => {
    await open()
    await vi.advanceTimersByTimeAsync(3000)
    expect(page.sync).toHaveBeenCalledTimes(3)
})

describe('the overview of earlier calls', () => {
    const keep = (id, count, openedAt = Date.now()) => sessionStorage.setItem(`scribe-notes-${id}`, JSON.stringify({ notes: Array(count).fill({ kind: 'task', text: 'x' }), sent: [], openedAt }))
    const overviews = () => [...page.tab.querySelectorAll('.kept-stub')].map(p => p.textContent)

    it('is there for every transcript of this browser tab, but not forever', async () => {
        keep(3, 2)
        keep(2, 1)
        stored = [item(4, { by: 'Anna' }), item(3), item(2), item(1), item(0)]
        keep(4, 5) // somebody else has used this browser
        keep(1, 1, Date.now() - 21 * 3600_000) // what others have sent since then is not known any more
        keep(0, 0) // nobody has written anything down
        await open()
        expect(overviews()).toEqual(['2 of 3', '1 of 2'])
    })

    it('with an AI also if nobody has written anything down: it can look through the transcript afterwards', async () => {
        keep(3, 0)
        stored = [item(3), item(2)]
        const list = http.get
        http.get = vi.fn(async (url, ...more) => url.endsWith('/api/talk/abc') ? { data: { hasAi: true, summaryBot: null } } : list(url, ...more))
        await open()
        expect(overviews()).toEqual(['0 of 3']) // what this browser tab does not know is opened in Scribe
    })
    it('stays once it is empty: somebody may be about to undo that, or to write down the next entry', async () => {
        keep(3, 1)
        await open()
        const [shown] = page.tab.querySelectorAll('.kept-stub')
        keep(3, 0)
        document.dispatchEvent(new Event('visibilitychange'))
        await settle()
        expect(page.tab.querySelector('.kept-stub')).toBe(shown)
        // At the next visit there is nothing left to show
        app.unmount()
        await open()
        expect(overviews()).toEqual([])
    })

    it('is there beside a call as well, but not twice', async () => {
        keep(3, 2)
        keep(2, 1)
        await open()
        await enter()
        expect(overviews()).toEqual(['2 of 3', '1 of 2'])
        calls[0].state.value = 'recording'
        calls[0].file.value = { fileId: 3, title: 'Termin 3' } // it goes on
        await settle()
        expect(overviews()).toEqual([])
        keep(3, 4)
        calls[0].state.value = 'done'
        await settle()
        expect(overviews()).toEqual(['1 of 2']) // the other one is part of the result
        calls[0].emit('gone')
        await settle()
        expect(overviews()).toEqual(['4 of 3', '1 of 2'])
    })

    it('does not disappear while something is posted', async () => {
        keep(3, 2)
        await open()
        const [shown] = page.tab.querySelectorAll('.kept-stub')
        document.dispatchEvent(new Event('visibilitychange'))
        await settle()
        expect(page.tab.querySelector('.kept-stub')).toBe(shown)
    })

    it('leaves its messages time to reach the chat when the user goes on', async () => {
        keep(3, 2)
        await open()
        let done
        posting.work = new Promise(resolve => { done = resolve })
        page.tab.querySelector('.kept-stub').click()
        const steps = []
        const finished = tab.finish().then(() => steps.push('finished'))
        await vi.advanceTimersByTimeAsync(5000)
        expect(steps).toEqual([])
        done()
        await finished
        posting.work = new Promise(() => {}) // the server does not answer
        page.tab.querySelector('.kept-stub').click()
        tab.finish().then(() => steps.push('gave up'))
        await vi.advanceTimersByTimeAsync(15_000)
        expect(steps).toEqual(['finished', 'gave up'])
    })

    it('leaves them that time after a call as well', async () => {
        await open()
        await enter()
        let done
        calls[0].posting = new Promise(resolve => { done = resolve })
        const steps = []
        const finished = tab.finish().then(() => steps.push('finished'))
        await vi.advanceTimersByTimeAsync(5000)
        expect(steps).toEqual([])
        done()
        await finished
    })
})

it('goes away when the last transcript is deleted', async () => {
    await open()
    stored = []
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    expect(empty).toHaveBeenCalledOnce()
})
