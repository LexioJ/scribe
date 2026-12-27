import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { awaitCaptions } from '../../src/talk/captionReturn.js'

let call
let onBack
let receive

beforeEach(() => {
    vi.useFakeTimers()
    onBack = vi.fn()
    call = {
        requestCaptions: vi.fn(async () => {}),
        releaseCaptions: vi.fn(async () => {}),
        isActive: () => true,
        onCaption(callback) {
            receive = callback
            return () => { receive = () => {} }
        },
    }
})
afterEach(() => vi.useRealTimers())

describe('waiting for the captions of Talk to come back', () => {
    it('asks again and again, and reports the first finished sentence', async () => {
        const stop = awaitCaptions(call, onBack)
        await vi.advanceTimersByTimeAsync(61_000)
        expect(call.requestCaptions).toHaveBeenCalledTimes(3)
        receive({ text: 'Guten', isFinal: false })
        expect(onBack).not.toHaveBeenCalled()
        receive({ text: 'Guten Morgen.', isFinal: true })
        receive({ text: 'Es geht los.', isFinal: true })
        await vi.advanceTimersByTimeAsync(61_000)
        expect(onBack).toHaveBeenCalledOnce()
        expect(call.requestCaptions).toHaveBeenCalledTimes(3)
        stop() // They are in use now, so they must stay on
        expect(call.releaseCaptions).not.toHaveBeenCalled()
    })

    it('does not mind being refused', async () => {
        call.requestCaptions = vi.fn(async () => { throw new Error('500') })
        awaitCaptions(call, onBack)
        await vi.advanceTimersByTimeAsync(61_000)
        expect(call.requestCaptions).toHaveBeenCalledTimes(3)
    })

    it('switches them off when nobody waits any more', async () => {
        awaitCaptions(call, onBack)()
        expect(call.releaseCaptions).not.toHaveBeenCalled() // not even asked yet
        const stop = awaitCaptions(call, onBack)
        await vi.advanceTimersByTimeAsync(21_000)
        stop()
        stop()
        expect(call.releaseCaptions).toHaveBeenCalledOnce()
        await vi.advanceTimersByTimeAsync(61_000)
        expect(call.requestCaptions).toHaveBeenCalledOnce()
    })
})
