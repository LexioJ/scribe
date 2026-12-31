import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const talk = vi.hoisted(() => ({ onChange: null, room: null, isActive: true, isSupported: true }))
vi.mock('../../src/talk/talkCall.js', () => ({
    watchTalk: (onChange) => { talk.onChange = onChange },
    openCall: token => talk.isSupported ? { token, getRoom: async () => talk.room, isActive: () => talk.isActive } : null,
}))

const http = vi.hoisted(() => ({ get: null }))
vi.mock('@nextcloud/axios', () => ({ default: http }))
vi.mock('@nextcloud/router', () => ({ generateFilePath: (app, type, file) => `/apps/${app}/${type}/${file}`, generateRemoteUrl: service => `${window.location.origin}/remote.php/${service}`, generateUrl: (path, params) => path.replace('{token}', params.token) }))

import { offerScribe } from '../../src/talk/offerScribe.js'

const ROOM = { participantType: 1, attributes: 0, objectType: '' }
const LIST = { transcripts: [{ id: 7 }], next: null }
let mount
let load
let steps
let stored // conversation → its transcripts
let transcript // of somebody else in the call
const settle = () => new Promise(resolve => setTimeout(resolve))
const visit = (token) => talk.onChange({ token, isInCall: false })
const join = (token) => talk.onChange({ token, isInCall: true })
const asked = (part) => http.get.mock.calls.map(([url]) => url).filter(url => part === 'list' ? url.endsWith('/transcripts') : !url.endsWith('/transcripts'))

beforeEach(() => {
    Object.assign(talk, { room: ROOM, isActive: true, isSupported: true })
    steps = []
    stored = {}
    transcript = null
    http.get = vi.fn(async url => ({ data: url.endsWith('/transcripts') ? stored[url.split('/').at(-2)] ?? { transcripts: [], next: null } : { transcript } }))
    mount = vi.fn(({ token }) => {
        steps.push(`open ${token}`)
        return {
            enterCall: vi.fn(async ({ call }) => { steps.push(`call ${call.token}`) }),
            close: async () => { await settle(); steps.push(`close ${token}`) },
        }
    })
    load = vi.fn(async () => mount)
    offerScribe(load)
})

describe('Scribe in a conversation', () => {
    it('shows its transcripts, also without a call', async () => {
        stored.abc = LIST
        await visit('abc')
        await settle()
        expect(http.get).toHaveBeenCalledWith('/apps/scribe/api/talk/abc/transcripts', { params: { offset: 0 }, timeout: 10000 })
        expect(mount).toHaveBeenCalledWith({ token: 'abc', first: LIST, onEmpty: expect.any(Function) })
    })

    it('loads nothing where there is nothing to show', async () => {
        await visit('abc')
        await settle()
        await visit(null)
        await settle()
        expect(asked('list')).toHaveLength(1)
        expect(load).not.toHaveBeenCalled()
    })

    it('does not get in the way if the server does not answer', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        http.get.mockRejectedValue(new Error('Network Error'))
        await visit('abc')
        await settle()
        expect(load).not.toHaveBeenCalled()
        expect(log).not.toHaveBeenCalled()
        log.mockRestore()
    })

    it('goes with the user to the next one', async () => {
        stored = { abc: LIST, xyz: LIST }
        await visit('abc')
        await settle()
        await visit('xyz')
        await settle()
        await visit(null)
        expect(steps).toEqual(['open abc', 'close abc', 'open xyz', 'close xyz'])
    })

    it('does not show what arrives too late', async () => {
        let answer
        http.get.mockImplementationOnce(() => new Promise(resolve => { answer = resolve }))
        await visit('abc')
        await visit('xyz')
        answer({ data: LIST })
        await settle()
        expect(mount).not.toHaveBeenCalled()
    })
})

describe('in a call', () => {
    it('offers a transcript to a moderator, without waiting for the list', async () => {
        http.get.mockImplementation(() => new Promise(() => {}))
        await join('abc')
        expect(mount).toHaveBeenCalledWith({ token: 'abc', first: null, onEmpty: expect.any(Function) })
        expect(mount.mock.results[0].value.enterCall).toHaveBeenCalledWith({ call: expect.objectContaining({ token: 'abc' }), room: ROOM, onGone: expect.any(Function) })
        expect(asked('invitation')).toEqual([])
    })

    it('uses the tab that is there already, and again for the next call', async () => {
        stored.abc = LIST
        await visit('abc')
        await settle()
        await join('abc')
        await visit('abc')
        await join('abc')
        expect(steps).toEqual(['open abc', 'call abc', 'call abc'])
    })

    it('opens a tab again after the last one had nothing left to show', async () => {
        await join('abc')
        mount.mock.calls[0][0].onEmpty()
        await visit('abc')
        await join('abc')
        expect(steps).toEqual(['open abc', 'call abc', 'open abc', 'call abc'])
    })

    it.each([
        ['for others', () => { talk.room = { ...ROOM, participantType: 3 } }],
        ['when Talk has changed inside', () => { talk.isSupported = false }],
        ['when the call is over already', () => { talk.isActive = false }],
    ])('does not appear %s', async (name, arrange) => {
        arrange()
        await join('abc')
        await settle()
        expect(mount).not.toHaveBeenCalled()
    })

    it('finishes the old transcript before it offers a new one', async () => {
        await join('abc')
        await visit('abc')
        expect(steps).toEqual(['open abc', 'call abc'])
        await join('xyz')
        expect(steps).toEqual(['open abc', 'call abc', 'close abc', 'open xyz', 'call xyz'])
    })

    it('never appears twice when somebody comes and goes quickly', async () => {
        await join('abc')
        await Promise.all([join('xyz'), visit('xyz'), join('abc'), join('xyz')])
        expect(steps).toEqual(['open abc', 'call abc', 'close abc', 'open xyz', 'call xyz'])
    })

    it('never fails in the face of Talk', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        mount.mockImplementation(() => { throw new Error('broken') })
        await expect(join('abc')).resolves.toBeUndefined()
        stored.xyz = LIST
        await visit('xyz')
        await settle()
        expect(log).toHaveBeenCalledTimes(2)
        log.mockRestore()
    })
})

describe('for somebody who cannot start a transcript', () => {
    const invite = (canJoin = true) => { transcript = canJoin && { id: 1, by: 'Anna', canJoin } }
    const pass = (seconds) => vi.advanceTimersByTimeAsync(seconds * 1000)
    const calls = () => steps.filter(step => step.startsWith('call'))
    beforeEach(() => {
        vi.useFakeTimers()
        talk.room = { ...ROOM, participantType: 3 }
    })
    afterEach(async () => {
        talk.isActive = false
        await pass(60)
        vi.useRealTimers()
    })

    it('appears when somebody wants help with the notes', async () => {
        join('abc')
        await pass(29)
        expect(asked('invitation')).toEqual(['/apps/scribe/api/talk/abc'])
        expect(mount).not.toHaveBeenCalled()
        invite()
        await pass(2)
        expect(calls()).toEqual(['call abc'])
        await pass(60)
        expect(calls()).toHaveLength(1)
    })

    it('comes back if they want help again', async () => {
        invite()
        join('abc')
        await pass(1)
        const { onGone } = mount.mock.results[0].value.enterCall.mock.calls[0][0]
        invite(false)
        onGone()
        await pass(60)
        expect(calls()).toHaveLength(1)
        invite()
        await pass(30)
        expect(calls()).toHaveLength(2)
        expect(mount).toHaveBeenCalledOnce()
    })

    it('appears once, however slow the server is', async () => {
        http.get.mockImplementation(() => new Promise(resolve => setTimeout(() => resolve({ data: { transcripts: [], transcript: { id: 1, by: 'Anna', canJoin: true } } }), 31_000)))
        join('abc')
        await pass(120)
        expect(calls()).toHaveLength(1)
    })

    it('tries again if it could not be loaded', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        invite()
        mount.mockImplementationOnce(() => { throw new Error('broken') })
        join('abc')
        await pass(1)
        expect(log).toHaveBeenCalled()
        await pass(30)
        expect(mount).toHaveBeenCalledTimes(2)
        log.mockRestore()
    })

    it('asks once, also after hanging up and joining again at once', async () => {
        join('abc')
        await pass(1)
        talk.isActive = false
        visit('abc')
        await pass(3)
        talk.isActive = true
        join('abc')
        await pass(3)
        invite()
        await pass(60)
        expect(calls()).toHaveLength(1)
    })

    it('stops asking after the call, and in the next one', async () => {
        join('abc')
        await pass(1)
        join('xyz')
        await pass(31)
        expect(asked('invitation').map(url => url.slice(-3))).toEqual(['abc', 'xyz', 'xyz'])
        talk.isActive = false
        await pass(60)
        expect(asked('invitation')).toHaveLength(3)
    })

    it('goes on asking if the server does not answer, without filling the log', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        const answer = http.get.getMockImplementation()
        http.get.mockRejectedValue(new Error('Network Error'))
        join('abc')
        await pass(61)
        expect(log).not.toHaveBeenCalled()
        http.get.mockImplementation(answer)
        invite()
        await pass(30)
        expect(calls()).toHaveLength(1)
        log.mockRestore()
    })

    it('does not ask about conversations of another server', async () => {
        talk.room.remoteServer = 'https://other.example.org'
        join('abc')
        await pass(60)
        expect(asked('invitation')).toEqual([])
    })
})
