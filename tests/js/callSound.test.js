import { it, expect, vi, beforeEach, afterEach } from 'vitest'
import { mixSound } from '../../src/talk/callSound.js'

let connected
let context
beforeEach(() => {
    vi.useFakeTimers()
    connected = new Set()
    vi.stubGlobal('MediaStream', class { constructor(tracks) { this.tracks = tracks } })
    vi.stubGlobal('AudioContext', class {
        constructor() { context = this }
        createMediaStreamDestination = () => ({ stream: 'everybody' })
        createMediaStreamSource = ({ tracks: [track] }) => ({
            connect: () => connected.add(track.id),
            disconnect: () => connected.delete(track.id),
        })
        resume = vi.fn()
        close = vi.fn()
    })
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})

it('mixes everybody and follows who comes and goes', () => {
    const [anna, ben, cem] = ['anna', 'ben', 'cem'].map(id => ({ id }))
    let tracks = [anna, ben]
    const sound = mixSound(() => tracks)
    expect(sound.stream).toBe('everybody')
    expect([...connected]).toEqual(['anna', 'ben'])
    tracks = [ben, cem]
    vi.advanceTimersByTime(1000)
    expect([...connected]).toEqual(['ben', 'cem'])
    sound.stop()
    expect(connected.size).toBe(0)
    expect(context.close).toHaveBeenCalled()
    tracks = [anna]
    vi.advanceTimersByTime(5000)
    expect(connected.size).toBe(0)
})

it('is started again if the browser stops it, but not after the end', () => {
    let changed
    const addEventListener = (name, look) => { changed = look }
    vi.stubGlobal('AudioContext', class extends AudioContext { addEventListener = addEventListener; removeEventListener = () => { changed = () => {} } })
    const sound = mixSound(() => [])
    context.resume.mockClear()
    context.state = 'suspended'
    changed()
    expect(context.resume).toHaveBeenCalledOnce()
    sound.stop()
    context.resume.mockClear()
    changed()
    vi.advanceTimersByTime(10_000)
    expect(context.resume).not.toHaveBeenCalled()
})
