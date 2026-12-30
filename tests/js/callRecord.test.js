import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { findRecord, forgetRecord, saveRecord } from '../../src/talk/callRecord.js'

const room = { token: 'abc', callStartTime: 1798193300 }
const file = { fileId: 7, path: 'Scribe/Budget.md', title: 'Budget' }

beforeEach(() => {
    const stored = new Map()
    vi.stubGlobal('localStorage', {
        getItem: key => stored.get(key) ?? null,
        setItem: (key, value) => stored.set(key, value),
        removeItem: key => stored.delete(key),
    })
})
afterEach(() => vi.unstubAllGlobals())

describe('a transcript interrupted by reloading the page', () => {
    it('is found again in the same call', () => {
        saveRecord({ userId: 'anna', room, file, startedAt: 5000, language: 'en' })
        expect(findRecord('anna', room)).toEqual({ file, startedAt: 5000, language: 'en' })
    })

    it('does not belong to the next call, another conversation or another account', () => {
        saveRecord({ userId: 'anna', room, file, startedAt: 5000 })
        expect(findRecord('anna', { ...room, callStartTime: 1798199999 })).toBeNull()
        expect(findRecord('anna', { ...room, token: 'xyz' })).toBeNull()
        expect(findRecord('ben', room)).toBeNull()
    })

    it('can be forgotten, and broken data does no harm', () => {
        saveRecord({ userId: 'anna', room, file, startedAt: 5000 })
        forgetRecord()
        expect(findRecord('anna', room)).toBeNull()
        localStorage.setItem('scribe-call', '{broken')
        expect(findRecord('anna', room)).toBeNull()
    })

    it('is no reason to fail when the browser stores nothing', () => {
        vi.stubGlobal('localStorage', undefined)
        saveRecord({ userId: 'anna', room, file, startedAt: 5000 })
        forgetRecord()
        expect(findRecord('anna', room)).toBeNull()
    })
})
