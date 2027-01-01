// @vitest-environment jsdom
import { generateKeyPairSync, privateDecrypt, constants, webcrypto } from 'node:crypto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowser } from './helpers/browserStorage.js'

const server = vi.hoisted(() => ({ user: 'anna', keeps: true, isAway: false, pairs: {} }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({ key: server.pairs[server.user]?.public ?? null, owner: `owner-of-${server.user.length}${server.user[0]}`, keeps: server.keeps }) }))
vi.mock('@nextcloud/router', () => ({ generateUrl: path => path }))
vi.mock('@nextcloud/axios', () => ({ default: { post: async (url, { locked }) => {
    if (server.isAway) throw new Error('Network Error')
    try {
        return { data: { key: server.open(server.user, locked) } }
    } catch {
        throw Object.assign(new Error('404'), { response: { status: 404 } })
    }
} } }))
vi.mock('../../src/utils/logger.js', () => ({ warn: vi.fn(), debug: vi.fn(), error: vi.fn() }))
import { beginJournal, expire, forgetOtherKeys, pageKey, keepsUnsent, KEEP_MS, listUnsent, LOCKED, takeExpired, takeUp } from '../../src/utils/journal.js'

for (const name of ['anna', 'ben']) {
    const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    server.pairs[name] = { public: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'), privateKey }
}
server.open = (user, locked) => privateDecrypt({ key: server.pairs[user].privateKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha1' }, Buffer.from(locked, 'base64')).toString('base64')

let browser
beforeEach(() => {
    window.history.replaceState(null, '', '/apps/scribe/')
    Object.assign(server, { user: 'anna', keeps: true, isAway: false })
    browser = createBrowser()
    vi.stubGlobal('navigator', browser.globals.navigator)
    vi.stubGlobal('indexedDB', browser.globals.indexedDB)
    vi.stubGlobal('crypto', webcrypto)
})
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

const sound = text => ({ arrayBuffer: async () => new TextEncoder().encode(text).buffer })
const textOf = blob => new Promise(resolve => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.readAsText(blob) })
/** Without the account that stands beside them */
const keyCount = () => [...browser.keys.keys()].filter(name => !name.startsWith('whose(')).length
const folders = () => browser.root.children.get('scribe-unsent')?.children ?? new Map()
/** All that lies on the disk, as somebody sees it who copies it */
const everything = async () => {
    let all = ''
    for (const [id, folder] of folders()) for (const [name, file] of folder.children) all += `${id} ${name} ${await textOf(file.content)}\n`
    return all
}
const record = async () => {
    const journal = await beginJournal()
    journal.save({ title: 'Sommerfest', segments: ['one'] })
    journal.save({ title: 'Sommerfest', segments: ['one', 'two'] })
    await journal.addSound(0, 0, sound('first'))
    await journal.addSound(0, 1, sound('second'))
    await journal.settle()
    return journal
}

it('after a crash everything is there again, the newest text and the sound in its order', async () => {
    const { id } = await record()
    browser.crash()
    browser.restart()
    expect(await listUnsent()).toEqual([{ id, beganAt: expect.any(Number), isOld: false }])
    const found = await takeUp(id)
    expect(found.state).toEqual({ title: 'Sommerfest', segments: ['one', 'two'] })
    expect(found.sounds).toEqual([{ part: 0, number: 0 }, { part: 0, number: 1 }])
    expect(await Promise.all(found.sounds.map(async piece => textOf(await found.readSound(piece))))).toEqual(['first', 'second'])
})

it('nothing that was said lies there readable, and no name', async () => {
    await record()
    expect(await everything()).not.toMatch(/Sommerfest|two|first|second|anna/)
})

it('with a connection only the server opens it: there is no key in this browser that somebody else could use', async () => {
    const journal = await record()
    await journal.close()
    expect(keyCount()).toBe(0)
    expect([...folders().get(journal.id).children.keys()]).not.toContain('device')
    server.isAway = true
    expect(await takeUp(journal.id)).toBeNull()
    server.isAway = false
    expect((await takeUp(journal.id)).state.title).toBe('Sommerfest')
})

it('without a connection this browser opens it as well, until there is one again, or until somebody signs out', async () => {
    const journal = await record()
    await journal.setOffline(true)
    await journal.setOffline(true)
    await journal.close()
    server.isAway = true
    const found = await takeUp(journal.id)
    expect([found.state.title, keyCount()]).toEqual(['Sommerfest', 1])
    await found.journal.close()
    browser.signOut()
    expect(await takeUp(journal.id)).toBeNull()
    server.isAway = false
    const again = await takeUp(journal.id)
    await again.journal.setOffline(true)
    expect(keyCount()).toBe(1)
    await again.journal.setOffline(false)
    expect(keyCount()).toBe(0)
    await again.journal.setOffline(true)
    await again.journal.forget()
    expect([keyCount(), folders().size]).toEqual([0, 0])
})

it('the next one who signs in here sees none of it, cannot open it, and the key is gone as soon as they open Scribe', async () => {
    const journal = await record()
    await journal.setOffline(true)
    await journal.close()
    // Anna has only closed the browser
    server.user = 'ben'
    expect(await listUnsent()).toEqual([])
    expect(await takeUp(journal.id)).toBe(LOCKED)
    expect(keyCount()).toBe(1)
    await forgetOtherKeys()
    expect(keyCount()).toBe(0)
    server.user = 'anna'
    expect((await listUnsent()).map(({ id }) => id)).toEqual([journal.id])
    expect((await takeUp(journal.id)).state.title).toBe('Sommerfest')
})

it('the key of the page that opens without a connection stays with its user, and goes when somebody else opens Scribe', async () => {
    const own = await pageKey()
    expect(await pageKey()).toBe(own)
    await forgetOtherKeys()
    expect(keyCount()).toBe(1)
    server.user = 'ben'
    await forgetOtherKeys()
    expect(keyCount()).toBe(0)
})

describe('somebody signs out in another tab while a recording runs', () => {
    const signOut = () => {
        browser.signOut()
        window.dispatchEvent(Object.assign(new Event('storage'), { key: 'scribe_keys_of()', newValue: '' }))
    }
    it.each([['without a connection', true], ['with one', false]])('%s: what comes until the end is there after signing in again, and nobody else sees it', async (_, isOffline) => {
        const journal = await record()
        await journal.setOffline(isOffline)
        signOut()
        journal.save({ title: 'Sommerfest', segments: ['one', 'two', 'three'] })
        await journal.addSound(0, 2, sound('third'))
        // The connection goes only now, or once more: no key for whoever comes next
        await journal.setOffline(!isOffline)
        await journal.setOffline(true)
        await journal.settle()
        expect(keyCount()).toBe(0)
        browser.crash()
        browser.restart()
        server.user = 'ben'
        expect([await listUnsent(), await takeUp(journal.id)]).toEqual([[], LOCKED])
        server.user = 'anna'
        const { state, sounds, readSound } = await takeUp(journal.id)
        expect(state.segments).toEqual(['one', 'two', 'three'])
        expect(await Promise.all(sounds.map(async piece => textOf(await readSound(piece))))).toEqual(['first', 'second', 'third'])
    })
    it('once they are certainly back, there are keys again', async () => {
        signOut()
        await pageKey()
        const journal = await record()
        await journal.setOffline(true)
        expect(keyCount()).toBe(2)
    })
})

it('keys of another Nextcloud below the same address stay', async () => {
    browser.keys.set('other/r1//two', 'key')
    await forgetOtherKeys()
    expect(keyCount()).toBe(1)
})

it('own keys stay as long as their recording waits, and go with it', async () => {
    const journal = await record()
    await journal.setOffline(true)
    await forgetOtherKeys()
    expect(keyCount()).toBe(1)
    folders().delete(journal.id)
    await forgetOtherKeys()
    expect(keyCount()).toBe(0)
})

it('the server has another secret for a while: it is still listed, somebody gets to know, and later it opens', async () => {
    const journal = await record()
    await journal.close()
    const { privateKey } = server.pairs.anna
    server.pairs.anna.privateKey = server.pairs.ben.privateKey
    expect(await listUnsent()).toHaveLength(1)
    expect(await takeUp(journal.id)).toBe(LOCKED)
    server.pairs.anna.privateKey = privateKey
    expect((await takeUp(journal.id)).state.title).toBe('Sommerfest')
})

it('no piece can take the place of another one, neither here nor from another recording', async () => {
    const [one, two] = [await record(), await record()]
    await one.close()
    const files = folders().get(one.id).children
    files.set('sound-0-0', files.get('sound-0-1'))
    const found = await takeUp(one.id)
    await expect(found.readSound({ part: 0, number: 0 })).rejects.toThrow()
    await found.journal.close()
    files.set('state', folders().get(two.id).children.get('state'))
    await expect(takeUp(one.id)).rejects.toThrow()
})

it('the same text is never locked the same way twice', async () => {
    const journal = await record()
    const read = () => textOf(folders().get(journal.id).children.get('state').content)
    const before = await read()
    journal.save({ title: 'Sommerfest', segments: ['one', 'two'] })
    await journal.settle()
    expect(await read()).not.toBe(before)
})

it('as long as a tab works on it, no other one gets it', async () => {
    const journal = await record()
    expect(await takeUp(journal.id)).toBeUndefined()
    await journal.close()
    const found = await takeUp(journal.id)
    expect(found).not.toBeNull()
    expect(await takeUp(journal.id)).toBeUndefined()
})

it('as soon as everything is stored, nothing is left, also of what is still being written', async () => {
    const journal = await record()
    browser.step = () => new Promise(resolve => setTimeout(resolve, 5))
    journal.addSound(0, 2, sound('late'))
    journal.save({ title: 'later' })
    await journal.forget()
    journal.save({ title: 'much later' })
    expect(await journal.addSound(0, 3, sound('much later'))).toBe(false)
    await journal.settle()
    expect(folders().size).toBe(0)
    expect(browser.locks.size).toBe(0)
})

describe('after 30 days', () => {
    const DAY = 24 * 3600_000
    const pass = (ms) => vi.setSystemTime(Date.now() + ms)
    beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }) })

    it('it goes, whoever it belongs to, but never one that is still running. Its owner gets to know, once.', async () => {
        const [old, running] = [await record(), await record()]
        await old.close()
        const began = (await listUnsent())[0].beganAt
        server.user = 'ben'
        pass(KEEP_MS - 60_000)
        await listUnsent()
        expect(folders().get(old.id).children.size).toBeGreaterThan(3)
        pass(120_000)
        await listUnsent()
        pass(DAY + 1000)
        await listUnsent()
        // Only that there was one
        expect([...folders().get(old.id).children.keys()]).toEqual(['owner'])
        expect(folders().get(running.id).children.size).toBeGreaterThan(3)
        expect(await takeExpired()).toEqual([])
        server.user = 'anna'
        expect((await listUnsent()).map(({ id }) => id)).toEqual([running.id])
        expect(await takeExpired()).toEqual([began])
        expect(await takeExpired()).toEqual([])
        expect([...folders().keys()]).toEqual([running.id])
    })
    it('nobody deletes their own before somebody has tried to send it', async () => {
        const journal = await record()
        await journal.close()
        pass(KEEP_MS + DAY)
        expect((await listUnsent())[0].isOld).toBe(false)
        pass(DAY + 1000)
        expect((await listUnsent())[0]).toMatchObject({ id: journal.id, isOld: true })
        expect((await takeUp(journal.id)).state.title).toBe('Sommerfest')
    })
    it('a clock that is wrong once deletes nothing, not even of others', async () => {
        const journal = await record()
        await journal.close()
        server.user = 'ben'
        for (const wrong of [400 * DAY, -400 * DAY]) {
            const now = Date.now()
            pass(wrong)
            await listUnsent()
            vi.setSystemTime(now)
            await listUnsent()
        }
        pass(2 * DAY)
        await listUnsent()
        server.user = 'anna'
        expect((await takeUp(journal.id)).state.title).toBe('Sommerfest')
    })
    it('whoever never comes back leaves nothing for ever', async () => {
        const journal = await record()
        await journal.close()
        await expire(journal.id)
        expect(folders().size).toBe(1)
        pass(91 * DAY)
        server.user = 'ben'
        await listUnsent()
        expect(folders().size).toBe(0)
    })
})

it('a folder that was never finished goes after a day', async () => {
    const all = await browser.root.getDirectoryHandle('scribe-unsent', { create: true })
    const file = await (await all.getDirectoryHandle('half', { create: true })).getFileHandle('server', { create: true })
    expect(await listUnsent()).toEqual([])
    expect(folders().size).toBe(1)
    file.lastModified -= 25 * 3600_000
    await listUnsent()
    expect(folders().size).toBe(0)
})

it('if the disk is full it says so, and the next text that fits has all of it', async () => {
    const journal = await record()
    browser.step = async () => { throw new DOMException('full', 'QuotaExceededError') }
    journal.save({ title: 'Sommerfest', segments: ['one', 'two', 'three'] })
    await journal.settle()
    expect(journal.isSafe()).toBe(false)
    browser.restart()
    journal.save({ title: 'Sommerfest', segments: ['one', 'two', 'three', 'four'] })
    await journal.settle()
    expect(journal.isSafe()).toBe(true)
    browser.step = async () => { throw new DOMException('full', 'QuotaExceededError') }
    expect(await journal.addSound(0, 2, sound('lost'))).toBe(false)
    browser.restart()
    // A piece of sound does not come again
    journal.save({ title: 'Sommerfest' })
    await journal.settle()
    expect(journal.isSafe()).toBe(false)
})

it('switched off by the administrators: nothing new, but what is there can still be sent', async () => {
    const journal = await record()
    await journal.close()
    server.keeps = false
    expect(keepsUnsent()).toBe(false)
    expect(await beginJournal()).toBeNull()
    expect(await listUnsent()).toHaveLength(1)
    expect((await takeUp(journal.id)).state.title).toBe('Sommerfest')
})

it('a browser that cannot do it records as before', async () => {
    vi.stubGlobal('navigator', {})
    expect(keepsUnsent()).toBe(false)
    expect([await beginJournal(), await listUnsent()]).toEqual([null, []])
    vi.stubGlobal('navigator', { storage: { getDirectory: async () => { throw new DOMException('private window', 'SecurityError') } } })
    expect([await beginJournal(), await listUnsent()]).toEqual([null, []])
})

/** The same numbers every time, so that a failure can be repeated */
const dice = (seed) => () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648 }
it('the browser breaks off anywhere: what was written is there, nothing half', async () => {
    for (let seed = 1; seed <= 60; seed++) {
        const roll = dice(seed)
        browser = createBrowser()
        vi.stubGlobal('navigator', browser.globals.navigator)
        vi.stubGlobal('indexedDB', browser.globals.indexedDB)
        const journal = await beginJournal()
        let steps = Math.floor(roll() * 40)
        browser.step = async () => { if (steps-- <= 0) { browser.crash(); await browser.step() } if (roll() < 0.3) await new Promise(resolve => setTimeout(resolve, 0)) }
        const kept = new Set()
        const written = []
        for (let i = 0; i < 15; i++) {
            journal.save({ until: i })
            journal.addSound(0, i, sound(`piece ${i}`)).then(isThere => isThere && kept.add(i))
            if (roll() < 0.5) await new Promise(resolve => setTimeout(resolve, 0))
            const file = folders().get(journal.id).children.get('state')
            written.push(file?.content.size ?? 0)
        }
        await new Promise(resolve => setTimeout(resolve, 5))
        browser.crash()
        // What is still being encrypted on a busy computer counts only if it was there by now
        const sure = [...kept]
        browser.restart()
        const found = await takeUp(journal.id)
        const pieces = []
        for (const piece of found.sounds) pieces.push(await found.readSound(piece).then(textOf))
        for (const i of sure) expect(pieces, `seed ${seed}`).toContain(`piece ${i}`)
        expect(pieces.every(piece => /^piece \d+$/.test(piece)), `seed ${seed}`).toBe(true)
        if (written.at(-1) > 0) expect(found.state?.until, `seed ${seed}`).toBeGreaterThanOrEqual(0)
    }
}, 60000)
