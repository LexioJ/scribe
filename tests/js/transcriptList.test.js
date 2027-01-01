import { readdirSync, readFileSync } from 'fs'
import { compileStyle, parse } from 'vue/compiler-sfc'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

vi.mock('@nextcloud/vue', () => {
    const plain = tag => (props, { slots }) => h(tag, [slots.default?.(), slots.list?.()])
    return {
        NcActionButton: plain('button'), NcAppNavigation: plain('nav'), NcAppNavigationNew: plain('button'), NcAppNavigationSearch: plain('div'), NcButton: plain('button'),
        NcAppNavigationItem: ({ name }) => h('li', h('a', name)),
    }
})
vi.mock('@nextcloud/vue/composables/useIsMobile', () => ({ useIsMobile: () => ref(false) }))

vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => `/cloud${path}` }))
vi.mock('@nextcloud/initial-state', () => ({ loadState: () => ({ platformName: 'Wolke' }) }))

import TranscriptList from '../../src/components/TranscriptList.vue'

let app
afterEach(() => { app?.unmount(); app = null })

it('only a title that ends with a time or in brackets takes several lines, and the name of the link is always the whole one', () => {
    const titles = ['Besprechung, 29. Dez. 2026 (3)', 'Besprechung, 29. Dez. 2026 (improved)', 'Besprechung, 29. Dez. 2026', 'Budget (Entwurf) für 2027', 'Besprechung, 29. Dez. 2026, 9.00', 'Meeting, Dec 29, 2026, 2.30 PM']
    const root = document.createElement('div')
    app = createApp(TranscriptList, { files: titles.map((title, i) => ({ fileId: i + 1, title, modified: new Date() })) })
    app.mount(root)
    const entries = [...root.querySelectorAll('li')]
    expect(entries.map(entry => entry.querySelector('a').textContent.trim())).toEqual(titles)
    expect(entries.map(entry => entry.classList.contains('has-ending'))).toEqual([true, true, false, false, true, true])
})

it('only the window of the installed app has a way back to the platform: its bar is missing there', () => {
    const find = () => {
        const root = document.createElement('div')
        app?.unmount()
        app = createApp(TranscriptList, { files: [] })
        app.mount(root)
        return root.querySelector('a.platform')
    }
    expect(find()).toBeNull()
    window.history.replaceState(null, '', '/?window=own')
    vi.stubGlobal('matchMedia', () => ({ matches: true }))
    const link = find()
    // Not in the same window: a recording may be running
    expect([link.getAttribute('href'), link.target]).toEqual(['/cloud/', '_blank'])
    expect(link.textContent).toMatch(/Open \{platform\}.*new tab.*notifications/s)
    vi.unstubAllGlobals()
    window.history.replaceState(null, '', '/')
})

it('and these lines win against the library, which keeps every name in a single one', () => {
    const { styles: [style] } = parse(readFileSync('src/components/TranscriptList.vue', 'utf8')).descriptor
    const { code } = compileStyle({ source: style.content, id: 'data-v-1', scoped: true, filename: 'TranscriptList.vue' })
    const assets = 'node_modules/@nextcloud/vue/dist/assets'
    const library = readdirSync(assets).filter(name => /^NcAppNavigationItem-.*\.css$/.test(name)).map(name => readFileSync(`${assets}/${name}`, 'utf8')).join('')
    /** How many classes and attributes the strongest rule for the name has */
    const strength = (css, value) => Math.max(...[...css.replace(/\/\*[^]*?\*\//g, '').matchAll(/([^{}]*app-navigation-entry__name[^{}]*)\{[^}]*white-space: (\w+)/g)]
        .filter(([,, is]) => is === value).flatMap(([, selectors]) => selectors.split(',')).map(selector => selector.match(/[.[]/g).length))
    expect(strength(library, 'nowrap')).toBeGreaterThan(0)
    expect(strength(code, 'normal')).toBeGreaterThan(strength(library, 'nowrap'))
})

describe('a word nobody finds among the titles', () => {
    const files = [{ fileId: 1, title: 'Team', modified: new Date() }, { fileId: 2, title: 'Ruderverein', modified: new Date() }]
    async function look(words, props = {}) {
        const root = document.createElement('div')
        const asked = []
        app = createApp(TranscriptList, { files, currentId: 2, canSearchText: true, onSearch: what => asked.push(what), ...props })
        app.mount(root)
        app._instance.setupState.query = words
        await nextTick()
        return { root, asked, titles: () => [...root.querySelectorAll('li')].map(entry => entry.textContent), offer: () => root.querySelector('.search-text') }
    }
    it('may stand in the open transcript, which stays in the list', async () => {
        const { titles, offer, asked } = await look(' Strom ')
        expect(titles()).toEqual(['Ruderverein'])
        expect(offer().textContent).toContain('Search in this transcript')
        offer().click()
        await nextTick()
        expect(asked).toEqual(['Strom'])
        expect(titles()).toHaveLength(2)
    })
    it('nothing is offered if a title fits, or if no text is open', async () => {
        expect((await look('rud')).offer()).toBe(null)
        app.unmount()
        const { offer, titles, root } = await look('Strom', { currentId: null, canSearchText: false })
        expect([offer(), titles()]).toEqual([null, []])
        expect(root.textContent).toContain('No transcript with this title.')
    })
})
