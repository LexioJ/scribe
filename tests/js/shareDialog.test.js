import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, vars = {}) => path.replace(/\{(\w+)\}/g, (all, key) => vars[key]), generateOcsUrl: path => `/ocs${path}` }))
const state = vi.hoisted(() => ({ capabilities: null }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: (app, key, fallback) => app === 'core' ? state[key] ?? fallback : fallback }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => ({ uid: 'gerda', displayName: 'Gerda Lehner' }) }))
const http = vi.hoisted(() => ({ get: null, post: null, delete: null }))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const element = tag => (props, { slots, attrs }) => h(tag, attrs, Object.values(slots).map(slot => slot()))
    return {
        NcAvatar: element('i'),
        NcButton: (props, { slots, attrs }) => h(attrs.href ? 'a' : 'button', { type: 'button', ...attrs }, Object.values(slots).map(slot => slot())),
        NcDialog: { props: ['name'], render() { return h('div', { role: 'dialog' }, [h('h2', this.name), this.$slots.default()]) } },
        NcNoteCard: element('div'),
    }
})

import ShareDialog from '../../src/components/ShareDialog.vue'

let app
let root
let shares // on the server
const flat = element => element.textContent.replace(/\s+/g, ' ').trim()
const settle = async () => { await new Promise(resolve => setTimeout(resolve)); await nextTick() }
/** Names in the list to choose from */
const offered = () => [...root.querySelectorAll('.person-form li button > span:last-child')].map(flat)
const choose = async (name) => { [...root.querySelectorAll('.person-form li button')].find(b => b.textContent.includes(name)).click(); await settle() }
const readers = () => [...root.querySelectorAll('.share__people li')].map(flat)
const button = label => [...root.querySelectorAll('button')].find(b => b.getAttribute('aria-label') === label)
const person = (shareWith, label, shareType = 0) => ({ label, value: { shareType, shareWith } })

beforeEach(async () => {
    shares = [{ id: '3', share_type: 0, share_with: 'jonas', share_with_displayname: 'Jonas Wolf', permissions: 3 }]
    http.get = vi.fn(async (url, { params } = {}) => {
        const found = (...list) => list.filter(({ label }) => label.toLowerCase().includes(params.search.toLowerCase()))
        return { data: { ocs: { data: url.endsWith('/sharees')
            ? { exact: { users: found(person('karim', 'Karim Haddad')), groups: [] }, users: found(person('gerda', 'Gerda Lehner'), person('jonas', 'Jonas Wolf'), person('petra', 'Petra Wallner')), groups: found(person('buerger', 'Bürgerservice', 1)) }
            : shares } } }
    })
    http.post = vi.fn(async (url, { shareType, shareWith }) => {
        const share = { id: '9', share_type: shareType, share_with: shareWith, share_with_displayname: shareWith === 'karim' ? 'Karim Haddad' : shareWith, permissions: 1 }
        shares = [...shares, share]
        return { data: { ocs: { data: share } } }
    })
    http.delete = vi.fn(async () => {})
    root = document.body.appendChild(document.createElement('div'))
    app = createApp({ render: () => h(ShareDialog, { file: { path: 'Scribe/Umzug.md', fileId: 7 }, title: 'Umzug', people: [{ key: 'user:anna', name: 'Anna Berger', userId: 'anna' }, { key: 'user:gerda', name: 'Gerda Lehner', userId: 'gerda' }, { key: 'name:Miriam', name: 'Miriam', userId: null }] }) })
    app.mount(root)
    await settle()
    await settle()
})
afterEach(() => {
    app.unmount()
    root.remove()
})

it('one click on a name, and they can read it, but not change it', async () => {
    expect(flat(root)).toMatch(/^Share\s*Umzug/)
    // Otherwise people look for a button to confirm it
    const input = root.querySelector('.person-form input')
    expect(flat(document.getElementById(input.getAttribute('aria-describedby')))).toBe('A click on the name is enough. They can read it, but not change it.')
    await choose('Karim Haddad')
    expect(http.post).toHaveBeenCalledExactlyOnceWith('/ocs/apps/files_sharing/api/v1/shares', { path: '/Scribe/Umzug.md', shareType: 0, shareWith: 'karim', permissions: 1 })
    expect(readers()).toEqual([expect.stringContaining('Jonas Wolf can edit'), expect.stringContaining('Karim Haddad')])
    expect(flat(root.querySelector('[role=status]'))).toBe('Karim Haddad can read it now.')
    // The next one can be chosen at once
    expect(document.activeElement).toBe(root.querySelector('.person-form input'))
})

it('offers who was there first, and nobody who can read it already or has no account', () => {
    expect(offered()).toEqual(['Anna Berger', 'Karim Haddad', 'Petra Wallner', 'Bürgerservice Group'])
})

it('also a group', async () => {
    await choose('Bürgerservice')
    expect(http.post.mock.lastCall[1]).toMatchObject({ shareType: 1, shareWith: 'buerger' })
})

it('takes it back again', async () => {
    button('Remove Jonas Wolf').click()
    await settle()
    expect(http.delete).toHaveBeenCalledExactlyOnceWith('/ocs/apps/files_sharing/api/v1/shares/3')
    expect(readers()).toEqual([])
    expect(flat(root)).toContain('Only you so far.')
    expect(offered()).toContain('Jonas Wolf')
    expect(root.contains(document.activeElement)).toBe(true)
})

it('a name that is only typed shares nothing: Enter takes the only one who matches', async () => {
    const input = root.querySelector('.person-form input')
    const type = async (words) => { input.value = words; input.dispatchEvent(new Event('input')); await nextTick() }
    const enter = async () => { root.querySelector('.person-form').dispatchEvent(new Event('submit', { cancelable: true })); await settle(); await settle() }
    await type('a')
    await enter()
    expect(http.post).not.toHaveBeenCalled()
    await type('Niemand')
    await enter()
    expect(http.post).not.toHaveBeenCalled()
    await type('petra')
    await enter()
    expect(http.post.mock.lastCall[1]).toMatchObject({ shareWith: 'petra' })
})

it('… but only once the server has said who else there is: the only Karl so far may be the wrong one', async () => {
    const input = root.querySelector('.person-form input')
    let answer
    const usual = http.get
    http.get = vi.fn((url, ...more) => url.endsWith('/sharees') ? new Promise(resolve => { answer = users => resolve({ data: { ocs: { data: { exact: { users: [], groups: [] }, users, groups: [] } } } }) }) : usual(url, ...more))
    const enter = async () => { root.querySelector('.person-form').dispatchEvent(new Event('submit', { cancelable: true })); await settle() }
    input.value = 'Karim'
    input.dispatchEvent(new Event('input'))
    await nextTick()
    expect(offered()).toEqual(['Karim Haddad'])
    await enter()
    expect(http.post).not.toHaveBeenCalled()
    answer([person('karim', 'Karim Haddad'), person('karim2', 'Karim Aziz')])
    await settle()
    expect(http.post).not.toHaveBeenCalled()
    expect(offered()).toEqual(['Karim Haddad', 'Karim Aziz'])
    // The list has the focus, so the next Enter means one of them
    expect(flat(document.activeElement)).toContain('Karim Haddad')
    // If there is only one, nobody has to press it twice
    input.value = 'Karim A'
    input.dispatchEvent(new Event('input'))
    await enter()
    answer([person('karim2', 'Karim Aziz')])
    await settle()
    expect(http.post.mock.lastCall[1]).toMatchObject({ shareWith: 'karim2' })
})

it('loses no letter while it still looks up who can read it already', async () => {
    app.unmount()
    let answer
    const usual = http.get
    http.get = vi.fn((url, ...more) => url.endsWith('/sharees') ? usual(url, ...more) : new Promise(resolve => { answer = () => resolve({ data: { ocs: { data: shares } } }) }))
    app = createApp({ render: () => h(ShareDialog, { file: { path: 'Scribe/Umzug.md', fileId: 7 }, title: 'Umzug', people: [] }) })
    app.mount(root)
    await settle()
    const input = root.querySelector('.person-form input')
    input.value = 'Pe'
    input.dispatchEvent(new Event('input'))
    answer()
    await settle()
    expect(root.querySelector('.person-form input')).toBe(input)
    expect(input.value).toBe('Pe')
    input.value = ''
    input.dispatchEvent(new Event('input'))
    await nextTick()
    expect(offered()).not.toContain('Jonas Wolf') // can read it already
})

it('says so if it is not allowed', async () => {
    http.post.mockRejectedValue(new Error('403'))
    await choose('Karim Haddad')
    expect(flat(root.querySelector('[role=alert]'))).toContain('could not be shared')
    expect(readers()).toHaveLength(1)
})

it('everything else is in Files', () => {
    expect(root.querySelector('a').getAttribute('href')).toBe('/apps/files/files/7?dir=%2FScribe&opendetails=true')
})

describe('nobody found', () => {
    const said = () => flat(root.querySelector('.person-form__nobody[role=status]'))
    const type = async (name) => {
        const input = root.querySelector('.person-form input')
        input.value = name
        input.dispatchEvent(new Event('input'))
        await new Promise(resolve => setTimeout(resolve, 300))
        await settle()
    }

    it('says so: four of five people waited in front of an empty space', async () => {
        expect(said()).toBe('')
        await type('Miriam')
        expect(offered()).toEqual([])
        expect(said()).toContain('Nobody found for “Miriam”. Try the whole name or the e-mail address.')
        expect(said()).toContain('your administrators may have limited')
        await type('Kar')
        expect([offered(), said()]).toEqual([['Karim Haddad'], ''])
    })

    it.each([[true, true], [false, false], [undefined, false]])('offers a link for people without an account only if links are allowed (%s)', async (enabled, isOffered) => {
        app.unmount()
        state.capabilities = { files_sharing: { public: { enabled } } }
        app = createApp({ render: () => h(ShareDialog, { file: { path: 'Scribe/Umzug.md', fileId: 7 }, title: 'Umzug', people: [] }) })
        app.mount(root)
        await settle()
        await type('Miriam')
        expect(said().includes('Whoever has no account can read it with a link.')).toBe(isOffered)
        // Right there: below the list, nobody with an enlarged page saw the way
        expect(root.querySelector('.person-form .person-form__groups a')?.getAttribute('href')).toBe(isOffered ? '/apps/files/files/7?dir=%2FScribe&opendetails=true' : undefined)
        // On an enlarged page only the first lines are in sight
        if (isOffered) expect(said().indexOf('Create a link in Files')).toBeLessThan(said().indexOf('Only people and groups'))
        await type('Kar')
        expect(root.querySelector('.person-form a')).toBeNull()
    })

    it('says who can read it already, and does not send anybody looking for them', async () => {
        const there = () => flat(root.querySelector('.person-form__there'))
        expect(there()).toBe('')
        await type('Jonas')
        expect(there()).toBe('Can read it already: Jonas Wolf')
        expect(root.querySelector('.person-form__nobody').textContent.trim()).toBe('')
        // The one who shares it as well
        await type('gerda')
        expect(there()).toBe('Can read it already: Gerda Lehner')
        expect(root.querySelector('.person-form__there button')).toBeNull()
        // Others who match are offered all the same
        await type('a')
        expect([there(), offered()]).toEqual(['Can read it already: Jonas Wolf, Gerda Lehner', ['Anna Berger', 'Karim Haddad', 'Petra Wallner']])
        await type('Miriam')
        expect([there(), said().includes('Nobody found')]).toEqual(['', true])
    })

    it('forgets that a search did not work as soon as somebody types on', async () => {
        const answer = http.get
        http.get = vi.fn(async () => { throw new Error('500') })
        await type('Xav')
        expect(said()).toBe('The search did not work. Please try again.')
        http.get = vi.fn(() => new Promise(() => {}))
        await type('Xave')
        expect([said(), flat(root.querySelector('.person-form__searching'))]).toEqual(['', 'Searching …'])
        http.get = answer
        await type('Karim')
        expect(offered()).toEqual(['Karim Haddad'])
    })

    it('says that it is searching as long as there is no answer, but not to a screen reader with every letter', async () => {
        const answer = http.get
        let go
        http.get = vi.fn((...args) => new Promise((resolve) => { go = () => resolve(answer(...args)) }))
        const waiting = () => root.querySelector('.person-form__searching')
        expect(waiting()).toBeNull()
        await type('Miriam')
        expect(flat(waiting())).toBe('Searching …')
        expect(waiting().getAttribute('aria-hidden')).toBe('true')
        expect(said()).toBe('')
        go()
        await settle()
        expect(waiting()).toBeNull()
        expect(said()).toContain('Nobody found')
    })

    it('says something else if the search has failed', async () => {
        const works = http.get
        http.get = vi.fn(async () => { throw new Error('offline') })
        await type('Miriam')
        expect(said()).toBe('The search did not work. Please try again.')
        http.get = works
        await type('Karim')
        expect(said()).toBe('')
    })
})
