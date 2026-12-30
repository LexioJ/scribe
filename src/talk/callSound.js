import { keepRunning } from '../utils/keepRunning.js'

/**
 * Everybody in the call as one sound. People come and go, so look again every
 * second.
 *
 * @param {() => MediaStreamTrack[]} getTracks
 * @returns {{stream: MediaStream, stop: () => void}}
 */
export function mixSound(getTracks) {
    const context = new AudioContext()
    const mix = context.createMediaStreamDestination()
    const sources = new Map() // track → its node

    function update(tracks) {
        for (const [track, source] of sources) {
            if (tracks.includes(track)) continue
            source.disconnect()
            sources.delete(track)
        }
        for (const track of tracks) {
            if (sources.has(track)) continue
            const source = context.createMediaStreamSource(new MediaStream([track]))
            source.connect(mix)
            sources.set(track, source)
        }
    }

    const stopKeeping = keepRunning(context)
    context.resume()
    update(getTracks())
    const timer = setInterval(() => update(getTracks()), 1000)

    return {
        stream: mix.stream,
        stop() {
            clearInterval(timer)
            stopKeeping()
            update([])
            context.close()
        },
    }
}
