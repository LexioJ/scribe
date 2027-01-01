/**
 * What the browser records has neither its length nor a list of places in it. Without them Chrome takes seconds to jump, and
 * Firefox cannot do it at all. This writes a new beginning with both. The sound itself stays byte for byte.
 */
const EBML = 0x1a45dfa3, SEGMENT = 0x18538067, INFO = 0x1549a966, TRACKS = 0x1654ae6b, CLUSTER = 0x1f43b675, CUES = 0x1c53bb6b
const TIME = 0xe7, SIMPLE = 0xa3, GROUP = 0xa0, SCALE = 0x2ad7b1, DURATION = 0x4489
const LEVEL_1 = [INFO, TRACKS, CLUSTER, CUES, 0x114d9b74, 0x1254c367, 0x1043a770, 0x1941a469]
/** One place for so many seconds is enough. Chrome begins a new cluster every 120 ms. */
const EVERY_S = 5
/** The last block lasts so long */
const BLOCK_NS = 20e6
/** Behind the beginning of a file, everything that tells its length has come */
const HEAD_BYTES = 65_536

/** @returns {{id: number, at: number, body: number, end: number|null}} end: null if its size is not known */
function element(bytes, at) {
    const idLength = Math.clz32(bytes[at]) - 23
    let id = 0
    for (let i = 0; i < idLength; i++) id = id * 256 + bytes[at + i]
    const sizeAt = at + idLength
    const sizeLength = Math.clz32(bytes[sizeAt]) - 23
    if (!(idLength < 5 && sizeLength < 9)) throw new Error('No WebM')
    let size = bytes[sizeAt] & (0xff >> sizeLength)
    let isOpen = size === (0xff >> sizeLength)
    for (let i = 1; i < sizeLength; i++) {
        size = size * 256 + bytes[sizeAt + i]
        isOpen &&= bytes[sizeAt + i] === 0xff
    }
    const body = sizeAt + sizeLength
    return { id, at, body, end: isOpen ? null : body + size }
}
/** The file ends before the name and the size of this element are complete: the last piece of every recording of Scribe does */
function isCutAt(bytes, at) {
    const sizeAt = at + Math.clz32(bytes[at]) - 23
    return sizeAt >= bytes.length || sizeAt + Math.clz32(bytes[sizeAt]) - 23 > bytes.length
}
function number(bytes, { body, end }) {
    let value = 0
    for (let i = body; i < end; i++) value = value * 256 + bytes[i]
    return value
}

const bytesOf = (value, length) => Array.from({ length }, (_, i) => Math.floor(value / 256 ** (length - 1 - i)) % 256)
const idBytes = (id) => bytesOf(id, id > 0xffffff ? 4 : id > 0xffff ? 3 : id > 0xff ? 2 : 1)
/** Always with a size of 8 bytes, so that nothing depends on how large a number is */
function make(id, ...bodies) {
    const body = bodies.flatMap(part => [...part])
    return [...idBytes(id), 0x01, ...bytesOf(body.length, 7), ...body]
}
const float = (value) => [...new Uint8Array(new Float64Array([value]).buffer)].reverse()
const cue = (time, place, track) => make(0xbb, make(0xb3, bytesOf(time, 6)), make(0xb7, make(0xf7, [track]), make(0xf1, bytesOf(place, 6))))

/** Everything in it: where the pieces of sound lie, and when each of them begins */
function read(bytes) {
    const head = element(bytes, 0)
    if (head.id !== EBML) throw new Error('No WebM')
    const segment = element(bytes, head.end)
    if (segment.id !== SEGMENT) throw new Error('No WebM')
    const found = { head, info: null, tracks: null, track: 1, last: 0, clusters: [] }
    for (let at = segment.body; at < bytes.length && !(found.clusters.length && isCutAt(bytes, at));) {
        const part = element(bytes, at)
        if (part.id === INFO) found.info = part
        else if (part.id === TRACKS) found.tracks = part
        if (part.id !== CLUSTER) {
            if (part.end === null) throw new Error('No WebM')
            at = part.end
            continue
        }
        const cluster = { from: at, time: 0, to: null }
        at = part.body
        let isCut = false
        let hasSound = false
        while (at < bytes.length && (part.end === null || at < part.end)) {
            if (isCutAt(bytes, at)) {
                isCut = true
                break
            }
            const inner = element(bytes, at)
            if (part.end === null && LEVEL_1.includes(inner.id)) break
            if (inner.end === null || inner.end > bytes.length) {
                isCut = true
                break
            }
            if (inner.id === TIME) cluster.time = number(bytes, inner)
            const block = inner.id === SIMPLE ? inner : inner.id === GROUP ? element(bytes, inner.body) : null
            if (block) {
                hasSound = true
                found.track = bytes[block.body] & 0x7f
                const offset = (bytes[block.body + 1] << 8 | bytes[block.body + 2]) << 16 >> 16
                found.last = Math.max(found.last, cluster.time + offset)
            }
            at = inner.end
        }
        cluster.to = at
        // The last one may be cut off before its first sound. The list must not lead there.
        if (hasSound) found.clusters.push(cluster)
        if (isCut) break
    }
    if (!found.info || !found.tracks || !found.clusters.length) throw new Error('No sound in it')
    return found
}

/** @returns {{header: Uint8Array, from: number, clusters: {from: number, to: number}[], seconds: number}} the new file is the header and the old pieces */
export function makeIndex(bytes) {
    const { head, info, tracks, track, last, clusters } = read(bytes)
    let scale = 1e6
    const kept = []
    for (let at = info.body; at < info.end;) {
        const part = element(bytes, at)
        // A damaged number would be read for ever
        if (part.end === null || part.end > info.end) throw new Error('No WebM')
        if (part.id === SCALE) scale = number(bytes, part)
        if (part.id !== DURATION) kept.push(...bytes.subarray(at, part.end))
        at = part.end
    }
    const length = last + BLOCK_NS / scale
    let marked = -Infinity
    const places = clusters.filter(({ time }) => {
        const seconds = time * scale / 1e9
        if (seconds - marked < EVERY_S) return false
        marked = seconds
        return true
    })
    const newInfo = make(INFO, kept, make(DURATION, float(length)))
    const oldTracks = bytes.subarray(tracks.at, tracks.end)
    // Its length does not depend on the numbers in it
    const cuesLength = make(CUES, ...places.map(() => cue(0, 0, track))).length
    const isMarked = new Set(places)
    let place = newInfo.length + oldTracks.length + cuesLength
    const cues = []
    for (const cluster of clusters) {
        if (isMarked.has(cluster)) cues.push(cue(cluster.time, place, track))
        place += cluster.to - cluster.from
    }
    const header = Uint8Array.from([...bytes.subarray(0, head.end), ...idBytes(SEGMENT), 0x01, ...Array(7).fill(0xff), ...newInfo, ...oldTracks, ...make(CUES, ...cues)])
    return { header, clusters, seconds: length * scale / 1e9 }
}

/** @returns {Promise<Blob>} the same sound with an index, or as it was: whatever goes wrong here, nobody loses a recording */
export async function withIndex(blob) {
    try {
        const bytes = new Uint8Array(await blob.arrayBuffer())
        const { header, clusters } = makeIndex(bytes)
        return new Blob([header, ...clusters.map(({ from, to }) => bytes.subarray(from, to))], { type: blob.type })
    } catch {
        return blob
    }
}

/** Whether it is a WebM without its length. Other kinds of files bring what a player needs. */
export function lacksIndex(bytes) {
    try {
        const head = element(bytes, 0)
        if (head.id !== EBML) return false
        const segment = element(bytes, head.end)
        for (let at = segment.body; at < bytes.length;) {
            const part = element(bytes, at)
            if (part.id === INFO) {
                for (let inside = part.body; inside < part.end;) {
                    const inner = element(bytes, inside)
                    if (inner.id === DURATION) return false
                    inside = inner.end
                }
                return true
            }
            if (part.id === CLUSTER || part.end === null) return true
            at = part.end
        }
        return false
    } catch {
        return false
    }
}

/** The beginning of a file on the server, without loading the rest of it */
export async function fetchHead(address) {
    const abort = new AbortController()
    const response = await fetch(address, { headers: { Range: `bytes=0-${HEAD_BYTES - 1}` }, signal: abort.signal })
    if (!response.ok) throw Object.assign(new Error(`${response.status}`), { status: response.status })
    const reader = response.body.getReader()
    const parts = []
    let length = 0
    while (length < HEAD_BYTES) {
        const { done, value } = await reader.read()
        if (done) break
        parts.push(value)
        length += value.length
    }
    abort.abort() // a server may send everything all the same
    const bytes = new Uint8Array(length)
    let at = 0
    for (const part of parts) {
        bytes.set(part, at)
        at += part.length
    }
    return bytes
}

/** @param {(share: number) => void} tell how much is there, from 0 to 1 @returns {Promise<Blob>} */
export async function readAll(response, tell) {
    const length = Number(response.headers?.get('content-length'))
    if (!length || !response.body?.getReader) return response.blob()
    const reader = response.body.getReader()
    const parts = []
    let size = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) return new Blob(parts, { type: response.headers.get('content-type') ?? '' })
        parts.push(value)
        size += value.length
        tell(Math.min(1, size / length))
    }
}
