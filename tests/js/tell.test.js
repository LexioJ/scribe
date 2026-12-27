import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

const toasts = vi.hoisted(() => [])
vi.mock('@nextcloud/dialogs', () => ({
    showError: vi.fn(), showSuccess: vi.fn(),
    showUndo: vi.fn((message, takeBack) => { const toast = { message, takeBack, hideToast: vi.fn() }; toasts.push(toast); return toast }),
}))
import { showError, showSuccess } from '@nextcloud/dialogs'
import { announce, announcement, offerUndo, tell, tellError } from '../../src/utils/tell.js'

beforeEach(() => { announcement.value = ''; toasts.length = 0 })

describe('what Nextcloud only shows for a moment', () => {
    it('is also there for whoever does not see it: people copied a text twice, because nothing told that it had worked', async () => {
        tell('Text copied')
        await nextTick()
        expect(showSuccess).toHaveBeenCalledExactlyOnceWith('Text copied')
        expect(announcement.value).toBe('Text copied')
        tellError('The text could not be copied.')
        await nextTick()
        expect(showError).toHaveBeenCalledExactlyOnceWith('The text could not be copied.')
        expect(announcement.value).toBe('The text could not be copied.')
    })

    it('names and titles are no HTML: the library of Nextcloud reads a message as such', async () => {
        const name = '<img src=x onerror=alert(1)> & Co'
        tell(`“${name}” is deleted`)
        await nextTick()
        const shown = document.createElement('div')
        shown.innerHTML = showSuccess.mock.lastCall[0] // as the library does it
        expect(shown.querySelector('img')).toBeNull()
        expect(shown.textContent).toBe(`“${name}” is deleted`)
        expect(announcement.value).toBe(`“${name}” is deleted`)
        tellError(name)
        expect(showError.mock.lastCall[0]).not.toContain('<')
        // The one with a way back does not
        offerUndo(name, () => {})
        expect(toasts.at(-1).message).toBe(name)
    })

    it('is said again if the same happens twice: a screen reader only reads what changes', async () => {
        const said = []
        await announce('Text copied')
        const done = announce('Text copied')
        said.push(announcement.value)
        await done
        said.push(announcement.value)
        expect(said).toEqual(['', 'Text copied'])
    })
})

it('only the latest change can be taken back: a pile of messages lay over the buttons, and the older ones did not work any more', async () => {
    const takeBack = vi.fn()
    offerUndo('This was said by Ben now', () => {})
    offerUndo('This was said by Anna now', takeBack)
    expect(toasts.map(({ hideToast }) => hideToast.mock.calls.length)).toEqual([1, 0])
    toasts[1].takeBack()
    expect(takeBack).toHaveBeenCalledOnce()
    await nextTick()
    expect(announcement.value).toBe('This was said by Anna now')
    // The dialog has said it
    offerUndo('“Kaja” replaced', () => {}, { isSaid: true })
    await nextTick()
    expect(announcement.value).toBe('This was said by Anna now')
})
