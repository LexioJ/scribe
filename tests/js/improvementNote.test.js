import { afterEach, expect, it, vi } from 'vitest'
import { createApp, h } from 'vue'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key] ?? all) }))
vi.mock('@nextcloud/vue', async () => {
    const { h } = await import('vue')
    const plain = tag => (props, { slots }) => h(tag, slots.default?.())
    return { NcButton: plain('button'), NcNoteCard: plain('div') }
})
vi.mock('../../src/utils/platform.js', () => ({ platformName: () => 'Nextcloud' }))
import ImprovementNote from '../../src/components/ImprovementNote.vue'

let app
afterEach(() => app.unmount())
function read(props) {
    const root = document.createElement('div')
    app = createApp({ render: () => h(ImprovementNote, { state: 'working', ...props }) })
    app.mount(root)
    return root.textContent.replace(/\s+/g, ' ').trim()
}
const MINUTES = 60

it.each([
    [null, 'After a long recording, this can take half an hour or longer.'], // begun before an update
    [5 * MINUTES, 'This can take a few minutes.'],
    [45 * MINUTES, 'This can take a quarter of an hour or longer.'],
    [125 * MINUTES, 'This can take half an hour or longer.'], // it was 39.5 minutes
    [240 * MINUTES, 'This can take an hour or longer.'],
])('after %s seconds of sound it says: %s', (seconds, words) => {
    const text = read({ seconds })
    expect(text).toContain(words)
    expect(text.match(/this (takes|can take)/gi)).toHaveLength(1)
    // Servers differ, nobody can keep a promise
    expect(text).not.toContain('takes')
    expect(text).toContain('You can close this page, Nextcloud will notify you.')
})
it('promises nothing for an import either', () => {
    expect(read({ isImport: true })).toContain('This can take a third of its length or longer.')
})
it('says which text the minutes are based on until then', () => {
    expect(read({})).toContain('Until then, minutes are based on the present text.')
})
it('a dictation has no voices to tell apart, and no minutes', () => {
    expect(read({ isDictation: true, seconds: 5 * MINUTES })).toBe('Scribe is writing a more accurate version from the sound. This can take a few minutes. You can close this page, Nextcloud will notify you.')
})

it('without a voice it says so, and what can be done about it', () => {
    expect(read({ state: 'failed', hasNoVoice: true })).toBe('No voice could be heard in the sound, so there is no more accurate version. Your text from the recording is unchanged. If somebody was speaking, check which microphone is selected. Got it')
    expect(read({ state: 'failed', hasNoVoice: true, isImport: true })).toBe('No voice could be heard in this recording, so there is no text. Check whether it is the right file. Got it')
    expect(read({ state: 'failed' })).toContain('could not be created')
})
it('… and while it looks once more', () => {
    expect(read({ hasNoVoice: true, seconds: 45 * MINUTES })).toBe('No voice was found in the sound so far. Scribe looks once more. Your text from the recording is unchanged. This can take a quarter of an hour or longer. You can close this page, Nextcloud will notify you.')
})
it('nothing was recognized while recording: nobody reads that a text is unchanged that never was', () => {
    expect(read({ hasText: false, seconds: 5 * MINUTES })).toBe('Scribe is writing the text from the sound. This can take a few minutes. You can close this page, Nextcloud will notify you.')
    expect(read({ hasText: false, hasNoVoice: true })).not.toContain('unchanged')
    // “Only on this device” was chosen while it waited
    expect(read({ hasText: false, isSentAnyway: true })).toBe('Scribe is writing the text from the sound. For this, the sound still goes to the speech service, although you have chosen “Only on this device” since then: without it, there would be no text at all. This can take half an hour or longer. You can close this page, Nextcloud will notify you.'.replace('This can take half an hour or longer.', 'After a long recording, this can take half an hour or longer.'))
    // The administrators have switched the service off
    expect(read({ hasText: false, isOff: true })).toContain('is switched off at the moment. Scribe keeps the recording for up to a day')
    expect(read({ isOff: true })).toContain('Scribe tries it again for some minutes. Your text from the recording is unchanged.')
    expect(read({ isImport: true, isOff: true })).toContain('for up to a day')
    expect(read({ isImport: true, isOff: true, state: 'failed' })).toBe('The recording could not be turned into text, because the speech service was switched off. Please contact your administration. Got it')
    expect(read({ isOff: true, state: 'failed' })).toBe('The more accurate version could not be created. Your text from the recording is unchanged. Got it')
    expect(read({ hasText: false, state: 'failed' })).toContain('The recording could not be turned into text.')
    expect(read({ hasText: false, state: 'failed', hasNoVoice: true })).toBe('Not a word was recognized, so there is no text from speech. If somebody was speaking, check which microphone is selected. Got it')
})
