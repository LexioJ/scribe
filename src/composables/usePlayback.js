import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import { warn } from '../utils/logger.js'
import { isAnyRecording, onRecording } from '../utils/quiet.js'
import { fetchHead, lacksIndex, readAll, withIndex } from '../utils/webmIndex.js'

/** Text that was recognized live begins when the first words arrive, so the sound begins a little before */
export const LEAD_S = 1
/** After a stop it goes on a little earlier: whoever has written something meanwhile has lost the beginning of the sentence */
export const EARLIER_S = 2
export const BACK_S = 5
/** At the end, "Play" begins anew */
const NEAR_END_S = .3

/**
 * The sound of the open transcript. There is one for the whole page. Nothing plays by itself, and nothing is loaded before
 * somebody presses "Play".
 *
 * @param {ReturnType<import('./useTranscriptFiles.js').useTranscriptFiles>} files
 */
export function usePlayback(files) {
    /** See findSounds(). Several for a dictation that went on. */
    const sounds = shallowRef([])
    /** There is certainly none, see lookForSounds() */
    const hasNone = ref(false)
    const index = ref(0)
    /** The place that is shown. While the second before a chosen section plays, it is the beginning of that section. */
    const position = ref(0)
    /** The beginning of the section somebody has gone to, until they go elsewhere or back before it */
    const begin = ref(null)
    /** null until the file is loaded */
    const seconds = ref(null)
    const isPlaying = ref(false)
    const isLoading = ref(false)
    const rate = ref(1)
    /** Only one passage: { id, from, to }. It ends there by itself. */
    const part = shallowRef(null)
    /** Why it does not play: 'recording' | 'gone' | 'unplayable' */
    const problem = ref(null)
    /** How much of a recording from before Scribe 1.5 is loaded while somebody waits for it, from 0 to 1. null: nobody does. */
    const loaded = ref(0)
    const waitsForAll = ref(false)
    /** Somebody has played or chosen something, so there is a present place */
    const isUsed = ref(false)

    let audio = null
    let opened = null // { fileId }, another one for every transcript
    let source = null // { fileId, path, address, isCopy } of what is loaded, and as long as it is no copy, isRaw: see lacksPlaces()
    let loading = null // { fileId, path, abort, work }: a file that is on its way. It is loaded once, however often somebody presses.
    let heard = 0 // where the sound really is, or will begin
    let ahead = null // the beginning of the chosen section, until the sound has got there
    function setPlace(place, shown = place) {
        heard = place
        ahead = shown > place ? shown : null
        show(shown)
    }
    function show(place) {
        if (place < begin.value - .05) begin.value = null
        position.value = place
    }
    /** The sound has gone on. Further away than that second the browser could not get to the place. */
    function follow(place) {
        if (ahead !== null && (place >= ahead || place < ahead - LEAD_S - NEAR_END_S)) ahead = null
        heard = place
        show(ahead ?? place)
    }
    let wishes = 0 // whoever has pressed something else meanwhile does not want the old one any more
    let hasLookedAgain = false
    let endTimer = null
    let chosen = null // the place somebody has gone to, until it plays

    async function open(fileId) {
        close()
        const own = opened = { fileId }
        try {
            const { sounds: found, hasNone: isCertain } = await files.lookForSounds({ fileId })
            if (own === opened) hasNone.value = isCertain && !sounds.value.length
            // refresh() may have been faster, and its answer is the newer one
            if (own === opened && !sounds.value.length) sounds.value = found
        } catch (err) {
            // Without it there is no player, and everything else works
            warn('Could not look for the sound of a transcript', err)
        }
    }

    function close() {
        opened = null
        halt()
        endLoading()
        unload()
        sounds.value = []
        hasNone.value = false
        index.value = 0
        setPlace(0)
        seconds.value = problem.value = null
        isUsed.value = hasLookedAgain = false
        chosen = begin.value = null
        goesOn = null
    }
    /** Somebody has stopped it at this place, and chosen no other one since */
    let isStopped = false
    function halt() {
        isStopped = false
        wishes++
        clearTimeout(endTimer)
        part.value = null
        isPlaying.value = isLoading.value = waitsForAll.value = false
        audio?.pause()
    }
    function endLoading() {
        loading?.abort.abort()
        loading = null
    }
    function unload() {
        if (source?.isCopy) URL.revokeObjectURL(source.address)
        source = null
        if (!audio?.hasAttribute('src')) return
        audio.removeAttribute('src')
        audio.load()
    }

    let goesOn = null // { part } while the file gets another name
    /** Its name can only be changed while nobody reads it. refresh() goes on. */
    function letGo(fileId) {
        const isRead = source ? !source.isCopy && source.fileId === fileId : loading?.fileId === fileId
        if (!isRead) return
        if (isPlaying.value || isLoading.value) goesOn = { part: part.value }
        halt()
        endLoading()
        unload()
        isLoading.value = goesOn !== null
    }
    files.beforeSoundMoves?.(letGo)

    /** With a new title the file has another name. The place stays, and it plays on. */
    async function refresh() {
        const own = opened
        if (!own) return
        const { fileId } = sounds.value[index.value] ?? {}
        const found = await files.lookForSounds({ fileId: own.fileId }).then(answer => answer.sounds, () => null)
        if (own !== opened) return
        if (found?.length) hasNone.value = false
        const wait = goesOn
        goesOn = null
        if (found) sounds.value = found
        // Unless somebody has stopped it meanwhile
        if (wait && isLoading.value) {
            part.value = wait.part
            return play()
        }
        if (!found) return
        const now = found.findIndex(sound => sound.fileId === fileId)
        if (now < 0) {
            halt()
            endLoading()
            unload()
            index.value = 0
            setPlace(0)
            return
        }
        index.value = now
        if (!source || source.isCopy || source.path === found[now].path) return
        const isGoingOn = isPlaying.value
        const wanted = part.value
        halt()
        unload()
        part.value = wanted
        if (isGoingOn) await play()
    }

    function make() {
        const element = new Audio()
        element.preload = 'metadata'
        element.addEventListener('timeupdate', onTime)
        element.addEventListener('play', () => { isPlaying.value = true })
        element.addEventListener('pause', () => { isPlaying.value = false })
        element.addEventListener('ended', onEnded)
        element.addEventListener('durationchange', readLength)
        element.addEventListener('error', onError)
        return element
    }

    /** Firefox makes up a length for recordings from before Scribe 1.5, for example 97 seconds for an hour */
    function readLength() {
        const isKnown = (source?.isCopy || source?.hasPlaces) && Number.isFinite(audio.duration) && audio.duration > 0
        seconds.value = isKnown ? audio.duration : null
    }

    /** @returns {Promise<boolean>} a recording from before Scribe 1.5: the browser can only play it from its beginning */
    const lacksPlaces = async (address) => lacksIndex(await fetchHead(address))

    /** @returns {Promise<Blob>} the whole sound with an index. The file of the user stays as it is. */
    function load({ fileId, path }) {
        if (loading?.fileId === fileId && loading.path === path) return loading.work
        endLoading()
        const abort = new AbortController()
        const own = loading = { fileId, path, abort, work: null }
        loaded.value = 0
        own.work = (async () => {
            const response = await fetch(files.url(path), { signal: abort.signal })
            if (!response.ok) throw Object.assign(new Error(`${response.status}`), { status: response.status })
            return withIndex(await readAll(response, (share) => { if (loading === own) loaded.value = share }))
        })()
        // The next press tries it again
        own.work.catch(() => { if (loading === own) loading = null })
        return own.work
    }

    /** @returns {Promise<void>} the browser knows it well enough to play */
    async function setSource(next, isWanted) {
        unload()
        audio ??= make()
        source = next
        const isReady = new Promise((resolve, reject) => {
            audio.addEventListener('loadedmetadata', resolve, { once: true })
            audio.addEventListener('error', () => reject(new Error('It cannot be played')), { once: true })
        })
        audio.src = source.address
        // Also if somebody has chosen something else by then
        await isReady.catch((err) => { if (isWanted()) throw err })
    }

    /**
     * Load what belongs to the present sound, if it is not there yet: at once from its address, of which the browser only
     * reads what it needs. A recording from before Scribe 1.5 is loaded beside it, for the first jump.
     */
    async function prepare(isWanted) {
        const sound = sounds.value[index.value]
        const { fileId, path } = sound
        const isSame = () => source?.fileId === fileId && source.path === path
        if (!isSame()) {
            const address = files.url(path)
            const isRaw = lacksPlaces(address)
            const ready = setSource({ fileId, path, address, isCopy: false, isRaw }, isWanted)
            // Nobody waits for these two here
            isRaw.then((is) => {
                if (!isSame() || source.isCopy) return
                source.hasPlaces = !is
                readLength()
                if (is) load(sound).catch(() => {})
            }, () => {})
            await ready
        }
        if (!isWanted() || source.isCopy || isAt(heard)) return
        if (!await source.isRaw || !isWanted()) return
        audio.pause()
        waitsForAll.value = true
        const blob = await load(sound)
        if (!isWanted()) return
        loading = null
        await setSource({ fileId, path, address: URL.createObjectURL(blob), isCopy: true }, isWanted)
        if (isWanted()) waitsForAll.value = false
    }
    const isAt = (place) => Math.abs(audio.currentTime - place) <= .05

    async function play() {
        if (!sounds.value.length) return
        isStopped = false
        const wish = ++wishes
        const isWanted = () => wish === wishes
        problem.value = null
        isUsed.value = isLoading.value = true
        try {
            if (await isAnyRecording()) {
                if (isWanted()) problem.value = 'recording'
                return
            }
            if (!isWanted()) return
            if (seconds.value !== null && !part.value && heard > seconds.value - NEAR_END_S) setPlace(0)
            await prepare(isWanted)
            if (!isWanted()) return
            if (!isAt(heard)) audio.currentTime = heard
            audio.playbackRate = rate.value
            await audio.play()
            chosen = null
            hasLookedAgain = false
        } catch (err) {
            if (isWanted()) await recover(err)
        } finally {
            if (isWanted()) isLoading.value = waitsForAll.value = false
        }
    }

    /** Somebody may have moved the file, or given it another name in Files */
    async function recover(err) {
        warn('The sound does not play', err)
        const before = sounds.value[index.value]
        const [wanted, own] = [part.value, opened]
        halt()
        unload()
        if (!hasLookedAgain) {
            hasLookedAgain = true
            await refresh()
            if (own !== opened) return
            const now = sounds.value[index.value]
            if (now?.fileId === before.fileId && now.path !== before.path) {
                part.value = wanted
                return play()
            }
        }
        const isThere = sounds.value.some(({ fileId }) => fileId === before.fileId)
        problem.value = !isThere || err.status === 404 ? 'gone' : 'unplayable'
    }
    function onError() {
        // While it is being loaded, play() finds out itself
        if (source && isPlaying.value && !isLoading.value) recover(new Error(`Fault ${audio.error?.code}`))
    }

    function onTime() {
        if (!source || isLoading.value || audio.seeking) return
        // Nothing plays, and the browser could not get to the place somebody has chosen: that one counts, and "Play" tries it again
        if (audio.paused && chosen !== null && !isAt(chosen)) return
        follow(audio.currentTime)
        clearTimeout(endTimer)
        if (!part.value || !isPlaying.value) return
        // It is told four times a second, and somebody else may begin to speak right behind it
        const rest = (part.value.to - audio.currentTime) / audio.playbackRate
        if (rest <= .02) halt()
        else if (rest < .4) endTimer = setTimeout(halt, rest * 1000)
    }
    function onEnded() {
        halt()
        if (index.value + 1 >= sounds.value.length) return
        chooseSound(index.value + 1)
        play()
    }

    function toggle() {
        return isPlaying.value || isLoading.value ? stop() : resume()
    }
    function stop() {
        if (!isPlaying.value && !isLoading.value) return
        halt()
        isStopped = true
    }
    function resume() {
        // Not while a recording from before Scribe 1.5 is still being loaded: it cannot go back yet, and would have to wait for that
        if (isStopped && (source?.isCopy || source?.hasPlaces)) {
            // Within the second before a section, all of it once more: the place shown stays
            if (ahead !== null) setPlace(Math.max(0, ahead - LEAD_S), ahead)
            else setPlace(Math.max(0, heard - EARLIER_S))
        }
        return play()
    }
    /** From what is heard, or from what is shown as long as nobody has heard anything of it. @param {number} by seconds, negative: back */
    const skip = (by) => seek((isPlaying.value || chosen === null ? heard : position.value) + by)

    /**
     * It plays on from there if it was playing, otherwise it waits for "Play".
     *
     * @param {number} to
     * @param {number} shown if the sound shall begin a little earlier
     */
    function seek(to, shown = to) {
        isStopped = false
        clearTimeout(endTimer)
        part.value = begin.value = null
        isUsed.value = true
        const within = place => Math.max(0, Math.min(place, seconds.value ?? Infinity))
        setPlace(chosen = within(to), within(shown))
        if (!source) return
        if (source.isCopy) {
            if (audio.readyState > 0) audio.currentTime = heard
            return
        }
        // Only where the browser can jump. Until that is known, or if it cannot, play() finds the way.
        if (source.hasPlaces && audio.readyState > 0) audio.currentTime = heard
        else if (isPlaying.value) play()
    }
    /** To the beginning of what somebody has said */
    function seekSection(start) {
        seek(start - LEAD_S, start)
        begin.value = position.value
    }

    /** @param {string} id whose button it is */
    function playPart({ id, from, to }) {
        seekSection(from)
        part.value = { id, from, to: Math.max(to, from + 1) }
        return play()
    }
    const isPart = (id) => part.value?.id === id && (isPlaying.value || isLoading.value)
    /** Only if it is still this one */
    const stopPart = (id) => { if (part.value?.id === id) halt() }

    function setRate(value) {
        rate.value = value
        if (audio) audio.playbackRate = value
    }
    function chooseSound(next) {
        halt()
        endLoading()
        unload()
        index.value = next
        setPlace(0)
        seconds.value = problem.value = begin.value = null
    }

    const stopListening = onRecording(halt)
    onScopeDispose(() => {
        stopListening()
        close()
    })

    return {
        sounds, hasNone, index, position, begin, seconds, isPlaying, isLoading, rate, part, problem, isUsed,
        /** From 0 to 1, null if nobody waits for a whole recording */
        loadedShare: computed(() => waitsForAll.value ? loaded.value : null),
        /** Times in the text are those of the sound. With several of them nobody knows which one. */
        hasTimes: computed(() => sounds.value.length === 1),
        /** Where the sound is right now: the browser tells it only four times a second */
        look: () => { if (isPlaying.value) onTime() },
        open, close, refresh, play, toggle, stop, resume, skip, pause: halt, seek, seekSection, playPart, isPart, stopPart, setRate, chooseSound,
    }
}
