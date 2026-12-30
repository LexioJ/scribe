import { readFileSync } from 'fs'
import { compileStyle, parse } from 'vue/compiler-sfc'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    return { NcButton: { render() { return h('button', this.$slots.default()) } } }
})
import TidyPreview from '../../src/components/TidyPreview.vue'
import { checkTidied } from '../../src/utils/tidyCheck.js'
import { readTidied } from '../../src/utils/tidyText.js'

let app
afterEach(() => app.unmount())

describe('the look of what has to be checked', () => {
    it('reaches the mark, which has no template: without it, it is black on dark brown in dark mode', () => {
        const root = document.createElement('div')
        // As in the dialog, so this knows what a place looks like
        const body = 'Wir öffnen um Viertel nach zwei.'
        const blocks = readTidied('Wir öffnen um 15:15 Uhr.', body)
        app = createApp({ render: () => h(TidyPreview, { blocks, places: checkTidied(blocks, body).places }) })
        app.mount(root)
        const mark = root.querySelector('mark')
        expect(mark.textContent).toBe('15:15')

        const { styles: [style] } = parse(readFileSync('src/components/TidyPreview.vue', 'utf8')).descriptor
        const { code } = compileStyle({ source: style.content, id: TidyPreview.__scopeId, scoped: true, filename: 'TidyPreview.vue' })
        const [, selector] = code.match(/([^{}]*\bmark\b[^{}]*)\{[^}]*color: inherit/)
        expect(mark.matches(selector.replace(/\/\*[^]*?\*\//g, '').trim())).toBe(true)
    })
})
