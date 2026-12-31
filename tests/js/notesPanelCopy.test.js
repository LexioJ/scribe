import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick, shallowRef } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/vue', async () => ({ NcButton: (props, { slots, attrs }) => h('button', attrs, Object.values(slots).map(slot => slot())) }))
const nothing = vi.hoisted(() => () => ({ default: { setup: (props, { expose }) => { expose({ unsaved: () => null }); return () => null } } }))
vi.mock('../../src/components/NotesView.vue', nothing)
vi.mock('../../src/components/OpenSuggestions.vue', nothing)
vi.mock('../../src/components/LookThrough.vue', nothing)
vi.mock('../../src/utils/overviewText.js', () => ({ copyOverview: async () => {} }))
vi.mock('../../src/utils/tell.js', () => ({ tell: vi.fn(), tellError: vi.fn() }))
import NotesPanel from '../../src/components/NotesPanel.vue'
import { tell } from '../../src/utils/tell.js'

let app
afterEach(() => app.unmount())

it.each([[1, 2, 'Overview copied. Without the suggestions that are still open: 3'], [0, 2, 'Overview copied. Without the suggestions that are still open: 2'], [0, 0, 'Overview copied']])('whoever copies the overview gets to know how many suggestions are missing, %i in sight and %i that wait', async (inSight, waiting, message) => {
    const live = { notes: shallowRef([{ kind: 'point', text: 'Start im März', person: '', at: 0 }]), suggestions: shallowRef(Array.from({ length: inSight }, (_, id) => ({ id: `${id}` }))), heldCount: shallowRef(waiting), showHeld: () => [], isLate: shallowRef(false), listSpoken: () => [] }
    const root = document.createElement('div')
    app = createApp({ render: () => h(NotesPanel, { fileId: 7, live }) })
    app.mount(root)
    await nextTick()
    ;[...root.querySelectorAll('button')].find(button => button.textContent.includes('Copy the overview')).click()
    await vi.waitFor(() => expect(tell).toHaveBeenLastCalledWith(message))
})
