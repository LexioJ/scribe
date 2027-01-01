import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { useRecordingBadge } from '../../src/composables/useRecordingBadge.js'
import { useWakeLock } from '../../src/composables/useWakeLock.js'
import { holdQuiet } from '../../src/utils/quiet.js'
import { isOwnWindow, listenToLaunches, useOwnManifest } from '../../src/utils/ownWindow.js'

const settle = () => new Promise(resolve => setTimeout(resolve))
let scope
beforeEach(() => { scope = effectScope() })
afterEach(() => {
    scope.stop()
    vi.unstubAllGlobals()
    for (const name of ['wakeLock', 'setAppBadge', 'clearAppBadge', 'locks']) delete navigator[name]
    delete document.visibilityState
})
const give = (name, value) => Object.defineProperty(navigator, name, { configurable: true, value })

describe('the manifest', () => {
    it.each([
        ['/apps/scribe/', '/apps/scribe/manifest'],
        ['/apps/scribe', '/apps/scribe/manifest'],
        ['/index.php/apps/scribe/', '/index.php/apps/scribe/manifest'],
        ['/cloud/apps/scribe/', '/cloud/apps/scribe/manifest'],
    ])('lies beside the page %s, and takes the place of the one of Nextcloud', (pathname, expected) => {
        document.head.innerHTML = '<link rel="manifest" href="/apps/theming/manifest/scribe?v=1" crossorigin="use-credentials">'
        useOwnManifest({ origin: 'https://cloud', pathname })
        const links = document.querySelectorAll('link[rel="manifest"]')
        expect([...links].map(({ href }) => href)).toEqual([`https://cloud${expected}`])
        expect(links[0].crossOrigin).toBe('use-credentials')
    })
})

describe('the window of its own', () => {
    afterEach(() => window.history.replaceState(null, '', '/'))
    it.each([
        ['our installed app', '?window=own', true, true],
        ['all of Nextcloud installed, its bar has to stay', '', true, false],
        ['somebody has copied the address into a tab', '?window=own', false, false],
        ['a tab', '', false, false],
    ])('%s', (_, search, isStandalone, expected) => {
        window.history.replaceState(null, '', `/apps/scribe/${search}`)
        vi.stubGlobal('matchMedia', () => ({ matches: isStandalone }))
        expect(isOwnWindow()).toBe(expected)
    })
})

it('a shortcut in a window that is open already is handed on, and browsers without it do no harm', () => {
    const heard = vi.fn()
    listenToLaunches(heard)
    let launch
    vi.stubGlobal('launchQueue', { setConsumer: (consumer) => { launch = consumer } })
    listenToLaunches(heard)
    launch({ targetURL: 'https://cloud/apps/scribe/#start=meeting' })
    launch({})
    expect(heard).toHaveBeenCalledExactlyOnceWith('https://cloud/apps/scribe/#start=meeting')
})

it('files of the computer come as files, one that is gone is left out, and nothing else is opened for them', async () => {
    const [address, files] = [vi.fn(), vi.fn()]
    let launch
    vi.stubGlobal('launchQueue', { setConsumer: (consumer) => { launch = consumer } })
    listenToLaunches(address, files)
    const sound = new File(['x'], 'Sitzung.mp3')
    await launch({ targetURL: 'https://cloud/apps/scribe/?window=own', files: [{ getFile: async () => sound }, { getFile: async () => { throw new DOMException('gone', 'NotFoundError') } }] })
    await launch({ targetURL: 'https://cloud/apps/scribe/?window=own', files: [{ getFile: async () => { throw new DOMException('gone', 'NotFoundError') } }] })
    expect(files).toHaveBeenCalledExactlyOnceWith([sound])
    expect(address).not.toHaveBeenCalled()
})

describe('the screen', () => {
    let locks
    const held = () => locks.filter(({ isHeld }) => isHeld).length
    const show = (visibility) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: visibility })
        // As browsers do it
        if (visibility === 'hidden') locks.filter(({ isHeld }) => isHeld).forEach(lock => lock.release())
        document.dispatchEvent(new Event('visibilitychange'))
    }
    beforeEach(() => {
        locks = []
        show('visible')
        give('wakeLock', { request: vi.fn(async () => {
            const lock = Object.assign(new EventTarget(), { isHeld: true, release: async () => { lock.isHeld = false; lock.dispatchEvent(new Event('release')) } })
            locks.push(lock)
            return lock
        }) })
    })

    it('stays on while it records, not in a pause and not afterwards', async () => {
        const is = ref(false)
        scope.run(() => useWakeLock(() => is.value))
        await settle()
        expect(held()).toBe(0)
        for (const [wanted, expected] of [[true, 1], [false, 0], [true, 1], [false, 0]]) {
            is.value = wanted
            await settle()
            expect(held()).toBe(expected)
        }
    })

    it('is asked for again when somebody comes back to the page', async () => {
        scope.run(() => useWakeLock(() => true))
        await settle()
        show('hidden')
        await settle()
        expect(held()).toBe(0)
        show('visible')
        await settle()
        expect([held(), locks.length]).toEqual([1, 2])
        scope.stop()
        await settle()
        expect(held()).toBe(0)
    })

    it('does not stay on for ever if it was paused while the browser was asked', async () => {
        const is = ref(true)
        scope.run(() => useWakeLock(() => is.value))
        is.value = false
        await settle()
        expect([locks.length, held()]).toEqual([1, 0])
    })

    it('no recording fails because of it', async () => {
        navigator.wakeLock.request.mockRejectedValue(new Error('The battery is low'))
        scope.run(() => useWakeLock(() => true))
        await settle()
        delete navigator.wakeLock
        expect(() => scope.run(() => useWakeLock(() => true))).not.toThrow()
    })
})

describe('the dot at the icon', () => {
    let isShown
    let waiting // others that hold the lock
    beforeEach(() => {
        isShown = true // left by a crash
        waiting = []
        const own = new Set()
        give('setAppBadge', vi.fn(async () => { isShown = true }))
        give('clearAppBadge', vi.fn(async () => { isShown = false }))
        give('locks', {
            query: async () => ({ held: [...own, ...waiting].map(({ name }) => ({ name })) }),
            request: async (name, options, work) => {
                const key = { name }
                own.add(key)
                await work()
                own.delete(key)
            },
        })
    })

    it('is there while it records, and one from a crash goes', async () => {
        const is = ref(false)
        scope.run(() => useRecordingBadge(() => is.value))
        await settle()
        expect(isShown).toBe(false)
        is.value = true
        await settle()
        expect(isShown).toBe(true)
        is.value = false
        await settle()
        expect(isShown).toBe(false)
    })

    it('goes also while the player is still held back, which takes longer than the recording', async () => {
        const is = ref(true)
        scope.run(() => useRecordingBadge(() => is.value))
        const release = holdQuiet()
        await settle()
        is.value = false
        await settle()
        expect(isShown).toBe(false)
        release()
    })

    it('stays if another window is recording', async () => {
        waiting = [{ name: 'scribe-badge' }]
        const is = ref(false)
        scope.run(() => useRecordingBadge(() => is.value))
        await settle()
        expect(isShown).toBe(true)
        is.value = true
        is.value = false
        await nextTick()
        await settle()
        expect(isShown).toBe(true)
    })

    it('needs a browser that knows it', () => {
        delete navigator.setAppBadge
        expect(() => scope.run(() => useRecordingBadge(() => true))).not.toThrow()
    })
})

it('no two parts of Scribe use the same name for a lock, a channel, or what the browser keeps', () => {
    const files = readdirSync('src', { recursive: true }).filter(file => /\.(js|vue)$/.test(file))
    const places = {}
    for (const file of files) {
        for (const [, name] of new Set(readFileSync(`src/${file}`, 'utf8').matchAll(/^(?:export )?const [A-Z_]*(?:NAME|KEY|LOCK|PREFIX|FOLDER|DATABASE) = '(scribe-[^']+)'/gm))) (places[name] ??= []).push(file)
    }
    expect(Object.keys(places).length).toBeGreaterThan(8)
    expect(Object.entries(places).filter(([, own]) => own.length > 1)).toEqual([])
})
