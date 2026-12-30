import { readdirSync, readFileSync } from 'fs'
import { compileStyle, parse } from 'vue/compiler-sfc'
import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, ref } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))

vi.mock('@nextcloud/vue', () => {
    const plain = tag => (props, { slots }) => h(tag, [slots.list?.(), slots.default?.()])
    return {
        NcActionButton: plain('button'), NcAppNavigation: plain('nav'), NcAppNavigationNew: plain('button'), NcAppNavigationSearch: plain('div'), NcButton: plain('button'),
        NcAppNavigationItem: ({ name }) => h('li', h('a', name)),
    }
})
vi.mock('@nextcloud/vue/composables/useIsMobile', () => ({ useIsMobile: () => ref(false) }))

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
