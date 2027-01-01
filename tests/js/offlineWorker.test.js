// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { webcrypto } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ offline: { isOn: true, parts: { all: ['js/scribe-main.mjs', 'js/words-1.js', 'css/scribe-main.css'], whisper: ['js/ort.wasm'] } }, keeps: true, hasModel: false }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key) => state[key] }))
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key]) }))
vi.mock('../../src/utils/platform.js', () => ({ platformName: () => 'Wolke' }))
vi.mock('../../src/utils/logger.js', () => ({ warn: vi.fn(), debug: vi.fn() }))
vi.mock('../../src/utils/modelCache.js', () => ({ isModelCached: async () => state.hasModel }))
const keys = vi.hoisted(() => new Map())
vi.mock('../../src/utils/journal.js', () => ({
    keepsUnsent: () => state.keeps,
    pageKeyName: (owner = 'eva') => `page/${owner}`,
    hasKey: async name => keys.has(name),
    knownPageKey: async () => keys.get('page/eva'),
    pageKey: async (owner = 'page/eva') => {
        if (!keys.has(owner)) keys.set(owner, await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']))
        return keys.get(owner)
    },
}))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'eva' }) }))
import { forgetOffline, isReadyOffline, keepForOffline, partAddress, wantOffline } from '../../src/utils/offlineStart.js'

const O = 'http://localhost:3000'
const HOME = `${O}/apps/scribe/`
const HTML = '<!doctype html><html><head data-user="eva"><title>Scribe</title></head><body><input id="initial-state-scribe-journal">Eva Lindner</body></html>'
let places, server, isOnline, asked, registrations

/** The store of the browser. A page and its worker share it. */
const addressOf = (request) => new URL(request.url ?? request, O).href
const without = address => address.split('?')[0]
function createPlace() {
    const entries = new Map()
    return {
        entries,
        async put(request, answer) { entries.set(addressOf(request), { body: new Uint8Array(await answer.arrayBuffer()), headers: [...answer.headers], status: answer.status }) },
        async match(request, { ignoreSearch } = {}) {
            const wanted = addressOf(request)
            const [, found] = [...entries].find(([address]) => address === wanted || (ignoreSearch && without(address) === without(wanted))) ?? []
            return found && new Response(found.body, { headers: found.headers, status: found.status })
        },
        keys: async () => [...entries.keys()].map(url => ({ url })),
        delete: async url => entries.delete(addressOf(url)),
    }
}
const caches = {
    open: async (name) => { if (!places.has(name)) places.set(name, createPlace()); return places.get(name) },
    keys: async () => [...places.keys()],
    delete: async name => places.delete(name),
    match: async (request, { cacheName }) => places.get(cacheName)?.match(request),
}
/** The worker as the browser runs it */
function startWorker(file = 'src/offlineWorker.js', scope = HOME) {
    const listeners = {}
    const self = { location: { origin: O }, addEventListener: (name, listener) => { listeners[name] = listener }, skipWaiting: vi.fn(), clients: { claim: vi.fn() }, registration: { scope, unregister: vi.fn(async () => { registrations.length = 0 }) } }
    const indexedDB = { open: () => {
        const opening = {}
        queueMicrotask(() => {
            opening.result = { close() {}, transaction: () => ({ objectStore: () => ({ get: (owner) => { const asking = {}; queueMicrotask(() => { asking.result = keys.get(owner); asking.onsuccess() }); return asking } }) }) }
            opening.onsuccess()
        })
        return opening
    } }
    new Function('self', 'caches', 'indexedDB', 'fetch', 'crypto', readFileSync(file, 'utf8'))(self, caches, indexedDB, fetch, webcrypto)
    return {
        /** @returns {Promise<Response>|null} null: the worker leaves it alone */
        ask(path, { method = 'GET', mode = 'cors' } = {}) {
            let answer = null
            listeners.fetch?.({ request: { url: new URL(path, O).href, method, mode }, respondWith: (own) => { answer = own } })
            return answer
        },
        open() { return this.ask(scope, { mode: 'navigate' }) },
        async activate() { let work; listeners.activate({ waitUntil: (own) => { work = own } }); await work },
    }
}
beforeEach(() => {
    Object.assign(state, { keeps: true, hasModel: false })
    const small = new Map()
    vi.stubGlobal('localStorage', { getItem: name => small.get(name) ?? null, setItem: (name, value) => small.set(name, value), clear: () => small.clear() })
    // Somebody has recorded something here
    localStorage.setItem('scribe_offline()', 'true')
    delete navigator.connection
    state.offline.isOn = true
    places = new Map()
    keys.clear()
    registrations = []
    asked = []
    isOnline = true
    server = new Map([
        ['/apps/scribe/', () => new Response(HTML, { headers: { 'Content-Type': 'text/html', 'Content-Security-Policy': "script-src 'nonce-1'" } })],
        ...['/js/scribe-main.mjs', '/js/words-1.js', '/css/scribe-main.css', '/js/ort.wasm'].map(name => [`/custom_apps/scribe${name}`, () => new Response(`new ${name}`)]),
        ['/core/common.js', () => new Response('core')],
    ])
    vi.stubGlobal('fetch', vi.fn(async (request) => {
        const url = new URL(request.url ?? request, O)
        asked.push(url.pathname)
        if (!isOnline) throw new TypeError('Failed to fetch')
        const answer = server.get(url.pathname)?.() ?? new Response('gone', { status: 404 })
        return answer
    }))
    vi.stubGlobal('caches', caches)
    vi.stubGlobal('crypto', webcrypto)
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: {
        register: vi.fn(async (url) => { registrations.push({ active: { scriptURL: url }, unregister: async () => { registrations.length = 0 } }) }),
        getRegistrations: async () => registrations,
    } })
    window.history.replaceState(null, '', '/apps/scribe/')
    document.head.innerHTML = '<script src="/core/common.js?v=1"></script><script src="/custom_apps/scribe/js/scribe-main.mjs?v=5"></script>'
    delete document.head.dataset.scribeKept
})
afterEach(() => { vi.unstubAllGlobals(); delete navigator.serviceWorker; document.head.innerHTML = '' })

describe('without a connection', () => {
    it('the page opens, with all its parts, and knows that it is an old one', async () => {
        expect(await keepForOffline()).toBe(true)
        expect(navigator.serviceWorker.register).toHaveBeenCalledWith(`${HOME}worker`, { updateViaCache: 'none' })
        isOnline = false
        const worker = startWorker()
        const page = await worker.open()
        expect(await page.text()).toBe(HTML.replace('<head', '<head data-scribe-kept="true"'))
        expect(page.headers.get('content-security-policy')).toBe("script-src 'nonce-1'")
        for (const part of ['/custom_apps/scribe/js/words-1.js', '/custom_apps/scribe/js/scribe-main.mjs?v=5', '/core/common.js?v=1', '/custom_apps/scribe/js/words-1.js?v=1735000000']) expect((await worker.ask(part)).status, part).toBe(200)
        expect((await worker.ask('/custom_apps/scribe/js/other.js')).type).toBe('error')
    })

    it('scripts for speech recognition come below the address of the page, wherever the app lies, and never from the network', async () => {
        state.hasModel = true
        await keepForOffline()
        expect(partAddress('ort.wasm')).toBe(`${HOME}part/ort.wasm`)
        const worker = startWorker()
        asked.length = 0
        expect(await (await worker.ask(partAddress('ort.wasm'))).text()).toBe('new /js/ort.wasm')
        expect((await worker.ask(`${partAddress('words-1.js')}?v=3`)).status).toBe(200)
        expect((await worker.ask(partAddress('other.js'))).type).toBe('error')
        expect(asked).toEqual([])
    })

    it('after signing out nobody learns anything about anybody', async () => {
        await keepForOffline()
        const all = [...places.values()].flatMap(({ entries }) => [...entries.values()]).map(({ body }) => new TextDecoder().decode(body)).join()
        expect(all).not.toMatch(/Eva Lindner|nonce-1/)
        keys.clear() // what Nextcloud does
        isOnline = false
        const page = await startWorker().open()
        const text = await page.text()
        expect(text).toContain('sign in to Wolke once')
        expect(text).not.toMatch(/eva/i)
    })

    it('nothing was kept yet: the browser says itself that there is no connection', async () => {
        isOnline = false
        expect((await startWorker().open()).type).toBe('error')
        expect(places.size).toBe(0)
    })
})

describe('with a connection everything is as if there was no worker', () => {
    it('always asks the network first', async () => {
        await keepForOffline()
        server.set('/apps/scribe/', () => new Response('the new page'))
        server.set('/custom_apps/scribe/js/words-1.js', () => new Response('other words'))
        const worker = startWorker()
        expect(await (await worker.open()).text()).toBe('the new page')
        expect(await (await worker.ask('/custom_apps/scribe/js/words-1.js')).text()).toBe('other words')
    })
    it('leaves alone whatever asks for data, changes something, or belongs to somebody else', () => {
        const worker = startWorker()
        expect([worker.ask('/apps/scribe/api/recordings'), worker.ask('/remote.php/dav/files/eva/x.md'), worker.ask('/apps/scribe/js/a.js', { method: 'POST' }), worker.ask('https://elsewhere.example/a.js')]).toEqual([null, null, null, null])
    })
    it('hands on what the server refuses, also the login', async () => {
        await keepForOffline()
        server.set('/apps/scribe/', () => new Response('maintenance', { status: 503 }))
        expect((await startWorker().open()).status).toBe(503)
        expect((await startWorker().ask('/core/other.js')).status).toBe(404)
    })
    it('whatever is broken in the store, a page with a connection opens', async () => {
        await keepForOffline()
        places.get('scribe-offline()').entries.forEach((entry) => { entry.body = new TextEncoder().encode('{broken') })
        expect(await (await startWorker().open()).text()).toBe(HTML)
        isOnline = false
        expect((await startWorker().open()).type).toBe('error')
    })
    it('a page from before an update finds its late parts, although the server has others by now', async () => {
        await keepForOffline()
        server.delete('/custom_apps/scribe/js/words-1.js')
        expect(await (await startWorker().ask('/custom_apps/scribe/js/words-1.js')).text()).toBe('new /js/words-1.js')
    })
    it('a train in a tunnel: after ten seconds the kept page comes', async () => {
        await keepForOffline()
        vi.useFakeTimers()
        fetch.mockImplementation(() => new Promise(() => {}))
        const page = startWorker().open()
        await vi.advanceTimersByTimeAsync(10_000)
        vi.useRealTimers()
        expect(await (await page).text()).toContain('data-scribe-kept')
    })
})

describe('an update of Scribe', () => {
    const parts = () => [...places.keys()].filter(name => name.includes('parts'))
    const update = () => {
        state.offline = { isOn: true, parts: { all: ['js/scribe-main.mjs', 'js/words-2.js'], whisper: [] } }
        server.set('/custom_apps/scribe/js/words-2.js', () => new Response('words 2'))
        server.set('/apps/scribe/', () => new Response(HTML.replace('Scribe</title>', 'Scribe 2</title>'), { headers: { 'Content-Type': 'text/html' } }))
    }
    const before = state.offline
    afterEach(() => { state.offline = before })

    it('takes all of the new one, and then the old one goes', async () => {
        await keepForOffline()
        const [old] = parts()
        update()
        await keepForOffline()
        expect(parts()).toHaveLength(1)
        expect(parts()[0]).not.toBe(old)
        isOnline = false
        expect(await (await startWorker().open()).text()).toContain('Scribe 2')
        expect((await startWorker().ask('/custom_apps/scribe/js/words-2.js')).status).toBe(200)
    })
    it('breaks off in the middle: the old one still opens, with its own parts', async () => {
        await keepForOffline()
        update()
        server.delete('/custom_apps/scribe/js/words-2.js')
        expect(await keepForOffline()).toBe(false)
        isOnline = false
        const worker = startWorker()
        expect(await (await worker.open()).text()).not.toContain('Scribe 2')
        expect((await worker.ask('/custom_apps/scribe/js/words-1.js')).status).toBe(200)
    })
    it('never keeps a login or the page of an update as Scribe', async () => {
        await keepForOffline()
        const kept = JSON.stringify([...places.get('scribe-offline()').entries.values()][0].body)
        server.set('/apps/scribe/', () => new Response('<html><head></head>Nextcloud is being updated</html>'))
        expect(await keepForOffline()).toBe(false)
        expect(JSON.stringify([...places.get('scribe-offline()').entries.values()][0].body)).toBe(kept)
    })
    it('Whisper only comes along if its model is there: it has 21 MB', async () => {
        await keepForOffline()
        expect(asked).not.toContain('/custom_apps/scribe/js/ort.wasm')
        state.hasModel = true
        await keepForOffline()
        expect(asked).toContain('/custom_apps/scribe/js/ort.wasm')
        expect(parts()).toHaveLength(1)
    })
})

describe('15 MB are only loaded for whoever may need them', () => {
    const loaded = () => [...places.keys()].length
    beforeEach(() => localStorage.clear())

    it('not for somebody who only looks at Scribe', async () => {
        expect(await keepForOffline()).toBe(false)
        expect([loaded(), asked, registrations]).toEqual([0, [], []])
    })
    it('after a recording, and from then on every new version', async () => {
        wantOffline()
        expect(await keepForOffline()).toBe(true)
        localStorage.clear() // as after signing out: what is there already stays up to date
        expect(await keepForOffline()).toBe(true)
    })
    it('in the installed app', async () => {
        window.history.replaceState(null, '', '/apps/scribe/?window=own')
        vi.stubGlobal('matchMedia', () => ({ matches: true }))
        expect(await keepForOffline()).toBe(true)
    })
    it.each([{ saveData: true }, { type: 'cellular' }])('not where it costs money, but whoever presses the button gets it: %o', async (connection) => {
        wantOffline()
        Object.defineProperty(navigator, 'connection', { configurable: true, value: connection })
        expect(await keepForOffline()).toBe(false)
        expect(loaded()).toBe(0)
        expect(await keepForOffline({ isAsked: true })).toBe(true)
        // Everything is there: only the page itself is fetched, and that is small
        asked.length = 0
        expect(await keepForOffline()).toBe(true)
        expect(asked).toEqual(['/apps/scribe/'])
    })
    it('the settings know whether it is ready, and for whom', async () => {
        expect(await isReadyOffline('/apps/scribe/', 'eva')).toBe(false)
        await keepForOffline({ isAsked: true })
        expect(await isReadyOffline('/index.php/apps/scribe/', 'eva')).toBe(true)
        expect(await isReadyOffline('/apps/scribe/', 'somebody-else')).toBe(false)
        expect(await isReadyOffline('/cloud1/apps/scribe/', 'eva')).toBe(false)
        keys.clear() // signed out
        expect(await isReadyOffline('/apps/scribe/', 'eva')).toBe(false)
    })
})

describe('two Nextclouds below one address', () => {
    const visit = async (root, title) => {
        window.history.replaceState(null, '', `${root}/apps/scribe/`)
        server.set(`${root}/apps/scribe/`, () => new Response(HTML.replace('Eva Lindner', title), { headers: { 'Content-Type': 'text/html' } }))
        expect(await keepForOffline({ isAsked: true })).toBe(true)
    }
    const open = root => startWorker('src/offlineWorker.js', `${O}${root}/apps/scribe/`).open()

    it('each opens its own page, and one that has kept nothing never shows that of the other', async () => {
        await visit('/cloud', 'Eva of cloud')
        isOnline = false
        expect((await open('/cloud1')).type).toBe('error')
        isOnline = true
        await visit('/cloud1', 'Eva of cloud1')
        isOnline = false
        expect(await (await open('/cloud')).text()).toContain('Eva of cloud<')
        expect(await (await open('/cloud1')).text()).toContain('Eva of cloud1<')
        expect(await (await open('/cloud1/index.php')).text()).toContain('Eva of cloud1<')
    })
    it('switching off one of them leaves the other alone', async () => {
        await visit('/cloud', 'A')
        await visit('/cloud1', 'B')
        await startWorker('src/offlineWorkerOff.js', `${O}/cloud/apps/scribe/`).activate()
        expect([...places.keys()].every(name => name.includes('(/cloud1)'))).toBe(true)
        await visit('/cloud', 'A')
        state.offline.isOn = false
        await keepForOffline()
        expect([...places.keys()].every(name => name.includes('(/cloud1)'))).toBe(true)
        isOnline = false
        expect(await (await open('/cloud1')).text()).toContain('B<')
    })
    it('what was kept by one cannot be opened as that of the other, whatever its name', async () => {
        await visit('/cloud', 'A')
        places.set('scribe-offline(/cloud1)', places.get('scribe-offline(/cloud)'))
        isOnline = false
        expect(await (await open('/cloud1')).text()).toContain('There is no connection')
    })
})

describe('nothing waits for ever, otherwise the browser lets no other worker take over', () => {
    const never = () => new Promise(() => {})
    /** @returns {Promise<string>} what has come within a minute and a quarter */
    const within = async (work) => {
        let end = 'HANGS'
        Promise.resolve(work).then((answer) => { end = answer.type === 'error' ? 'nothing' : 'an answer' }, () => { end = 'nothing' })
        // The encryption is a real one and takes its time
        for (let i = 0; i < 750; i++) {
            await vi.advanceTimersByTimeAsync(100)
            await new Promise(resolve => setImmediate(resolve))
        }
        return end
    }
    beforeEach(async () => { state.hasModel = true; await keepForOffline(); vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] }) })
    afterEach(() => vi.useRealTimers())
    const asks = worker => ({ page: worker.open(), part: worker.ask('/custom_apps/scribe/js/words-1.js'), own: worker.ask(partAddress('ort.wasm')) })

    it.each([
        ['the network', () => vi.stubGlobal('fetch', vi.fn(never)), { page: 'an answer', part: 'an answer', own: 'an answer' }],
        ['the network and the store', () => { vi.stubGlobal('fetch', vi.fn(never)); vi.spyOn(caches, 'match').mockImplementation(never) }, { page: 'nothing', part: 'nothing', own: 'nothing' }],
        ['the network and the parts', () => { vi.stubGlobal('fetch', vi.fn(never)); vi.spyOn(caches, 'open').mockImplementation(never) }, { page: 'an answer', part: 'nothing', own: 'nothing' }],
        ['only the store', () => vi.spyOn(caches, 'match').mockImplementation(never), { page: 'an answer', part: 'an answer', own: 'nothing' }],
    ])('%s hangs', async (what, breakIt, wanted) => {
        breakIt()
        const all = asks(startWorker())
        const ends = Object.fromEntries(await Promise.all(Object.entries(all).map(async ([name, work]) => [name, within(work)]).map(async (pair) => { const [name, end] = await pair; return [name, await end] })))
        expect(ends).toEqual(wanted)
        vi.restoreAllMocks()
    })
    it('a slow server still comes, if nothing is kept', async () => {
        places.clear()
        vi.stubGlobal('fetch', vi.fn(() => new Promise(resolve => setTimeout(() => resolve(new Response('late')), 20_000))))
        expect(await within(startWorker().open())).toBe('an answer')
    })
    it('the one that takes its place goes, even if the store hangs', async () => {
        vi.spyOn(caches, 'keys').mockImplementation(never)
        const worker = startWorker('src/offlineWorkerOff.js')
        expect(await within(worker.activate().then(() => new Response('')))).toBe('an answer')
        expect(registrations).toHaveLength(0)
        vi.restoreAllMocks()
    })
})

describe('whoever uses this browser can change what lies in its store', () => {
    const planted = '<script>steal()</script>'
    const change = async (work) => {
        const place = places.get('scribe-offline()')
        const current = await (await place.match('/scribe-offline/current')).json()
        work(current)
        await place.put('/scribe-offline/current', new Response(JSON.stringify(current)))
    }
    beforeEach(async () => { await keepForOffline(); isOnline = false })

    it('a planted page is not shown', async () => {
        await change((current) => { current.page = btoa(planted) })
        expect(await (await startWorker().open()).text()).not.toContain('steal')
    })
    it('nothing runs on the page for whoever is signed out', async () => {
        keys.clear()
        await change((current) => { current.locked = { title: planted, text: planted, language: '"><script>steal()</script>' } })
        const page = await startWorker().open()
        expect(await page.text()).not.toContain('<script')
        expect(page.headers.get('content-security-policy')).toMatch(/^default-src 'none'/)
    })
    it('a planted script is not handed out, and the next visit loads the right one', async () => {
        const [name] = [...places.keys()].filter(own => own.includes('parts'))
        await places.get(name).put('/custom_apps/scribe/js/words-1.js', new Response(planted))
        await places.get(name).put('/custom_apps/scribe/js/new.js', new Response(planted))
        const worker = startWorker()
        expect((await worker.ask('/custom_apps/scribe/js/words-1.js')).type).toBe('error')
        expect((await worker.ask('/custom_apps/scribe/js/new.js')).type).toBe('error')
        // … nor under the name of another part
        await places.get(name).put('/custom_apps/scribe/js/words-1.js', new Response('new /js/scribe-main.mjs'))
        expect((await worker.ask('/custom_apps/scribe/js/words-1.js')).type).toBe('error')
    })
    it('after 30 days without a connection it does not open any more', async () => {
        const now = Date.now()
        vi.spyOn(Date, 'now').mockReturnValue(now + 29 * 24 * 3600_000)
        expect((await startWorker().open()).status).toBe(200)
        Date.now.mockReturnValue(now + 31 * 24 * 3600_000)
        expect((await startWorker().open()).status).toBe(503)
        vi.restoreAllMocks()
    })
    it('files of people are never kept, whatever they are called', async () => {
        isOnline = true
        document.head.insertAdjacentHTML('beforeend', '<script src="/remote.php/dav/files/eva/geheim.js"></script><script src="/index.php/core/preview.png?fileId=7"></script>')
        await keepForOffline()
        expect(asked.filter(path => /remote\.php|preview/.test(path))).toEqual([])
        expect(startWorker().ask('/remote.php/dav/files/eva/Bild.png')).toBeNull()
    })
})

describe('switched off, every page of the platform takes our worker away', () => {
    const run = () => new Function('window', 'navigator', readFileSync('src/offlineWorkerGone.js', 'utf8'))({ location: { origin: O }, _oc_webroot: '/cloud', caches }, navigator)
    it('only ours, and what it has kept', async () => {
        const left = []
        registrations = ['/cloud/apps/scribe/worker', '/cloud/index.php/apps/scribe/worker', '/cloud1/apps/scribe/worker', '/cloud/apps/files/worker', '/apps/scribe/worker'].map(path => ({ active: { scriptURL: O + path }, unregister: async () => { left.push(path) } }))
        for (const name of ['scribe-offline(/cloud)', 'scribe-offline-parts(/cloud)-1', 'scribe-offline(/cloud1)', 'other']) places.set(name, createPlace())
        run()
        await new Promise(resolve => setTimeout(resolve, 20))
        expect(left).toEqual(['/cloud/apps/scribe/worker', '/cloud/index.php/apps/scribe/worker'])
        expect([...places.keys()]).toEqual(['scribe-offline(/cloud1)', 'other'])
    })
    it('a browser without any of this has no error', () => {
        expect(() => new Function('window', 'navigator', readFileSync('src/offlineWorkerGone.js', 'utf8'))({ location: { origin: O } }, {})).not.toThrow()
    })
})

describe('getting rid of it', () => {
    it('switched off: the page takes everything away', async () => {
        await keepForOffline()
        state.offline.isOn = false
        await keepForOffline()
        expect([places.size, registrations.length]).toEqual([0, 0])
    })
    it('also if administrators only forbid the copies of recordings', async () => {
        await keepForOffline()
        state.keeps = false
        expect(await keepForOffline()).toBe(false)
        expect([places.size, registrations.length]).toEqual([0, 0])
    })
    it('also without any page of ours: the worker that takes its place cleans up and goes, and answers nothing', async () => {
        await keepForOffline()
        places.set('somebody-else', createPlace())
        const worker = startWorker('src/offlineWorkerOff.js')
        await worker.activate()
        expect([[...places.keys()], registrations.length, worker.open()]).toEqual([['somebody-else'], 0, null])
    })
    it('leaves the workers of others alone', async () => {
        registrations.push({ active: { scriptURL: `${O}/apps/files/worker.js` }, unregister: vi.fn() })
        await forgetOffline()
        expect(registrations[0].unregister).not.toHaveBeenCalled()
    })
})

describe('something in front of the server answers for it', () => {
    const answerWith = (status) => { for (const name of server.keys()) server.set(name, () => new Response(`<h1>${status}</h1>`, { status, headers: { 'Content-Type': 'text/html' } })) }
    it('404: Scribe was removed, so nothing stays behind. Another fault changes nothing.', async () => {
        await keepForOffline()
        const worker = startWorker()
        // Without an answer of Nextcloud itself, a 404 comes from a proxy. During an update an app is away for a moment.
        const [running, updating] = [{ installed: true, maintenance: false }, { installed: true, maintenance: true }]
        for (const [status, isLeft, nextcloud] of [[500, true, running], [403, true, running], [404, true, null], [404, true, updating], [404, false, running]]) {
            answerWith(status)
            if (nextcloud) server.set('/status.php', () => new Response(JSON.stringify(nextcloud)))
            else server.delete('/status.php')
            expect(await (await worker.open()).text()).toBe(`<h1>${status}</h1>`)
            await new Promise(resolve => setTimeout(resolve, 20))
            expect([...places.keys()].some(name => name.startsWith('scribe-offline')), String(status)).toBe(isLeft)
        }
    })
    it('404 of a proxy, and right after that the server is back: the kept page stays', async () => {
        await keepForOffline()
        const page = server.get('/apps/scribe/')
        answerWith(404)
        server.set('/status.php', () => {
            server.set('/apps/scribe/', page)
            return new Response(JSON.stringify({ installed: true, maintenance: false }))
        })
        await startWorker().open()
        await new Promise(resolve => setTimeout(resolve, 20))
        expect([...places.keys()].some(name => name.startsWith('scribe-offline'))).toBe(true)
    })
    it.each([502, 504])('%i: the kept page comes, and knows that it is the server', async (status) => {
        await keepForOffline()
        answerWith(status)
        const page = await startWorker().open()
        expect(page.status).toBe(200)
        expect(await page.text()).toContain('<head data-scribe-kept="true" data-scribe-gateway="true"')
        expect((await startWorker().ask('/custom_apps/scribe/js/words-1.js')).status).toBe(200)
        // Without any connection it does not claim that
        isOnline = false
        expect(await (await startWorker().open()).text()).not.toContain('gateway')
    })
    it('nothing is kept, or not for whoever is signed in, or for too long: the answer comes as it is', async () => {
        answerWith(502)
        expect(await (await startWorker().open()).text()).toBe('<h1>502</h1>')
        server.set('/apps/scribe/', () => new Response(HTML, { headers: { 'Content-Type': 'text/html' } }))
        for (const name of ['/js/scribe-main.mjs', '/js/words-1.js', '/css/scribe-main.css']) server.set(`/custom_apps/scribe${name}`, () => new Response(name))
        expect(await keepForOffline()).toBe(true)
        answerWith(502)
        const now = Date.now()
        vi.spyOn(Date, 'now').mockReturnValue(now + 31 * 24 * 3600_000)
        expect(await (await startWorker().open()).text()).toBe('<h1>502</h1>')
        vi.restoreAllMocks()
        keys.clear()
        expect(await (await startWorker().open()).text()).toBe('<h1>502</h1>')
    })
    it.each([503, 500, 404, 403])('%i is an answer of the server, for example its page during an update', async (status) => {
        await keepForOffline()
        answerWith(status)
        expect(await (await startWorker().open()).text()).toBe(`<h1>${status}</h1>`)
    })
    it('the store hangs: the answer comes all the same', async () => {
        await keepForOffline()
        answerWith(502)
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        vi.spyOn(caches, 'match').mockImplementation(() => new Promise(() => {}))
        expect(await (await run(startWorker().open(), 90000)).text()).toBe('<h1>502</h1>')
        vi.restoreAllMocks()
        vi.useRealTimers()
    })
})

/** ms: how long each address needs */
const slow = (ms) => { const before = globalThis.fetch; vi.stubGlobal('fetch', vi.fn(async (request) => { const p = new URL(request.url ?? request, O).pathname; const wait = ms[p]; if (wait) await new Promise(r => setTimeout(r, wait)); return before(request) })) }
const run = async (promise, ms) => { let done = false; promise.then(() => { done = true }); for (let t = 0; t < ms && !done; t += 250) await vi.advanceTimersByTimeAsync(250); return promise }
describe('a slow server is no missing connection, and an update brings nothing old', () => {
    it('online, one part hung before: the page needs 2 seconds', async () => {
        await keepForOffline()
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        slow({ '/core/common.js': 12000, '/apps/scribe/': 2000 })
        const worker = startWorker()
        await run(worker.ask('/core/common.js?v=1'), 90000)
        const page = await run(worker.open(), 90000)
        expect(await page.text()).toBe(HTML)
    })
    it('after an update with a slow server, no old part', async () => {
        await keepForOffline()
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
        server.set('/custom_apps/scribe/js/scribe-main.mjs', () => new Response('version 2'))
        slow({ '/custom_apps/scribe/js/scribe-main.mjs': 12000 })
        const answer = await run(startWorker().ask('/custom_apps/scribe/js/scribe-main.mjs?v=6'), 90000)
        expect(await answer.text()).toBe('version 2')
    })
    it('the style of the own window opens as well, although this page has not used it', async () => {
        await keepForOffline()
        isOnline = false
        expect((await startWorker().ask('/custom_apps/scribe/css/scribe-main.css?v=5')).status).toBe(200)
    })
    it('a worker is kept once, without the time behind its address, and found with any other', async () => {
        const own = '/custom_apps/scribe/js/words-1.js'
        const spy = vi.spyOn(performance, 'getEntriesByType').mockReturnValue([{ name: `${O}${own}?v=1798700000000` }])
        await keepForOffline()
        spy.mockRestore()
        const kept = [...places.values()].flatMap(({ entries }) => [...entries.keys()]).filter(address => address.includes(own))
        expect(kept).toEqual([`${O}${own}`])
        isOnline = false
        expect((await startWorker().ask(`${own}?v=1798700009999`)).status).toBe(200)
    })
    it('an update while the page was open: page and parts belong together', async () => {
        await keepForOffline()
        const html2 = v => HTML.replace('<title>', `<script nonce="x" defer src="/custom_apps/scribe/js/scribe-main.mjs?v=${v}"></script><title>`)
        server.set('/apps/scribe/', () => new Response(html2(6), { headers: { 'Content-Type': 'text/html' } }))
        await keepForOffline()
        isOnline = false
        expect(await (await startWorker().open()).text()).not.toContain('v=6')
        // … and with the right one it is kept
        isOnline = true
        server.set('/apps/scribe/', () => new Response(html2(5), { headers: { 'Content-Type': 'text/html' } }))
        expect(await keepForOffline()).toBe(true)
        isOnline = false
        expect(await (await startWorker().open()).text()).toContain('v=5')
    })
    afterEach(() => vi.useRealTimers())
})
