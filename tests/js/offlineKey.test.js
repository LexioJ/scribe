// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createBrowser } from './helpers/browserStorage.js'

const MARK = 'scribe_keys_of()'
let browser, windows, stored
/** A page of the platform, with our script as the browser runs it */
function openPage({ user = 'eva', root = '', logout = '/index.php/logout?requesttoken=x', hasNavigation = true } = {}) {
    const own = new EventTarget()
    const document = { head: { dataset: user ? { user } : {} }, getElementById: id => id === 'initial-state-core-settingsNavEntries' && logout ? { value: btoa(JSON.stringify({ logout: { href: logout } })) } : null }
    const page = Object.assign(own, { _oc_webroot: root, location: { href: `https://cloud.example${root}/index.php/apps/files/`, origin: 'https://cloud.example' }, ...(hasNavigation && { navigation: new EventTarget() }) })
    const localStorage = {
        getItem: key => stored.get(key) ?? null,
        // The browser tells it to the other pages only
        setItem: (key, value) => { stored.set(key, value); for (const other of windows) if (other !== page) other.dispatchEvent(Object.assign(new Event('storage'), { key, newValue: value })) },
    }
    windows.push(page)
    new Function('window', 'document', 'localStorage', 'indexedDB', 'navigator', readFileSync('src/offlineKey.js', 'utf8'))(page, document, localStorage, browser.globals.indexedDB, browser.globals.navigator)
    const link = href => ({ closest: () => href && { href: new URL(href, page.location.href).href } })
    return {
        press(href, { type = 'click', isRefused = false } = {}) {
            const event = Object.assign(new Event(type, { cancelable: true }))
            Object.defineProperty(event, 'target', { value: link(href) })
            if (isRefused) event.preventDefault()
            page.dispatchEvent(event)
            return event.defaultPrevented
        },
        lead: href => page.navigation.dispatchEvent(Object.assign(new Event('navigate', { cancelable: true }), { destination: { url: new URL(href, page.location.href).href } })),
    }
}
/** A recording that waits, with what the server needs to open it or without */
async function keepRecording(id, { hasServer = true } = {}) {
    const folder = await (await browser.root.getDirectoryHandle('scribe-unsent', { create: true })).getDirectoryHandle(id, { create: true })
    if (!hasServer) return
    const stream = await (await folder.getFileHandle('server', { create: true })).createWritable()
    await stream.write('locked')
    await stream.close()
}
const settle = () => new Promise(resolve => setTimeout(resolve, 20))
const left = () => [...browser.keys.keys()].filter(name => !name.startsWith('whose('))

beforeEach(async () => {
    browser = createBrowser()
    windows = []
    stored = new Map([[MARK, 'eva']])
    await keepRecording('r1')
    for (const name of ['page()/o1', 'o1/r1']) browser.keys.set(name, 'key')
    browser.keys.set('whose()', 'eva')
})
afterEach(() => vi.restoreAllMocks())

describe('signing out', () => {
    it.each([
        ['as usual', '/index.php/logout?requesttoken=x', '/index.php/logout?requesttoken=x'],
        ['without index.php', '/logout?requesttoken=x', '/logout?requesttoken=x'],
        ['with SAML', 'https://cloud.example/index.php/apps/user_saml/saml/sls?requesttoken=x', '/index.php/apps/user_saml/saml/sls?requesttoken=x'],
        ['with OpenID Connect', 'https://cloud.example/index.php/apps/user_oidc/sls', '/index.php/apps/user_oidc/sls'],
    ])('%s: the keys go, and nothing holds it up', async (_, logout, address) => {
        const page = openPage({ logout })
        await settle()
        expect(left()).toHaveLength(2)
        expect(page.press(address)).toBe(false)
        await settle()
        expect([left(), stored.get(MARK), browser.keys.size]).toEqual([[], '', 0])
    })
    it('any other link changes nothing, and neither does one that Scribe has held back', async () => {
        const page = openPage()
        page.press('/index.php/apps/files/')
        page.press('https://elsewhere.example/logout')
        page.press(null)
        page.press('/index.php/logout', { isRefused: true })
        await settle()
        expect(left()).toHaveLength(2)
    })
    it('in a new tab, and by a script', async () => {
        openPage().press('/index.php/logout', { type: 'auxclick' })
        await settle()
        expect(left()).toEqual([])
        browser.keys.set('page()/o1', 'key')
        stored.set(MARK, 'eva')
        openPage().lead('/index.php/logout?requesttoken=x')
        await settle()
        expect(left()).toEqual([])
    })
    it('this page is gone before it has done anything: another tab does it', async () => {
        const page = openPage()
        openPage()
        await settle()
        const { open } = browser.globals.indexedDB
        browser.globals.indexedDB.open = vi.fn().mockReturnValueOnce({}).mockImplementation(open)
        page.press('/index.php/logout')
        await settle()
        expect(left()).toEqual([])
    })
    it('… or, if there is none, the next page for signing in', async () => {
        const { open } = browser.globals.indexedDB
        const page = openPage()
        await settle()
        browser.globals.indexedDB.open = () => ({})
        page.press('/index.php/logout')
        browser.globals.indexedDB.open = open
        await settle()
        expect(left()).toHaveLength(2)
        openPage({ user: null })
        await settle()
        expect(left()).toEqual([])
    })
    it('a browser without the Navigation API', async () => {
        openPage({ hasNavigation: false }).press('/index.php/logout')
        await settle()
        expect(left()).toEqual([])
    })
})

describe('a page that opens', () => {
    it.each([['of the same person', 'eva', 2], ['of somebody else', 'ben', 0], ['for signing in: the session is over', null, 0]])('%s', async (_, user, count) => {
        openPage({ user })
        await settle()
        expect(left()).toHaveLength(count)
    })
    it('the browser has crashed before the mark was on the disk: what lies beside the keys tells it as well', async () => {
        stored.clear()
        openPage()
        await settle()
        expect([left().length, stored.get(MARK)]).toEqual([2, 'eva'])
        stored.clear()
        openPage({ user: 'ben' })
        await settle()
        expect(left()).toEqual([])
    })
    it('nobody knows whose they are: they go', async () => {
        stored.clear()
        browser.keys.delete('whose()')
        openPage()
        await settle()
        expect(left()).toEqual([])
    })
    it('leaves another Nextcloud below the same address alone', async () => {
        for (const name of ['page(/two)/o2', 'o2/r2//two']) browser.keys.set(name, 'key')
        await keepRecording('r2')
        openPage({ user: 'ben' })
        await settle()
        expect(left()).toEqual(['page(/two)/o2', 'o2/r2//two'])
        openPage({ user: null, root: '/two' })
        await settle()
        expect(left()).toEqual([])
    })
})

it('a recording the server could not open keeps its key, all others go', async () => {
    await keepRecording('r3', { hasServer: false })
    for (const name of ['o1/r3', 'o1/gone']) browser.keys.set(name, 'key')
    openPage({ user: null })
    await settle()
    expect(left()).toEqual(['o1/r3'])
})
