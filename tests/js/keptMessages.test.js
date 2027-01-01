// @vitest-environment jsdom
import { createApp } from 'vue'
import { expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/router', () => ({ generateUrl: path => `/cloud${path}`, generateFilePath: () => '' }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const element = tag => ({ render() { return h(tag, [this.$attrs.name, this.$attrs.description, ...Object.values(this.$slots).map(slot => slot())]) } })
    return Object.fromEntries(['NcActionButton', 'NcActions', 'NcEmptyContent', 'NcLoadingIcon', 'NcNoteCard', 'NcPopover', 'NcTextField', 'NcActionLink', 'NcCheckboxRadioSwitch'].map(name => [name, element('div')]).concat([['NcButton', element('a')]]))
})
import RecordingBar from '../../src/components/RecordingBar.vue'
import ResultHeader from '../../src/components/ResultHeader.vue'

function show(component, props) {
    const root = document.createElement('div')
    const app = createApp(component, props)
    app.mount(root)
    const [text, link] = [root.textContent.replace(/\s+/g, ' '), root.querySelector('a[href="/cloud/login"]')]
    app.unmount()
    return { text, link }
}

it('signed out in the middle: what becomes of the words, why, and the way back', () => {
    const { text, link } = show(RecordingBar, { state: 'recording', isSignedOut: true, isKept: true, userName: 'Eva Lindner' })
    expect(text).toContain('The recording goes on, everything is kept on this device. You have been signed out. Please sign in again in another tab. Then everything is stored.')
    expect(link.target).toBe('_blank')
    expect(show(RecordingBar, { state: 'recording', isSignedOut: true, isSomebodyElse: true, userName: 'Eva Lindner' }).text).toContain('Please sign in as Eva Lindner again.')
    expect(show(RecordingBar, { state: 'recording' }).link).toBeNull()
})

const FILE = { fileId: 7, path: 'Scribe/x.md' }
it('at the end nobody is told to copy what this device keeps', () => {
    const props = { file: FILE, title: 'x', folder: '/Scribe', isTextUnsaved: true, isNew: true }
    expect(show(ResultHeader, props).text).toContain('copy the text before you leave')
    const kept = show(ResultHeader, { ...props, isKept: true, isSignedOut: true })
    expect(kept.text).toContain('It is kept on this device, and Scribe stores it as soon as it can. You have been signed out.')
    expect(kept.text).not.toContain('copy the text before')
    expect(kept.link).toBeTruthy()
    expect(show(ResultHeader, { ...props, isTextUnsaved: false, audioFailed: true, isSoundUnsent: true }).text).toMatch(/The sound is still on this device/)
})
