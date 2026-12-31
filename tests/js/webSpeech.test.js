import { describe, it, expect, vi, afterEach } from 'vitest'
import {
    getSpeechRecognitionCtor,
    mapToBcp47,
    checkWebSpeechAvailability,
    installWebSpeechLanguage,
} from '../../src/utils/webSpeech.js'

afterEach(() => {
    delete window.SpeechRecognition
    delete window.webkitSpeechRecognition
})

describe('getSpeechRecognitionCtor', () => {
    it('returns null when the API is missing', () => {
        expect(getSpeechRecognitionCtor()).toBeNull()
    })

    it('prefers unprefixed SpeechRecognition', () => {
        const unprefixed = function () {}
        const prefixed = function () {}
        window.SpeechRecognition = unprefixed
        window.webkitSpeechRecognition = prefixed
        expect(getSpeechRecognitionCtor()).toBe(unprefixed)
    })

    it('falls back to webkit prefix', () => {
        const prefixed = function () {}
        window.webkitSpeechRecognition = prefixed
        expect(getSpeechRecognitionCtor()).toBe(prefixed)
    })
})

describe('mapToBcp47', () => {
    it('maps short codes to full BCP-47 tags', () => {
        expect(mapToBcp47('de')).toBe('de-DE')
        expect(mapToBcp47('en')).toBe('en-US')
    })

    it('passes through tags that already contain a region', () => {
        expect(mapToBcp47('pt-BR')).toBe('pt-BR')
        expect(mapToBcp47('pt_BR')).toBe('pt-BR') // as in Talk
    })

    it('defaults unknown codes to en-US', () => {
        expect(mapToBcp47('xx')).toBe('en-US')
        expect(mapToBcp47('')).toBe('en-US')
    })
})

describe('checkWebSpeechAvailability', () => {
    it('returns unavailable when the API is missing', async () => {
        expect(await checkWebSpeechAvailability('de-DE')).toBe('unavailable')
    })

    it('returns unavailable when available() is missing (old API surface)', async () => {
        window.SpeechRecognition = function () {}
        expect(await checkWebSpeechAvailability('de-DE')).toBe('unavailable')
    })

    it('passes langs and processLocally to available()', async () => {
        const available = vi.fn().mockResolvedValue('downloadable')
        window.SpeechRecognition = function () {}
        window.SpeechRecognition.available = available
        expect(await checkWebSpeechAvailability('de-DE')).toBe('downloadable')
        expect(available).toHaveBeenCalledWith({ langs: ['de-DE'], processLocally: true })
    })

    it('returns unavailable when available() throws', async () => {
        window.SpeechRecognition = function () {}
        window.SpeechRecognition.available = vi.fn().mockRejectedValue(new Error('boom'))
        expect(await checkWebSpeechAvailability('de-DE')).toBe('unavailable')
    })
})

describe('installWebSpeechLanguage', () => {
    it('returns false when install() is missing', async () => {
        expect(await installWebSpeechLanguage('de-DE')).toBe(false)
    })

    it('calls install() with processLocally', async () => {
        const install = vi.fn().mockResolvedValue(true)
        window.SpeechRecognition = function () {}
        window.SpeechRecognition.install = install
        expect(await installWebSpeechLanguage('de-DE')).toBe(true)
        expect(install).toHaveBeenCalledWith({ langs: ['de-DE'], processLocally: true })
    })

    it('tells a no from an error: without a fresh click Firefox asks nobody', async () => {
        window.SpeechRecognition = function () {}
        window.SpeechRecognition.install = async () => false
        expect(await installWebSpeechLanguage('de-DE')).toBe(false)
        window.SpeechRecognition.install = async () => { throw new DOMException('install() requires transient user activation', 'NotAllowedError') }
        expect(await installWebSpeechLanguage('de-DE')).toBeNull()
        window.SpeechRecognition.install = () => { throw new Error('at once') }
        expect(await installWebSpeechLanguage('de-DE')).toBeNull()
    })

    it('does not wait forever', async () => {
        vi.useFakeTimers()
        window.SpeechRecognition = function () {}
        window.SpeechRecognition.install = () => new Promise(() => {})
        const installed = installWebSpeechLanguage('de-DE')
        await vi.advanceTimersByTimeAsync(46_000)
        vi.useRealTimers()
        expect(await installed).toBe(false)
    })
})
