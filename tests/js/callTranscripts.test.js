import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'

const http = vi.hoisted(() => ({ get: null, post: null }))
vi.mock('@nextcloud/axios', () => ({ default: http }))
const env = vi.hoisted(() => ({ config: {} }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => env.config }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all), generateOcsUrl: path => path }))
vi.mock('@nextcloud/vue', async () => {
    const { defineComponent, h } = await import('vue')
    const element = tag => defineComponent({ props: ['href'], setup: (props, { slots, attrs }) => () => h(props.href ? 'a' : tag, { ...attrs, href: props.href }, Object.values(slots).map(slot => slot())) })
    return { NcButton: element('button'), NcLoadingIcon: element('progress'), NcNoteCard: element('div') }
})

import CallTranscripts from '../../src/components/CallTranscripts.vue'
import { useCallTranscripts } from '../../src/composables/useCallTranscripts.js'
import { durationText } from '../../src/utils/duration.js'

const NOW = new Date(2026, 11, 25, 23, 30)
const at = (...args) => new Date(...args) / 1000
const doc = (fileId, kind, title, more = {}) => ({ fileId, kind, title, isInChat: true, isOwn: true, path: `Scribe/${title}`, ...more })
const jourFixe = (more = {}) => ({
    id: 7, title: 'Jour fixe IT, 25. Dez. 2026', started: at(2026, 11, 25, 10, 0), seconds: 2520, isRunning: false, by: null,
    documents: [doc(7, 'transcript', 'Jour fixe IT, 25. Dez. 2026')], ...more,
})
const page = (transcripts, next = null) => ({ data: { transcripts, next } })

beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    document.documentElement.lang = 'de'
    http.get = vi.fn()
    http.post = vi.fn(async () => ({}))
})
afterEach(() => vi.useRealTimers())

describe('one call in the list', () => {
    let app
    let root
    let shared
    async function show(transcripts, props = {}, slots) {
        root = document.createElement('div')
        shared = vi.fn(async () => {})
        app = createApp({ render: () => h(CallTranscripts, { heading: 'Transcripts', transcripts, share: shared, ...props }, slots) })
        app.mount(root)
        await nextTick()
    }
    const text = (selector, within = root) => within.querySelector(selector)?.textContent.replace(/\s+/g, ' ').trim()
    /** All links say that they open a new tab, only for whoever does not see it */
    const rows = () => [...root.querySelectorAll('li')].map((li) => {
        expect(li.querySelector('a .hidden-visually').textContent.trim()).toBe('(new tab)')
        return li.textContent.replace('(new tab)', '').replace(/\s+/g, ' ').trim()
    })
    const button = (label) => [...root.querySelectorAll('button, a')].find(b => [b.textContent.trim(), b.getAttribute('aria-label')].some(name => name?.includes(label)))
    afterEach(() => app.unmount())

    it('tells name, day, time and length', async () => {
        await show([jourFixe(), jourFixe({ id: 6, title: 'Budgetrunde', started: at(2026, 11, 18, 9, 5), seconds: 65 * 60, by: 'Anna Berger' }), jourFixe({ id: 5, title: 'Alt', started: at(2025, 0, 8, 14, 0) })])
        const calls = [...root.querySelectorAll('details')]
        expect(calls.map(call => text('summary', call))).toEqual([
            'Jour fixe IT Heute, 10:00 · 42 min', 'Budgetrunde 18. Dez., 9:05 · 1 h 5 min · by Anna Berger', 'Alt 8. Jan. 2025, 14:00 · 42 min',
        ])
    })

    it('opens the latest one, if wanted', async () => {
        await show([jourFixe(), jourFixe({ id: 6 })], { opensFirst: true })
        expect([...root.querySelectorAll('details')].map(({ open }) => open)).toEqual([true, false])
        app.unmount()
        await show([jourFixe()])
        expect(root.querySelector('details').open).toBe(false)
    })

    it('shows the documents, and opens one\'s own transcripts in Scribe', async () => {
        const minutes = doc(8, 'minutes', 'Protokoll Jour fixe IT, 25. Dez. 2026', { isInChat: false })
        await show([jourFixe({ documents: [...jourFixe().documents, minutes] })])
        expect(rows()).toEqual(['Transcript in the chat', 'Protokoll'])
        expect([...root.querySelectorAll('li a')].map(a => a.getAttribute('href'))).toEqual(['/apps/scribe/#transcript=7', '/f/8'])
        button('Post in the chat: Protokoll').click()
        expect(shared).toHaveBeenCalledWith(expect.objectContaining({ id: 7 }), minutes)
        expect(button('Create minutes')).toBeUndefined()
    })

    it('tells several minutes apart', async () => {
        const names = ['Protokoll Jour fixe IT, 25. Dez. 2026 (Kurz)', 'Protokoll Jour fixe IT, 25. Dez. 2026 (Lang)', 'Umbenannt']
        await show([jourFixe({ documents: names.map((name, i) => doc(8 + i, 'minutes', name)) })])
        expect(rows().map(row => row.replace(' in the chat', ''))).toEqual(['Protokoll (Kurz)', 'Protokoll (Lang)', 'Umbenannt'])
    })

    it('offers to create minutes of one\'s own transcript', async () => {
        await show([jourFixe()])
        expect(button('Create minutes').getAttribute('href')).toBe('/apps/scribe/#transcript=7&minutes')
    })

    it('only shows what others have made', async () => {
        await show([jourFixe({ by: 'Anna Berger', documents: [doc(7, 'transcript', 'Jour fixe', { isOwn: false, path: undefined })] })])
        expect(root.querySelector('li a').getAttribute('href')).toBe('/f/7')
        expect(button('Create minutes')).toBeUndefined()
        expect(root.querySelector('button')).toBeNull()
    })

    it('says that a transcript is still being written', async () => {
        await show([jourFixe({ isRunning: true })])
        expect(text('summary')).toBe('Jour fixe IT Heute, 10:00 · in progress')
        expect(button('Create minutes')).toBeUndefined()
    })

    it('keeps the minutes after the transcript was deleted', async () => {
        await show([jourFixe({ title: 'Protokoll Jour fixe', documents: [doc(8, 'minutes', 'Protokoll Jour fixe')] })])
        expect(text('summary strong')).toBe('Protokoll Jour fixe')
        expect(rows()).toEqual(['Protokoll Jour fixe in the chat'])
        expect(button('Create minutes')).toBeUndefined()
    })

    it('puts the focus on the document when the button is gone', async () => {
        const isInChat = ref(false)
        const call = () => jourFixe({ documents: [doc(7, 'transcript', 'Jour fixe', { isInChat: isInChat.value })] })
        root = document.createElement('div')
        document.body.append(root)
        app = createApp({ render: () => h(CallTranscripts, { heading: 'x', transcripts: [call()], opensFirst: true, share: async () => {} }) })
        app.mount(root)
        button('Post in the chat').focus()
        button('Post in the chat').click()
        isInChat.value = true
        await nextTick()
        await nextTick()
        expect(document.activeElement).toBe(root.querySelector('li a'))
        root.remove()
    })

    it('says if a document could not be posted', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        await show([jourFixe({ documents: [doc(8, 'minutes', 'Protokoll', { isInChat: false })] })])
        shared.mockRejectedValueOnce(new Error('403'))
        button('Post in the chat').click()
        button('Post in the chat').click()
        expect(shared).toHaveBeenCalledOnce()
        expect(button('Post in the chat').disabled).toBeFalsy() // it would lose the focus
        await new Promise(resolve => setTimeout(resolve))
        expect(root.textContent).toContain('The document could not be posted.')
        expect(button('Post in the chat').disabled).toBeFalsy()
        button('Post in the chat').click()
        await new Promise(resolve => setTimeout(resolve))
        expect(root.textContent).not.toContain('could not be posted')
        log.mockRestore()
    })

    it('posts several documents without waiting for each other', async () => {
        await show([jourFixe({ documents: ['A', 'B'].map((name, i) => doc(8 + i, 'minutes', `Protokoll ${name}`, { isInChat: false })) })])
        const busy = () => [...root.querySelectorAll('li button')].map(b => b.getAttribute('aria-busy'))
        shared.mockImplementation(() => new Promise(() => {}))
        button('Post in the chat: Protokoll A').click()
        await nextTick()
        expect(busy()).toEqual(['true', 'false'])
        button('Post in the chat: Protokoll B').click()
        await nextTick()
        expect(busy()).toEqual(['true', 'true'])
        expect(shared).toHaveBeenCalledTimes(2)
    })

    it('has room for more below a call, and shows older ones', async () => {
        const more = vi.fn()
        await show([jourFixe()], { hasMore: true, onMore: more }, { default: ({ transcript }) => `left of ${transcript.id}` })
        expect(root.textContent).toContain('left of 7')
        button('Show older ones').click()
        expect(more).toHaveBeenCalled()
    })

    it('goes on with the first of the older ones when the button is gone', async () => {
        const state = ref({ transcripts: [jourFixe()], hasMore: true })
        root = document.createElement('div')
        document.body.append(root)
        app = createApp({ render: () => h(CallTranscripts, { heading: 'x', share: async () => {}, ...state.value }) })
        app.mount(root)
        button('Show older ones').focus()
        state.value = { transcripts: [jourFixe(), jourFixe({ id: 6 }), jourFixe({ id: 5 })], hasMore: false }
        await nextTick()
        await nextTick()
        expect(document.activeElement).toBe(root.querySelectorAll('summary')[1])
        root.remove()
    })

    it('opens a transcript in Files that somebody has moved away from the folder of Scribe', async () => {
        await show([jourFixe({ documents: [doc(7, 'transcript', 'Jour fixe', { path: 'Projekte/Jour fixe.md' })] })])
        expect(root.querySelector('li a').getAttribute('href')).toBe('/f/7')
        expect(button('Create minutes')).toBeUndefined()
        app.unmount()
        env.config = { defaultFolder: '/Projekte/' }
        await show([jourFixe({ documents: [doc(7, 'transcript', 'Jour fixe', { path: 'Projekte/Jour fixe.md' })] })])
        expect(button('Create minutes')).toBeTruthy()
        env.config = {}
    })
})

describe('the transcripts of a conversation', () => {
    const ids = (list) => list.transcripts.value.map(({ id }) => id)
    const call = (id, started) => jourFixe({ id, started })

    describe('if there are many', () => {
        let calls
        let list
        beforeEach(async () => {
            calls = Array.from({ length: 35 }, (_, i) => jourFixe({
                id: 35 - i, started: 3500 - 100 * i, documents: [doc(35 - i, 'transcript', 'x'), doc(135 - i, 'minutes', 'y', { isInChat: false })],
            }))
            http.get.mockImplementation(async (url, { params: { offset } }) => structuredClone(page(calls.slice(offset, offset + 10), calls.length > offset + 10 ? offset + 10 : null)))
            list = useCallTranscripts('abc', (await http.get('', { params: { offset: 0 } })).data)
            http.get.mockClear()
        })
        const asked = () => http.get.mock.calls.map(([, { params }]) => params.offset)

        it('reads them page by page', async () => {
            expect(list.hasMore.value).toBe(true)
            await list.loadMore()
            expect(http.get).toHaveBeenCalledWith('/apps/scribe/api/talk/abc/transcripts', { params: { offset: 10 }, timeout: 10000 })
            expect(list.transcripts.value).toHaveLength(20)
            await Promise.all([list.loadMore(), list.loadMore(), list.loadMore()]) // pressed quickly
            expect(ids(list)).toEqual(calls.map(({ id }) => id))
            expect(list.hasMore.value).toBe(false)
            expect(asked()).toEqual([10, 20, 30])
        })

        it('looks again as far down as they are shown', async () => {
            await list.loadMore()
            http.get.mockClear()
            calls = [call(36, 3600), ...calls.filter(({ id }) => id !== 20)] // one is new, one was deleted
            await list.load()
            expect(asked()).toEqual([0, 10])
            expect(ids(list)).toEqual(calls.slice(0, 20).map(({ id }) => id))
            expect(list.hasMore.value).toBe(true)
        })

        it('shows that minutes of an older call are in the chat now', async () => {
            await list.loadMore()
            const older = list.transcripts.value[14]
            http.post.mockImplementation(async () => { calls[14].documents[1].isInChat = true })
            await list.share(older, older.documents[1])
            expect(list.transcripts.value[14].documents[1].isInChat).toBe(true)
        })

        it('shows it even if the server does not answer any more', async () => {
            const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
            http.get.mockRejectedValue(new Error('Network Error'))
            const [first] = list.transcripts.value
            await list.share(first, first.documents[1])
            expect(list.transcripts.value[0].documents.map(({ isInChat }) => isInChat)).toEqual([true, true])
            expect(list.transcripts.value).toHaveLength(10)
            log.mockRestore()
        })
    })

    it('never shows an older answer after a newer one', async () => {
        const list = useCallTranscripts('abc', { transcripts: [call(1, 10)], next: null })
        const answers = []
        http.get.mockImplementation(() => new Promise(resolve => answers.push(resolve)))
        const [first, second] = [list.load(), list.load()]
        await new Promise(resolve => setTimeout(resolve))
        expect(answers).toHaveLength(1) // one after the other
        answers[0](page([call(2, 20), call(1, 10)]))
        await first
        await new Promise(resolve => setTimeout(resolve))
        answers[1](page([call(3, 30), call(2, 20), call(1, 10)]))
        await second
        expect(ids(list)).toEqual([3, 2, 1])
    })

    it('does not lose anything if the server does not answer', async () => {
        const log = vi.spyOn(console, 'warn').mockImplementation(() => {})
        const list = useCallTranscripts('abc', { transcripts: [call(3, 30)], next: null })
        http.get.mockRejectedValue(new Error('Network Error'))
        await list.load()
        expect(ids(list)).toEqual([3])
        log.mockRestore()
    })

    it('posts minutes for reading only', async () => {
        const list = useCallTranscripts('abc', { transcripts: [jourFixe()], next: null })
        http.get.mockResolvedValue(page([jourFixe()]))
        await list.share(jourFixe(), doc(8, 'minutes', 'Protokoll.docx'))
        expect(http.post).toHaveBeenCalledWith('/apps/files_sharing/api/v1/shares', {
            path: '/Scribe/Protokoll.docx', shareType: 10, shareWith: 'abc', permissions: 1, talkMetaData: JSON.stringify({ caption: 'Minutes of the call on 25.12.2026' }),
        })
        expect(http.get).toHaveBeenCalledOnce() // to see it in the list
    })

    it.each([[2, 3], [3, 1]])('posts a transcript with the same rights as at the start (conversation of type %i)', async (type, permissions) => {
        const list = useCallTranscripts('abc', { transcripts: [jourFixe()], next: null })
        http.get.mockImplementation(async url => url.includes('spreed') ? { data: { ocs: { data: { type } } } } : page([jourFixe()]))
        await list.share(jourFixe(), doc(7, 'transcript', 'Jour fixe.md'))
        expect(http.post.mock.calls[0][1]).toMatchObject({ path: '/Scribe/Jour fixe.md', permissions, talkMetaData: JSON.stringify({ caption: 'Transcript of the call on 25.12.2026' }) })
    })

    it('tells whoever asked if it did not work', async () => {
        const list = useCallTranscripts('abc', { transcripts: [jourFixe()], next: null })
        http.post.mockRejectedValue(new Error('403'))
        await expect(list.share(jourFixe(), doc(8, 'minutes', 'x'))).rejects.toThrow('403')
    })
})

it.each([[0, ''], [20, '1 min'], [2520, '42 min'], [3600, '1 h 0 min'], [3900, '1 h 5 min']])('%i seconds are "%s"', (seconds, expected) => {
    expect(durationText(seconds)).toBe(expected)
})
