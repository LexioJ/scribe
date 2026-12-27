import { describe, it, expect, vi, beforeEach } from 'vitest'
import { createStallWatch } from '../../src/talk/stallWatch.js'

let onRetry
let onGiveUp
let watch
const speak = (seconds) => { for (let i = 0; i < seconds; i++) watch.tick(true) }

beforeEach(() => {
    onRetry = vi.fn()
    onGiveUp = vi.fn()
    watch = createStallWatch({ onRetry, onGiveUp })
})

describe('speech without text', () => {
    it('leads to a second attempt and then to the next source', () => {
        speak(9)
        expect(onRetry).not.toHaveBeenCalled()
        speak(1)
        expect(onRetry).toHaveBeenCalledOnce()
        speak(9)
        expect(onGiveUp).not.toHaveBeenCalled()
        speak(1)
        expect(onGiveUp).toHaveBeenCalledOnce()
    })

    it('does not count silence', () => {
        for (let i = 0; i < 100; i++) watch.tick(false)
        expect(onRetry).not.toHaveBeenCalled()
    })

    it('is forgotten as soon as text arrives', () => {
        speak(12)
        watch.heard()
        speak(9)
        expect(onRetry).toHaveBeenCalledOnce()
        speak(1)
        expect(onRetry).toHaveBeenCalledTimes(2)
        expect(onGiveUp).not.toHaveBeenCalled()
    })

    it('gets more patience if the source has worked before', () => {
        watch.heard()
        speak(10)
        expect(onRetry).toHaveBeenCalledOnce()
        speak(19)
        expect(onGiveUp).not.toHaveBeenCalled()
        speak(1)
        expect(onGiveUp).toHaveBeenCalledOnce()
    })
})
