import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApp, h, nextTick } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: path => path }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => null }))
vi.mock('@nextcloud/axios', () => ({ default: { post: async () => ({ data: { contacts: [] } }) } }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const element = (tag, defaults) => (props, { slots, attrs }) => h(tag, { ...defaults, ...attrs }, Object.values(slots).map(slot => slot()))
    return { NcAvatar: element('i'), NcButton: element('button', { type: 'button' }), NcLoadingIcon: element('progress'), NcNoteCard: element('div'), NcPopover: element('div') }
})

import OpenSuggestions from '../../src/components/OpenSuggestions.vue'
import { readSuggestions } from '../../src/utils/notes.js'

const DAY = new Date(2026, 11, 30) // a Wednesday
const SAID = [
    { name: 'Ben Wolf', start: 10, end: 15, text: 'Anna, kannst du die Tische bestellen?' },
    { name: 'Anna Berger', start: 16, end: 20, text: 'Ja, das mache ich bis nächsten Freitag.' },
]
const PEOPLE = [{ key: 'users/anna', name: 'Anna Berger', user: { id: 'anna', displayName: 'Anna Berger' } }, { key: 'users/ben', name: 'Ben Wolf', user: { id: 'ben', displayName: 'Ben Wolf' } }]

let app
let root
let saved
beforeEach(async () => {
    document.documentElement.lang = 'en'
    saved = []
    root = document.body.appendChild(document.createElement('div'))
    const suggestions = readSuggestions('### 2 Tasks\nBen Wolf: Tische bis nächsten Freitag bestellen [00:00:10]', SAID, [], DAY).map((note, i) => ({ ...note, id: `${i}` }))
    app = createApp({ render: () => h(OpenSuggestions, { suggestions, aiState: 'waiting', hasRest: false, people: PEOPLE, day: DAY, readWords: () => SAID, settledAs: () => null, accept: async (...args) => { saved.push(args); return true }, dismiss: async () => {}, undismiss: async () => {} }) })
    app.mount(root)
    await nextTick()
})
afterEach(() => {
    app.unmount()
    root.remove()
})
const flat = (element) => element?.textContent.replace(/\s+/g, ' ').trim()
const press = async (label) => { [...root.querySelectorAll('button')].find(b => flat(b) === label).click(); await nextTick(); await nextTick() }
const due = () => root.querySelector('input[type=date]').value

it('tells beside a suggestion which Friday is meant, before anybody accepts it', () => {
    expect(flat(root.querySelector('.note__text'))).toContain('Anna Berger: Tische bestellen (by Fri, Jan 8, 2027)')
    expect(flat(root.querySelector('.note__meaning'))).toBe('They said “nächsten Freitag”. Here that is Friday, January 8.')
})

it('opens the form with the person, their account and the date; the other Friday is one click away', async () => {
    await press('Change')
    expect(root.querySelector('.person-field input').value).toBe('Anna Berger')
    expect(root.querySelector('.person-field__avatar')).not.toBeNull()
    expect(due()).toBe('2027-01-08')
    await press('or Fri, Jan 1?')
    expect(due()).toBe('2027-01-01')
    expect(flat(root.querySelector('.note__meaning'))).toBe('They said “nächsten Freitag”. Here that is Friday, January 1.“nächsten Freitag” or Fri, Jan 8?')
    root.querySelector('form').dispatchEvent(new Event('submit', { cancelable: true }))
    await nextTick()
    expect(JSON.stringify(saved)).toContain('Tische bestellen (by Fri, Jan 1, 2027)')
})

it('says nothing about another date, and the buttons stay where they are', async () => {
    await press('Change')
    const field = root.querySelector('input[type=date]')
    field.value = '2027-02-01'
    field.dispatchEvent(new Event('input'))
    await nextTick()
    expect(root.querySelector('.note__meaning').style.visibility).toBe('hidden')
})
