// @vitest-environment jsdom
import { constants, privateDecrypt, webcrypto } from 'node:crypto'
import { effectScope, nextTick } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowser } from './helpers/browserStorage.js'

const { publicKey, privateKey } = vi.hoisted(() => process.getBuiltinModule('node:crypto').generateKeyPairSync('rsa', { modulusLength: 2048 }))
const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
// Text comes first there, see letTextStore.test.js
vi.mock('../../src/utils/letTextStore.js', () => ({ letTextStore: vi.fn(async () => {}) }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({ key, owner: '7', keeps: true }) }))
vi.mock('@nextcloud/router', () => ({ generateUrl: path => path }))
vi.mock('@nextcloud/axios', () => ({ default: { post: async (url, { locked }) => ({ data: { key: privateDecrypt({ key: privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, Buffer.from(locked, 'base64')).toString('base64') } }) } }))
vi.mock('../../src/utils/logger.js', () => ({ warn: vi.fn(), debug: vi.fn(), error: vi.fn() }))
import { useKeptRecording } from '../../src/composables/useKeptRecording.js'
import { letTextStore } from '../../src/utils/letTextStore.js'
import { useUnsent } from '../../src/composables/useUnsent.js'
import { writeMarkdown } from '../../src/utils/transcriptText.js'

let browser, scopes
beforeEach(() => {
    browser = createBrowser()
    scopes = []
    vi.stubGlobal('navigator', browser.globals.navigator)
    vi.stubGlobal('indexedDB', { ...browser.globals.indexedDB, deleteDatabase: () => { const request = {}; queueMicrotask(() => request.onsuccess()); return request } })
    vi.stubGlobal('crypto', webcrypto)
})
afterEach(() => { scopes.forEach(scope => scope.stop()); vi.unstubAllGlobals() })
/** A page of Scribe */
const page = (work) => { const scope = effectScope(); scopes.push(scope); return scope.run(work) }
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms))
const folders = () => browser.root.children.get('scribe-unsent')?.children.size ?? 0

const section = (text, i) => ({ name: 'Anna', userId: null, startTime: i * 10, endTime: i * 10 + 9, text })
const text = sentences => writeMarkdown({ title: 'Diktat', moment: '31.12.2026, 08:30:37', sections: sentences.map(section) })
const stateOf = (sentences, more = {}) => ({ fileId: 7, title: 'Diktat', hasText: true, isTextStored: false, keepsSound: false, sound: null, hasNames: true, isEmpty: !sentences.length, markdown: text(sentences), rest: [], ...more })

/** The files on the server, with a network that can be cut before a request arrives, or before its answer comes back */
function createServer(content) {
    const all = new Map(content === undefined ? [] : [[7, content]])
    const server = {
        all,
        cut: () => null,
        files: {
            async keep(file, own, mayReplace, isThere, guard = () => {}) {
                const cut = server.cut()
                await tick()
                if (cut === 'before') throw new Error('Network Error')
                const now = all.get(file.fileId)
                const isFree = now !== undefined && (!now.trim() || mayReplace(now))
                let fileId = file.fileId
                if (now === undefined || !isThere()) {
                    // A new file gets another name. With the very same text it is the one of the try before, see create().
                    if (isFree) guard()
                    else fileId = [...all].find(([id, other]) => id !== file.fileId && other === own)?.[0] ?? 100 + all.size
                    all.set(fileId, own)
                }
                if (cut === 'behind') throw new Error('Network Error')
                return { ...file, fileId }
            },
            hasShares: async () => false,
            look: async ({ fileId }) => all.has(fileId) ? { path: 'Scribe/Diktat.md', content: all.get(fileId) } : null,
            async discard({ fileId }) { if (all.get(fileId) === '') all.delete(fileId) },
        },
    }
    return server
}

describe('while it records', () => {
    it('says that everything is kept, and leaves nothing when all of it is stored', async () => {
        let said = ['Eins.']
        const copy = page(() => useKeptRecording(() => stateOf(said)))
        expect(copy.isKept.value).toBe(false)
        copy.start()
        await vi.waitFor(() => expect(copy.isKept.value).toBe(true))
        said = ['Eins.', 'Zwei.']
        copy.look()
        await copy.forget()
        expect([copy.isKept.value, folders()]).toEqual([false, 0])
        copy.look()
        await tick(5)
        expect(folders()).toBe(0)
    })

    it('waits for the last piece of the sound as well, also if the copy is being left already: the page may be loaded anew behind that', async () => {
        const copy = page(() => useKeptRecording(() => stateOf(['Eins.'], { keepsSound: true })))
        copy.start()
        await vi.waitFor(() => expect(copy.isKept.value).toBe(true))
        browser.step = () => tick(15)
        copy.addPiece(new Blob(['the last words']))
        copy.leave()
        await copy.settle()
        const [own] = browser.root.children.get('scribe-unsent').children.values()
        expect(own.children.get('sound-1-0')?.content.size).toBeGreaterThan(10)
        expect(browser.locks.size).toBe(0)
    })

    it('over before the browser has answered: nothing is left', async () => {
        const copy = page(() => useKeptRecording(() => stateOf(['Eins.'])))
        copy.start()
        copy.forget()
        await tick(20)
        expect(folders()).toBe(0)
    })

    it('never disturbs the recording, whatever is wrong', async () => {
        const broken = page(() => useKeptRecording(() => stateOf([]), async () => { throw new Error('no disk') }))
        broken.start()
        await tick()
        expect(broken.isKept.value).toBe(false)
        const unreadable = page(() => useKeptRecording(() => { throw new TypeError('no document') }))
        unreadable.start()
        await tick(20)
        expect(() => unreadable.look()).not.toThrow()
        // … and never claims anything
        expect(unreadable.isKept.value).toBe(false)
        await unreadable.forget()
    })

    it('a full disk: the page does not claim that everything is kept', async () => {
        let said = ['Eins.']
        const copy = page(() => useKeptRecording(() => stateOf(said)))
        copy.start()
        await vi.waitFor(() => expect(copy.isKept.value).toBe(true))
        browser.step = async () => { throw new DOMException('full', 'QuotaExceededError') }
        said = ['Eins.', 'Zwei.']
        copy.look()
        await vi.waitFor(() => { copy.look(); expect(copy.isKept.value).toBe(false) }, { timeout: 10000 })
        // The same text once more, as soon as there is room
        browser.restart()
        copy.look()
        await vi.waitFor(() => { copy.look(); expect(copy.isKept.value).toBe(true) }, { timeout: 10000 })
    })
})

describe('the next page', () => {
    const interrupted = async (state) => {
        const copy = page(() => useKeptRecording(() => state))
        copy.start()
        await vi.waitFor(() => expect(copy.isKept.value).toBe(true))
        copy.leave()
        await tick(10)
    }

    it('brings what is missing, tells it once, and the browser keeps nothing', async () => {
        await interrupted(stateOf(['Eins.', 'Zwei.'], { rest: [section('Und noch', 2)] }))
        const server = createServer(text(['Eins.']))
        const stored = vi.fn()
        const unsent = page(() => useUnsent({ files: server.files, onStored: stored }))
        await Promise.all([unsent.send(), unsent.send()])
        expect(server.all.get(7)).toBe(text(['Eins.', 'Zwei.', 'Und noch']))
        expect([stored.mock.calls.length, folders(), unsent.waiting.value]).toEqual([1, 0, []])
    })

    it('leaves a recording alone that is still running in another tab, and says nothing about it', async () => {
        const copy = page(() => useKeptRecording(() => stateOf(['Eins.'])))
        copy.start()
        await vi.waitFor(() => expect(copy.isKept.value).toBe(true))
        const server = createServer('')
        const unsent = page(() => useUnsent({ files: server.files, onStored: vi.fn() }))
        await unsent.send()
        expect([server.all.get(7), folders(), unsent.waiting.value]).toEqual(['', 1, []])
    })

    it('not into a transcript that is open on this page: Text keeps the file. It comes as soon as that is closed.', async () => {
        await interrupted(stateOf(['Eins.']))
        const server = createServer('')
        let open = 7
        const unsent = page(() => useUnsent({ files: server.files, onStored: vi.fn(), isOpen: fileId => fileId === open }))
        await unsent.send()
        expect([server.all.get(7), folders()]).toEqual(['', 1])
        open = null
        await unsent.send()
        expect([server.all.get(7), folders()]).toEqual([text(['Eins.']), 0])
    })

    it('nor if somebody opens it while Text is still storing its copy: it waits until that is closed', async () => {
        await interrupted(stateOf(['Eins.']))
        const server = createServer('')
        let open = null
        letTextStore.mockImplementationOnce(async () => { open = 7 })
        const unsent = page(() => useUnsent({ files: server.files, onStored: vi.fn(), isOpen: fileId => fileId === open }))
        await unsent.send()
        expect([server.all.get(7), server.all.size, folders(), unsent.waiting.value.length]).toEqual(['', 1, 1, 1])
        open = null
        await unsent.send()
        expect([server.all.get(7), folders()]).toEqual([text(['Eins.']), 0])
    })

    it('without a connection it waits, and says so. As soon as there is one again, it goes on by itself.', async () => {
        await interrupted(stateOf(['Eins.']))
        const server = createServer('')
        server.cut = () => 'before'
        const unsent = page(() => useUnsent({ files: server.files, onStored: vi.fn() }))
        await unsent.send()
        expect(unsent.waiting.value).toEqual([{ id: expect.any(String), beganAt: expect.any(Number), isLocked: false }])
        server.cut = () => null
        await nextTick()
        window.dispatchEvent(new Event('online'))
        await vi.waitFor(() => expect(unsent.waiting.value).toEqual([]))
        expect(server.all.get(7)).toBe(text(['Eins.']))
    })
})

const dice = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
// Others: SEED=1000 RUNS=200
const [FROM, RUNS] = [Number(process.env.SEED ?? 0), Number(process.env.RUNS ?? 20)]
describe('random recordings: the network is cut, answers get lost, the browser crashes, Text stores now and then', () => {
    it.each(Array.from({ length: 5 }, (_, i) => i))('part %i', async (part) => {
        for (let seed = FROM + part * RUNS + 1; seed <= FROM + part * RUNS + RUNS; seed++) {
            const roll = dice(seed)
            for (let i = 0; i < 3; i++) roll()
            browser = createBrowser()
            vi.stubGlobal('navigator', browser.globals.navigator)
            vi.stubGlobal('indexedDB', { open: browser.globals.indexedDB.open, deleteDatabase: () => { const request = {}; queueMicrotask(() => request.onsuccess()); return request } })
            const hasFile = roll() < 0.8
            const server = createServer(hasFile ? '' : undefined)
            const said = []
            let shown = 0 // so much stands in the document, the rest is on its way
            const copy = page(() => useKeptRecording(() => stateOf(said.slice(0, shown), { fileId: hasFile ? 7 : null, isEmpty: shown === 0, rest: said.slice(shown).map((sentence, i) => section(sentence, shown + i)) })))
            copy.start()
            const count = 1 + Math.floor(roll() * 12)
            for (let i = 1; i <= count; i++) {
                said.push(`Satz ${i}.`)
                if (roll() < 0.7) shown = said.length
                copy.look()
                // Text stores what it has, also half a sentence
                if (hasFile && roll() < 0.3) server.all.set(7, text(said.slice(0, shown)).slice(0, shown && roll() < 0.3 ? -3 : undefined))
                if (roll() < 0.5) await tick()
            }
            await vi.waitFor(() => expect(copy.isKept.value).toBe(true))
            // The crash comes a moment later: what is just being written may be lost
            await copy.settle()
            const isChanged = hasFile && shown > 0 && roll() < 0.2
            if (isChanged) server.all.set(7, `${text(said.slice(0, shown))}\n\nMeine Notiz`)
            const before = server.all.get(7)
            browser.crash()
            // Pages come and go until one has a connection
            for (let tries = 0; tries < 6; tries++) {
                await tick(4)
                browser.restart()
                const isLast = tries === 5
                server.cut = () => isLast ? null : ['before', 'behind', null][Math.floor(roll() * 3)]
                const unsent = page(() => useUnsent({ files: server.files, onStored: () => {} }))
                const sending = unsent.send()
                if (!isLast && roll() < 0.3) { await tick(roll() * 4); browser.crash() } else await sending
            }
            // On a busy computer, a page of this test that has crashed holds its lock a moment longer than in a browser
            for (let more = 0; folders() && more < 10; more++) {
                await tick(20)
                await page(() => useUnsent({ files: server.files, onStored: () => {} })).send()
            }
            const where = `seed ${seed}`
            const whole = [...server.all.values()].filter(content => said.every(sentence => content.includes(sentence)))
            expect(whole, where).toHaveLength(1)
            for (const sentence of said) expect(whole[0].split(sentence), where).toHaveLength(2)
            if (isChanged) expect(server.all.get(7), where).toBe(before)
            else expect(server.all.size, where).toBe(1)
            expect(folders(), where).toBe(0)
        }
    }, 120_000)
})
