// @vitest-environment jsdom
import { constants, generateKeyPairSync, privateDecrypt, webcrypto } from 'node:crypto'
import { effectScope } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
// Text comes first there, see letTextStore.test.js
vi.mock('../../src/utils/letTextStore.js', () => ({ letTextStore: async () => {} }))
import { createBrowser } from './helpers/browserStorage.js'

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
const http = vi.hoisted(() => ({}))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({ key, owner: '7', keeps: true }) }))
vi.mock('@nextcloud/router', () => ({ generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, name) => vars[name]) }))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('../../src/utils/logger.js', () => ({ warn: vi.fn(), debug: vi.fn(), error: vi.fn() }))
import { useKeptRecording } from '../../src/composables/useKeptRecording.js'
import { useUnsent } from '../../src/composables/useUnsent.js'
import { bodyOf, compareWithFile, fingerprint, STATE_VERSION } from '../../src/utils/unsentText.js'
import { writeMarkdown } from '../../src/utils/transcriptText.js'

// The cases of the reader who has looked for loss and doubles, 31 December 2026
let browser, scopes
beforeEach(() => {
    browser = createBrowser()
    scopes = []
    vi.stubGlobal('navigator', browser.globals.navigator)
    vi.stubGlobal('indexedDB', { ...browser.globals.indexedDB, deleteDatabase: () => { const request = {}; queueMicrotask(() => request.onsuccess()); return request } })
    vi.stubGlobal('crypto', webcrypto)
    http.post = async (url, { locked }) => ({ data: { key: privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, Buffer.from(locked, 'base64')).toString('base64') } })
})
afterEach(() => { scopes.forEach(scope => scope.stop()); vi.unstubAllGlobals() })
const page = (work) => { const scope = effectScope(); scopes.push(scope); return scope.run(work) }
const folders = () => browser.root.children.get('scribe-unsent')?.children.size ?? 0

const section = (text, i) => ({ name: 'Anna', userId: null, startTime: i * 10, endTime: i * 10 + 9, text })
const text = (sentences, overview = '') => writeMarkdown({ title: 'Runde', moment: '31.12.2026, 08:30:37', sections: sentences.map(section), overview })
const overview = line => `## Overview\n\n#### Decisions\n\n- ${line}\n\n## Transcript`
const base = { version: STATE_VERSION, known: [], fileId: 7, title: 'Runde', hasText: true, isTextStored: false, isEmpty: false, keepsSound: false, sound: null, hasNames: true, rest: [], markdown: text(['Eins.', 'Zwei.']) }
/** @param {Array<'user'|'service'>} sounds pieces that were kept */
async function interrupt(state, sounds = []) {
    const copy = page(() => useKeptRecording(() => state))
    copy.start()
    await vi.waitFor(() => expect(copy.isKept.value).toBe(true))
    sounds.forEach((whose, i) => { if (whose === 'user') copy.addPiece(new Blob(['sound'])); else copy.addSent(i, new Blob(['sound'])) })
    await copy.leave()
}
const folder = (content) => {
    const all = new Map(content === undefined ? [] : [[7, content]])
    return {
        all,
        sounds: [],
        hasShares: async () => false,
            look: async ({ fileId }) => all.has(fileId) ? { path: 'Scribe/Runde.md', content: all.get(fileId) } : null,
        discard: async ({ fileId }) => { if (all.get(fileId) === '') all.delete(fileId) },
        linkSound: async () => {},
        async keep(file, own, mayReplace, isThere) {
            const now = all.get(file.fileId)
            const isFree = now !== undefined && (!now.trim() || mayReplace(now))
            if (now !== undefined && isThere()) return file
            const fileId = isFree ? file.fileId : 100 + all.size
            all.set(fileId, own)
            return { ...file, title: isFree ? file.title : `${file.title} (2)`, fileId }
        },
        async createAudio(title, sound) { this.sounds.push(sound.size); return { fileId: 500, title } },
    }
}
async function open(files) {
    const stored = vi.fn()
    const unsent = page(() => useUnsent({ files, onStored: stored }))
    await unsent.send()
    return { stored, unsent }
}

it('not a word was recognized, but somebody wanted the sound: it comes, and no empty transcript', async () => {
    await interrupt({ ...base, isEmpty: true, markdown: text([]), keepsSound: true }, ['user'])
    const files = folder('')
    await open(files)
    expect([files.sounds.length, files.all.size, folders()]).toEqual([1, 0, 0])
})

describe('somebody has corrected something in the overview', () => {
    it.each([
        ['Preis: 12.50 Euro *(00:00:03)*', 'Preis: 13.50 Euro *(00:00:03)*'],
        ['Treffen um 10:00 *(00:00:03)*', 'Treffen um 11:00 *(00:00:03)*'],
        ['Treffen am Montag *(00:00:03)*', 'Treffen am Dienstag *(00:00:03)*'],
    ])('%s → %s: it stays, everything said comes beside it, and somebody says why', async (was, now) => {
        await interrupt({ ...base, markdown: text(['Eins.', 'Zwei.'], overview(was)) })
        const files = folder(text(['Eins.'], overview(now)))
        const { stored } = await open(files)
        expect([...files.all.values()]).toEqual([text(['Eins.'], overview(now)), text(['Eins.', 'Zwei.'], overview(was))])
        expect(stored).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: 'Runde (2)', besides: 'Runde' }))
    })
    it('only the time of the end differs: nobody has changed anything', async () => {
        const file = text(['Eins.'], overview('Montag')).replace('08:30:37', '08:30:37 – 08:31:10')
        expect(compareWithFile(file, text(['Eins.', 'Zwei.'], overview('Montag')))).toBe('begun')
    })
})

it('a decision was stored before anybody had said something: still one file', async () => {
    await interrupt({ ...base, markdown: text(['Eins.'], overview('Fest im Juli')) })
    const files = folder(`${text([])}\n\n${overview('Fest im Juli')}`)
    await open(files)
    expect([...files.all.values()]).toEqual([text(['Eins.'], overview('Fest im Juli'))])
})

describe('the document is given up: what stands above the first section stays', () => {
    const head = text([])
    it.each([
        ['a topic', `${head}\n\n#### Budget\n\n**Anna** *(00:00:00 - 00:00:09)*\n\nEins.`, '#### Budget\n\n**Anna** *(00:00:00 - 00:00:09)*\n\nEins.'],
        ['typed text', `${head}\n\nMeine Notiz\n\n**Anna** *(00:00:00 - 00:00:09)*\n\nEins.`, 'Meine Notiz\n\n**Anna** *(00:00:00 - 00:00:09)*\n\nEins.'],
        ['not the overview, which is written anew', text(['Eins.'], overview('Fest')), '**Anna** *(00:00:00 - 00:00:09)*\n\nEins.'],
        ['only an overview so far', `${head}\n\n${overview('Fest')}`, ''],
    ])('%s', (_, document, expected) => { expect(bodyOf(document)).toBe(expected) })
})

it('the answer to the last request was lost, and the more accurate text is there already: it does not come twice', async () => {
    const files = folder('')
    let server = null
    let isLost = true
    const refuse = status => { throw Object.assign(new Error(String(status)), { response: { status } }) }
    const open404 = http.post
    let finished = 0
    let count = 0
    http.get = async () => ({ data: server?.isRunning ? { id: server.id } : null })
    http.post = async (url, body) => {
        if (url.includes('/journal/open')) return open404(url, body)
        if (!url.endsWith('/finish')) { server = { id: ++count }; return { data: { id: server.id } } }
        if (!server) refuse(404)
        finished++
        server.isRunning = true
        if (isLost) throw new Error('Network Error')
        return { data: {} }
    }
    http.put = async () => server ? {} : refuse(404)
    http.delete = async () => ({})
    await interrupt({ ...base, sound: { turns: [], live: [], isEdited: false, tail: 0, hasHeadings: true, language: 'de' } }, ['service', 'service'])
    await open(files)
    files.all.set(7, text(['Eins, besser.', 'Zwei, besser.']))
    server = null
    isLost = false
    await open(files)
    expect([finished, folders()]).toEqual([1, 0])
}, 20_000)

describe('somebody types in the middle of a dictation, goes on speaking, and the browser crashes', () => {
    const dictation = (...blocks) => [text([]), ...blocks].join('\n\n')
    const before = dictation('Liebe Eva, danke.', 'Bitte hier noch prüfen')
    const now = dictation('Liebe Eva, danke. Bis Freitag.', 'Bitte hier noch prüfen')

    it('Text had stored it in between: the file is an older state of this very document, so it is one file', async () => {
        await interrupt({ ...base, hasNames: false, markdown: now, known: [fingerprint(dictation('Liebe Eva,')), fingerprint(before), fingerprint(now)] })
        const files = folder(before.replace(/\n\n/g, '\n\n\n'))
        await open(files)
        expect([...files.all.values()]).toEqual([now])
    })
    it('somebody else has shortened it: that is no state of ours. Nothing typed and nothing said is lost.', async () => {
        await interrupt({ ...base, hasNames: false, markdown: now, known: [fingerprint(before), fingerprint(now)] })
        const shortened = dictation('Liebe Eva, danke.', 'Bitte prüfen')
        const files = folder(shortened)
        const { stored } = await open(files)
        expect([...files.all.values()]).toEqual([shortened, now])
        expect(stored.mock.calls[0][0].besides).toBe('Runde')
    })
})

describe('what this page cannot read', () => {
    it('something a newer Scribe has kept: this page leaves it alone', async () => {
        await interrupt({ ...base, version: STATE_VERSION + 1 })
        const files = folder('')
        const { unsent } = await open(files)
        expect([files.all.get(7), folders(), unsent.waiting.value.length]).toEqual(['', 1, 1])
    })
    it('sound without its text: it is not forgotten without a word', async () => {
        await interrupt({ ...base, keepsSound: true }, ['user'])
        const [own] = browser.root.children.get('scribe-unsent').children.values()
        own.children.delete('state')
        const { unsent } = await open(folder(''))
        expect(unsent.waiting.value).toEqual([expect.objectContaining({ isLocked: true })])
    })
})

it('there are two transcripts, and nobody answers whether the first one is shared: the text is not written once more', async () => {
    await interrupt({ ...base, markdown: text(['Eins.', 'Zwei.']) })
    const files = folder(text(['Etwas anderes.']))
    let isAsked = false
    files.hasShares = () => { isAsked = true; return new Promise(() => {}) }
    page(() => useUnsent({ files, onStored: vi.fn() })).send()
    await vi.waitFor(() => expect(isAsked).toBe(true))
    // The browser is gone in the middle of that, and somebody has corrected the second transcript before Scribe is opened again
    const [, second] = [...files.all.keys()]
    files.all.set(second, text(['Eins, zwei.']))
    await new Promise(resolve => setTimeout(resolve, 20))
    browser.crash()
    await new Promise(resolve => setTimeout(resolve, 20))
    browser.restart()
    files.hasShares = async () => false
    await open(files)
    expect([...files.all.values()]).toEqual([text(['Etwas anderes.']), text(['Eins, zwei.'])])
})

describe('older than 30 days, and it cannot be stored', () => {
    const DAY = 24 * 3600_000
    const fail = (change) => Object.assign(new Error('no'), change)
    it.each([
        ['there is no connection, or a proxy says 502 or 504', { code: 'ERR_NETWORK', request: {} }, true],
        ['an update is running', { response: { status: 503 } }, true],
        ...[401, 408, 429, 520, 522, 524].map(status => [`only for now (${status})`, { response: { status } }, true]),
        ['the server refuses it', { response: { status: 403 } }, false],
        ['what lies here is damaged', { name: 'OperationError' }, false],
    ])('%s', async (why, change, stays) => {
        await interrupt(base)
        vi.useFakeTimers({ toFake: ['Date'] })
        try {
            const [told, files] = [vi.fn(), { ...folder(''), look: async () => { throw fail(change) }, keep: async () => { throw fail(change) } }]
            const unsent = page(() => useUnsent({ files, onStored: vi.fn(), onExpired: told }))
            for (const days of [31, 2, 2]) {
                vi.setSystemTime(Date.now() + days * DAY)
                await unsent.send()
            }
            expect([unsent.waiting.value.length, told.mock.calls.length]).toEqual(stays ? [1, 0] : [0, 1])
            if (stays) expect((await unsent.read(unsent.waiting.value[0].id)).text).toContain('Zwei.')
        } finally {
            vi.useRealTimers()
        }
    })
})

it('an old one is only tried once an hour: one that comes to wait now begins from the start', async () => {
    const wait = ms => vi.advanceTimersByTimeAsync(ms)
    // Not a second faster than the storage of the browser
    const settle = async () => { for (let i = 0; i < 40; i++) await new Promise(resolve => setImmediate(resolve)) }
    await interrupt(base)
    const files = folder('')
    files.look = vi.fn(async () => { throw Object.assign(new Error('no'), { code: 'ERR_NETWORK' }) })
    const unsent = page(() => useUnsent({ files, onStored: vi.fn() }))
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    try {
        await unsent.send()
        for (let i = 0; i < 12; i++) { await wait(3600_000); await settle() }
        vi.useRealTimers()
        await interrupt({ ...base, fileId: 8 })
        vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
        await unsent.send()
        await settle()
        expect(unsent.waiting.value).toHaveLength(2)
        files.look.mockClear()
        await wait(16_000)
        await settle()
        expect(files.look).toHaveBeenCalled()
    } finally {
        vi.useRealTimers()
    }
})

describe('sound that has waited here, and what is chosen by now', () => {
    const live = [{ start: 0, end: 9, text: 'Eins.' }]
    it.each([
        ['automatic', 'auto', true, live, true],
        ['only on this device since then: the text stays as it is', 'offline', true, live, false],
        ['… but there is no text at all, and they had agreed', 'offline', true, [], true],
        ['… nor any text, and nobody knew at the beginning what was chosen', 'offline', false, [], false],
        ['the server does not say: it waits', null, true, live, null],
    ])('%s', async (_, mode, isSoundAgreed, said, leaves) => {
        const sent = vi.fn(async () => ({}))
        const open = http.post
        http.get = async () => ({ data: null })
        http.post = async (url, body) => url.includes('/journal/open') ? open(url, body) : { data: { id: 1 } }
        http.put = sent
        await interrupt({ ...base, isTextStored: true, isSoundAgreed, sound: { turns: [], live: said, isEdited: false, tail: 0, hasHeadings: true, language: 'de' } }, ['service'])
        const unsent = page(() => useUnsent({ files: folder(base.markdown), readChoice: async () => mode && { transcriptionMode: mode }, onStored: vi.fn() }))
        await unsent.send()
        expect([sent.mock.calls.length > 0, folders()]).toEqual([leaves === true, leaves === null ? 1 : 0])
    })
})
