import { computed, onScopeDispose, ref } from 'vue'
import { beginJournal } from '../utils/journal.js'
import { warn } from '../utils/logger.js'
import { FOR_TEXT, FOR_USER } from '../utils/unsentSound.js'

/** The browser hands over the recording ten times a second. So much at most is lost in a crash. */
const PIECE_MS = 5000

/**
 * A copy of the running recording in this browser, until all of it is stored on the server, see journal.js.
 * It never disturbs the recording: whatever goes wrong here, everything else works as without it.
 *
 * @param {() => object} readState all that somebody needs to write the transcript later, see bringText(). It is asked once a second.
 * @param {() => Promise} [begin] for the tests
 */
export function useKeptRecording(readState, begin = beginJournal) {
    let journal = null
    let opening = null
    let kept = ''
    let round = 0
    const isActive = ref(false)
    const isSafe = ref(false)
    let timer = null
    let isOffline = false
    let leaving = null // the copy of a recording that is over is still being written
    let pieces = []
    let pieceCount = 0
    let piecesSince = 0

    function look() {
        if (!journal) return
        try {
            const state = readState()
            const text = JSON.stringify(state)
            if (state && (text !== kept || !journal.isSafe())) {
                kept = text
                journal.save(state)
            }
        } catch (err) {
            warn('Could not read the transcript for the copy in the browser', err)
            isSafe.value = false
            return
        }
        isSafe.value = journal.isSafe()
    }

    function addSound(part, number, sound) {
        if (journal) return void journal.addSound(part, number, sound)
        // The browser is still being asked for its files
        const own = round
        opening?.then(() => { if (own === round) journal?.addSound(part, number, sound) })
    }
    function addPiece(piece) {
        if (!isActive.value) return
        if (!pieces.length) piecesSince = Date.now()
        pieces.push(piece)
        if (Date.now() - piecesSince >= PIECE_MS) writePieces()
    }
    function writePieces() {
        if (pieces.length) addSound(FOR_USER, pieceCount++, new Blob(pieces, { type: pieces[0].type }))
        pieces = []
    }

    /** The recording runs, and everybody has agreed */
    function start() {
        leave()
        pieces = []
        pieceCount = 0
        const own = ++round
        isActive.value = true
        opening = begin().catch(() => null).then((fresh) => {
            // It was over before the browser had answered
            if (own !== round) return fresh?.forget()
            journal = fresh
            isActive.value = fresh !== null
            journal?.setOffline(isOffline)
            look()
        })
        timer = setInterval(look, 1000)
    }
    function end() {
        round++
        clearInterval(timer)
        const own = journal
        journal = null
        kept = ''
        isActive.value = isSafe.value = false
        return own
    }

    /** Everything is on the server */
    const forget = () => end()?.forget().catch(err => warn('Could not delete the copy of a recording', err))
    /** Not all of it is there, and nobody works on it any more: the next page that opens brings it, see useUnsent() */
    async function leave() {
        writePieces()
        look()
        const own = end()
        if (own) leaving = Promise.all([leaving, own.settle().then(own.close)])
        await leaving
    }
    onScopeDispose(leave)

    return {
        start, look, forget, leave,
        addPiece, writePieces,
        /** See Journal in journal.js */
        setOffline(is) {
            isOffline = is
            journal?.setOffline(is)
        },
        /** … and a piece of the sound for the more accurate text, as it is sent to the server */
        addSent: (number, sound) => addSound(FOR_TEXT, number, sound),
        /** Whatever was there until now is written, or could not be */
        settle: async () => { await opening; await Promise.all([journal?.settle(), leaving]) },
        isActive,
        /** Whether everything so far is on this device. The latest words need some milliseconds. */
        isKept: computed(() => isActive.value && isSafe.value),
    }
}
