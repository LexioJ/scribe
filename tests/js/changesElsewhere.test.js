import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const user = vi.hoisted(() => ({ uid: 'anna' }))
vi.mock('@nextcloud/auth', () => ({ getCurrentUser: () => user }))

import { askForChanges, offerChanges } from '../../src/utils/changesElsewhere.js'
import { saveNotes } from '../../src/utils/keptNotes.js'

const CHANGE = { note: { kind: 'decision', text: 'Start im März', person: '', at: 5 }, now: 'Start im April', at: 90, quote: { name: 'Paul', at: 90, text: 'Dann doch im April.' } }
/** All tabs of a browser */
class Channel {
    static all = new Set()
    constructor() { Channel.all.add(this) }
    postMessage(data) { for (const other of Channel.all) if (other !== this) queueMicrotask(() => other.onmessage?.({ data: structuredClone(data) })) }
    close() { Channel.all.delete(this) }
}
let stop
beforeEach(() => {
    vi.useFakeTimers()
    const values = new Map()
    vi.stubGlobal('sessionStorage', { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) })
    vi.stubGlobal('BroadcastChannel', Channel)
    user.uid = 'anna'
    saveNotes(7, { notes: [], changed: [CHANGE] })
    stop = offerChanges()
})
afterEach(() => { stop(); vi.useRealTimers(); vi.unstubAllGlobals() })

it('the tab of the call tells what was settled later', async () => {
    expect(await askForChanges(7)).toEqual([CHANGE])
    expect(Channel.all.size).toBe(1)
})
it('nobody waits long if no tab knows it', async () => {
    const answer = askForChanges(8)
    await vi.advanceTimersByTimeAsync(1000)
    expect(await answer).toEqual([])
})
it('says nothing to somebody else who has signed in meanwhile', async () => {
    const asking = askForChanges(7)
    user.uid = 'ben'
    await vi.advanceTimersByTimeAsync(1000)
    expect(await asking).toEqual([])
})
it('works in a browser without such channels, only without an answer', async () => {
    vi.stubGlobal('BroadcastChannel', undefined)
    expect(await askForChanges(7)).toEqual([])
    offerChanges()()
})
