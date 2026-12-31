import { ref, shallowRef, computed, watch, onScopeDispose } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { findObstacle } from '../utils/engineObstacle.js'
import { Cancelled, NoEngine, packText } from '../utils/engineProblem.js'
import { pack } from '../utils/languagePack.js'
import { findMicrophoneProblem } from '../utils/microphoneProblem.js'
import { canCacheModels, isModelCached } from '../utils/modelCache.js'
import { tellNews } from '../utils/tell.js'
import { useTranscriptionEngine, ConnectionState, Provider } from './useTranscriptionEngine.js'
import { useAudioCapture } from './useAudioCapture.js'
import { startAudioUpload } from './useAudioUpload.js'
import { useLiveNotes } from './useLiveNotes.js'
import { useLookThrough } from './useLookThrough.js'
import { useSpeakers } from './useSpeakers.js'
import { useTextEditor } from './useTextEditor.js'
import { useTranscriptBuffer } from './useTranscriptBuffer.js'
import { useHearing } from './useHearing.js'
import { useLookAgain } from './useLookAgain.js'
import { useLevelHint } from './useLevelHint.js'
import { useMicMeter } from './useMicMeter.js'
import { hasOverview, renamePerson, textForMinutes } from '../utils/notesDocument.js'
import { createPaper } from '../utils/notesOnPaper.js'
import { dropRepeatedStart } from '../utils/sections.js'
import { followWords } from '../utils/words.js'
import { Purpose, PURPOSES, defaultTitles } from '../utils/purposes.js'
import { createServerText } from '../utils/serverText.js'
import { soundToKeep } from '../utils/startChoice.js'
import { certainLanguage } from '../utils/textLanguage.js'
import { personKey } from '../utils/transcriptDocument.js'
import { validateSpeakerName } from '../utils/validation.js'
import { ANSWER_MS, limited } from '../utils/limited.js'
import { storeDocument } from '../utils/storeDocument.js'
import { createDivider } from '../utils/personAt.js'
import { spread } from '../utils/whisperWords.js'
import { debug, warn, error } from '../utils/logger.js'

// Continuous speech is written to the document in portions of this size, so
// the transcript keeps growing even if nobody pauses
const MAX_LIVE_CHARS = 300

// The server is often back before anybody could read a warning, and nothing is lost
const WARN_AFTER_MS = 3000

/** Whoever reads the warning about a busy computer needs some time for it, and it may go on */
const BUSY_MS = 60_000

/** A click that is replaced so quickly was the wrong key: nobody has said a sentence in that time */
const SLIP_S = 0.8

// People click a little after somebody has begun to speak
const REACTION_S = 0.7

/** Text appears about this long after the voice … */
const VOICE_AHEAD_S = 1.5
/** … and grows several times a second while somebody speaks */
const SILENCE_MS = 500
/** … but a server sends it in portions, and words in pieces */
const SERVER_SILENCE_MS = 2000
/** With the text so far behind, the last sentence has nothing to do with what people want to write down */
const LATE_S = 10
/** Of what is being said right now, so much tells whether it is still the same */
const BEGINNING = 12

/** A server that says so soon that there can be no file is told at once, if nobody has said anything yet. Later nothing may get lost. */
const AT_ONCE_MS = 5000

/** So often the page looks into the file while somebody goes on typing */
const MAX_LOOKS = 3
/** So long the document stays open at most until Text knows itself that everything is stored, see settle(). Mostly less than a second. */
const SETTLE_MS = 5000
/** … after a recording or a new entry nobody waits for it, but the page may be closed soon */
const SETTLE_LATER = { ms: 20_000, calmMs: 4000 }

const OBSTACLE_MS = 1500
const FREE_LOOK_MS = 200

const MIN_TELLING_WORDS = 4
const isTelling = (text) => text.split(/\s+/).length >= MIN_TELLING_WORDS
const ENOUGH_SENTENCES = 3

/**
 * One recording from click to finished transcript.
 *
 * idle → connecting → recording ⇄ paused → finishing → done
 * Anything that goes wrong before recording leads to 'failed' with a `problem`:
 * 'microphone' | 'share' | 'engine' | 'document'
 *
 * @param {object} options
 * @param {{uid: string, displayName: string}} options.user
 * @param {ReturnType<import('./useTranscriptFiles.js').useTranscriptFiles>} options.files
 * @param {boolean} options.improves Whether a service writes a more accurate text afterwards
 * @param {() => Array<{word: string, heard: string[]}>} options.getWords Right spellings
 * @param {boolean} options.hasAi Whether an AI can suggest what to write down
 * @param {(run: object) => void} options.onLooked The AI has looked through a transcript, or could not, see useLookThrough(). `count` is null if another one is open.
 * @param {(what: 'title'|'text') => boolean} options.isOccupied Whether something is open on the page that needs the document or its file,
 *   so that a new title or the more accurate text has to wait
 * @param {() => boolean} options.isNeeded Whether somebody is still typing something for this transcript, so that it has to stay
 */
export function useSession({ user, files, improves = false, getWords = () => [], hasAi = false, onLooked = () => {}, isNeeded = () => false, isOccupied = () => false }) {
    const state = ref('idle')
    const problem = ref(null)
    const purpose = ref(null)
    const title = ref('')
    const file = ref(null)
    const audioFile = ref(null)
    const audioFailed = ref(false)
    /** The server still gets a sound recording, maybe one of the transcript before */
    const soundsUnderWay = ref(0)
    const isTextIncomplete = ref(false)
    /** Speech recognition was gone before the first word, and the service does not have the sound: there will be no text */
    const hasLostText = ref(false)
    /** What was said stands only on this page: it could not be stored */
    const isTextUnsaved = ref(false)
    /** The Text app locks an open file. While it is renamed or replaced, the page has no text. */
    const isTextAway = ref(false)

    /** Text without names and times that this user may change, so that more can be dictated. null: not known yet */
    const isDictation = ref(null)

    /** The microphone went away during the recording: null | { isForbidden, hearsCall: there is still the sound of a tab } */
    const lostMicrophone = ref(null)
    const isDeaf = computed(() => lostMicrophone.value?.hearsCall === false)
    const isRecording = computed(() => state.value === 'recording' && !isDeaf.value)
    const meter = useMicMeter(isRecording)
    const capture = useAudioCapture({ onMicSound: meter.hear, onMicLost, onNoSound: () => {
        hasGap = true
        // A single microphone is recorded without the audio context
        if (settings.source === 'both') hasSoundGap = true
    } })
    const soundFormat = (provider) => provider === Provider.TRANSFORMERS ? 'transformers' : 'whisperlivekit'
    const engine = useTranscriptionEngine({ onProviderChange: takeOver, tellMore: tellAboutVoices })
    const people = useSpeakers()
    const editor = useTextEditor()
    const buffer = useTranscriptBuffer()
    /** The list may come only after the start, see loadOwnWords() */
    const correct = followWords(getWords)

    const isBusy = computed(() => ['connecting', 'recording', 'paused', 'finishing'].includes(state.value))
    const level = computed(() => Math.max(capture.micLevel.value, capture.screenLevel.value))
    const { isTooQuiet } = useLevelHint(level, isRecording)
    const serverLive = shallowRef({ speaker: null, text: '' })
    const usesServer = () => engine.activeProvider.value === Provider.WHISPERLIVEKIT
    const live = computed(() => usesServer() ? serverLive.value : buffer.liveCaptionBuffer.value)
    const liveText = computed(() => live.value.text)
    const liveSpeaker = computed(() => people.find(live.value.speaker) ?? null)
    const spokenSegments = buffer.finalizedSegments
    /**
     * What everybody has said first: whoever has to name a voice recognizes it by that. "Ja." helps nobody, so it goes on
     * until there is enough. Not the latest: then it would change while somebody is reading it.
     */
    const saidBy = computed(() => {
        const said = {}
        for (const { speaker, text } of spokenSegments.value) {
            const own = said[speaker] ??= []
            if (own.filter(isTelling).length < ENOUGH_SENTENCES) own.push(text)
        }
        return said
    })
    const detectsSpeakers = computed(() => engine.getProviderInfo().supportsDiarization)
    const isServerAway = ref(false)
    /** This computer was too slow for Whisper just now, so some seconds were left out */
    const isOverloaded = ref(false)
    let overloadTimer
    function onDropped() {
        hasGap = isOverloaded.value = true
        clearTimeout(overloadTimer)
        overloadTimer = setTimeout(() => { isOverloaded.value = false }, BUSY_MS)
    }
    onScopeDispose(() => clearTimeout(overloadTimer))
    /** Microphone and video call were wanted, but only the microphone can be recognized */
    const lacksCall = ref(false)
    /** What there will be if speech recognition stops in the middle: 'text' (a more accurate one), 'sound' or null */
    const goesOnWith = ref(null)
    watch(() => engine.connectionState.value === ConnectionState.RECONNECTING && state.value !== 'paused', (isAway, before, onCleanup) => {
        isServerAway.value = false
        const timer = isAway && setTimeout(() => { isServerAway.value = true }, WARN_AFTER_MS)
        onCleanup(() => clearTimeout(timer))
    })

    /** Decisions, tasks, open questions and notes: whether this transcript has a place for them, and whether they can be changed */
    const hasNotes = ref(false)
    /** … or will have one as soon as the document is there. Until then its place is kept free, otherwise everything beside it moves. */
    const expectsNotes = ref(false)
    const isReadonly = ref(false)
    /** … in place of a document that does not open. Afterwards everything stands in the file, and cannot be changed here. */
    const paper = createPaper({ listSections: editor.listCollected, isEditable: () => isBusy.value })
    const inDocument = (...work) => {
        if (!editor.isEditorReady.value) return undefined
        return editor.hasFailed.value ? paper.work(...work) : editor.inDocument(...work)
    }
    const notes = useLiveNotes({
        inDocument,
        listNames: () => listPeople().map(({ name }) => name),
        // Without voices told apart, and if nobody clicks along, everything stands below one name
        knowsSpeakers: passages => new Set(passages.map(({ name }) => name)).size > 1,
        listRunning,
        now: () => seconds(),
        delay: () => engine.transcriptionLag.value,
        ownName: user.displayName,
        aiKey: `scribe-notes-ai-app ${user.uid}`,
    })
    notes.hasAi.value = hasAi
    const look = useLookThrough({ onEnd: async (fileId) => {
        if (fileId === notesOf.value) await showFound()
        onLooked(look.find(fileId))
    } })
    /** Whose entries these are: the ID of their file, unless that comes later */
    const notesOf = ref(null)
    let seenText = null // the document as it was a second ago

    // The capture timer resets when capturing stops, but late results still
    // need the real time
    let began = new Date() // for the line below the title: a text that was read along gets its document later, maybe only at the end
    let stoppedAt = null
    const seconds = () => stoppedAt ?? capture.elapsedSeconds.value
    /** Up to here the server has listened: the text that arrives now was said then */
    const heardUntil = () => Math.max(0, seconds() - engine.transcriptionLag.value)

    let settings = null
    let writtenCount = 0
    let writing = null
    let lastHandled = null // The engines keep only their latest segments
    let engineBegan = 0 // Whisper in the browser counts from its first sound
    /** The server told them apart, and another engine has taken over */
    const hasLostVoices = ref(false)
    let voicesUntil = 0 // up to here the engine told who was speaking, afterwards the user
    let hasGap = false // nobody listened for a while
    let hasSoundGap = false // … and it is missing in the sound for the more accurate text as well
    let lastText = ''
    let selections = [] // [{ id, from, isClick, since }]: who was selected since when, whether somebody has clicked for that, and from when on they were really speaking
    let divide = createDivider()
    /** IDs of those who were chosen while nothing recognized speech: what they have said is only in the sound */
    const onlyInSound = new Set()
    watch([engine.hasStopped, people.selectedId], ([hasStopped, id]) => { if (hasStopped && id) onlyInSound.add(id) }, { flush: 'sync' })
    let container = null
    let upload = null // sound for the more accurate text
    let opening = null // the document, which may take a while
    /** What is shown right now. After every wait, look whether it is still the same: an answer that comes later belongs to something else. */
    let shown = {}
    onScopeDispose(() => { shown = {} })
    function showOther() {
        saving = null
        shown = {}
        return shown
    }
    let creating = null // its file: { answer, isTooLate }
    let saving = null
    let stored = null // { doc, text }: as it stands in the file for certain
    let isOwn = false // this user may change it

    const writesDocument = () => settings.keep !== 'audio' && (PURPOSES[settings.purpose].writesDocument || settings.keepCaptions)

    /**
     * @param {object} options
     * @param {string} options.purpose - One of Purpose
     * @param {'microphone'|'tab'|'both'} options.source
     * @param {'text'|'text-audio'|'audio'} options.keep
     * @param {string} options.language
     * @param {HTMLElement} options.container - Where the editor is mounted
     * @param {boolean} options.lacksCall - The sound of the video call was wanted as well
     * @param {boolean} options.goesOn - Write below the open dictation instead of beginning a new one
     */
    async function start(options) {
        if (isBusy.value) return
        if (options.goesOn) {
            await turns.catch(() => {}) // a new title, just entered
            if (isBusy.value) return
            // Never begin a new file instead
            if (!file.value || !editor.isEditorReady.value || editor.hasFailed.value) return
            buffer.clearAll()
            audioFile.value = null
        } else {
            if (!await close() || isBusy.value) return
        }
        showOther()
        settings = { keepCaptions: false, goesOn: false, ...options, keep: soundToKeep(options.purpose, options.keep) }
        purpose.value = settings.purpose
        lacksCall.value = settings.lacksCall === true
        if (!settings.goesOn) title.value = ''
        isDictation.value = settings.purpose === Purpose.DICTATION
        expectsNotes.value = settings.purpose === Purpose.MEETING && writesDocument()
        state.value = 'connecting'
        problem.value = null
        audioFailed.value = false
        isTextIncomplete.value = hasLostText.value = false
        // What was dictated before may still stand only on this page. close() has looked after everything else.
        if (!settings.goesOn) isTextUnsaved.value = false
        stoppedAt = null
        writtenCount = 0
        lastHandled = opening = creating = null
        engineBegan = 0
        voicesUntil = 0
        hasLostVoices.value = false
        hasGap = hasSoundGap = false
        isOverloaded.value = false
        lostMicrophone.value = null
        lastText = ''
        selections = []
        divide = createDivider()
        onlyInSound.clear()
        container = settings.container
        paper.begin()
        people.reset({ withUser: isUserFirst() })

        const transcribes = settings.keep !== 'audio'
        let stage = 'share'
        let sharesLater = false
        try {
            if (settings.source !== 'microphone') {
                // Nobody shares a tab for nothing. But the browser only asks shortly after a click, so a slow server has to be quicker.
                const obstacle = transcribes && await Promise.race([findObstacle(settings), new Promise(resolve => setTimeout(resolve, OBSTACLE_MS))])
                if (obstacle) {
                    stage = 'engine'
                    throw new NoEngine(obstacle)
                }
                // Whisper has to be fetched first, which takes a while. The browser leads whoever shares a tab there, and nobody
                // would see that a click is missing here. So the question comes before that.
                sharesLater = transcribes && canCacheModels() && !await isModelCached().catch(() => true)
                if (!sharesLater) await capture.prepareDisplay()
            }
            if (transcribes) {
                stage = 'engine'
                buffer.startNewSegment(0)
                await engine.connect({
                    language: settings.language,
                    source: settings.source,
                    needsClick: () => sharesLater && navigator.userActivation?.isActive === false,
                    onBuffer: handleInterim,
                    onSegments: handleSegments,
                    onDropped,
                    onConnectionLost: serverText.finish,
                    onReconnected: serverText.restart,
                })
            }
            if (sharesLater) {
                stage = 'share'
                await capture.prepareDisplay()
            }
            if (!detectsSpeakers.value) {
                setSelected(addFirst().id)
            }
            stage = 'microphone'
            await capture.startCapture(
                settings.source,
                transcribes ? engine.sendAudio : null,
                { text: 'transcribe', 'text-audio': 'both', audio: 'store-audio' }[settings.keep],
                soundFormat(engine.activeProvider.value),
            )
            began = new Date()
            // Not before: a language pack may have taken a while
            if (!settings.goesOn) title.value = defaultTitles(settings.purpose, began)[0]
            if (improves && writesDocument()) upload = startUpload()
            goesOnWith.value = upload ? 'text' : settings.keep === 'text' ? null : 'sound'
            state.value = 'recording'
            stage = 'document'
            if (writesDocument()) await (opening = openDocument())
        } catch (err) {
            if (err instanceof Cancelled) {
                release()
                // The start page says it itself
                if (settings.goesOn && pack.value?.isAwaited) tellNews(packText(pack.value.state))
                // Back to the dictation that should have gone on, or to the start
                state.value = settings.goesOn ? 'done' : 'idle'
                return giveUp()
            }
            error(`Could not start (${stage})`, err)
            const microphoneProblem = ['engine', 'microphone'].includes(stage) ? await findMicrophoneProblem(err) : null
            upload?.cancel()
            upload = null
            problem.value = { monitor: 'screen', window: 'window' }[err?.silentSurface] ?? (stage === 'share' && ['AbortError', 'NotReadableError'].includes(err?.name) ? 'share-failed' : null) ?? microphoneProblem ?? (stage === 'engine' ? err?.problem ?? stage : stage)
            release()
            state.value = 'failed'
        }
    }

    /** Without a microphone, everything comes from the others. Nobody knows yet who they are. */
    const hasMicrophone = () => settings.source !== 'tab'
    /** Whoever reads along listens to others, and nobody chooses there who is speaking */
    const isUserFirst = () => hasMicrophone() && settings.purpose !== Purpose.CAPTIONS
    const addFirst = () => people.add(isUserFirst() ? { user: { id: user.uid, displayName: user.displayName } } : {})

    /** Another engine goes on in the middle of a recording, e.g. because the server is gone */
    async function takeOver(from) {
        if (!capture.isRecording.value) return
        hasGap = true
        engineBegan = capture.exactSeconds()
        hasLostVoices.value ||= from === Provider.WHISPERLIVEKIT
        const nobody = from === Provider.WHISPERLIVEKIT ? endVoices() : null
        if (!detectsSpeakers.value && people.selectedId.value === null) {
            const latest = people.find(buffer.finalizedSegments.value.at(-1)?.speaker)
            setSelected((nobody ?? latest ?? addFirst()).id)
        }
        await capture.changeFormat(soundFormat(engine.activeProvider.value))
    }

    /** Heard by the server, or named by somebody in the text */
    const countKnown = () => new Set([...buffer.finalizedSegments.value.map(({ speaker }) => people.find(speaker)?.name), ...editor.listCorrections().map(({ name }) => name)]).size

    /**
     * The server is gone. Words below a wrong name are worse than words without one, so whatever is said after its last words
     * belongs to one more voice without a name, unless somebody is chosen. During the outage only the more accurate text has them.
     *
     * @returns {object|null} this voice
     */
    function endVoices() {
        voicesUntil = buffer.finalizedSegments.value.at(-1)?.endTime || seconds()
        if (settings.purpose !== Purpose.MEETING || people.selectedId.value !== null || countKnown() < 2) return null
        const nobody = people.add({ isNew: true })
        selections.push({ id: nobody.id, from: voicesUntil, isHeard: true })
        return nobody
    }

    /**
     * Only the server tells voices apart. Until somebody is chosen, the text goes to one more voice without a name, see endVoices().
     * The more accurate text does it as well, but only as long as the server has not heard two people, see TranscriptWriter::assignNames().
     */
    function tellAboutVoices(from) {
        // Whoever has chosen somebody goes on like that. Elsewhere there is nobody to choose.
        if (from !== Provider.WHISPERLIVEKIT || settings.purpose !== Purpose.MEETING || people.selectedId.value !== null) return ''
        return upload && countKnown() < 2
            ? t('scribe', 'Voices are not told apart now: choose who is speaking, or let Scribe try it after the recording.')
            : t('scribe', 'Voices are not told apart now: choose who is speaking.')
    }

    /** A problem here must never stop the recording */
    function startUpload() {
        try {
            return startAudioUpload(capture.getStream())
        } catch (err) {
            warn('Could not keep the sound', err)
            return null
        }
    }

    /** Without the wrong keys */
    const listChosen = () => selections.filter(({ from, isClick }, i, all) => !isClick || !all[i + 1] || all[i + 1].from - from >= SLIP_S)

    /**
     * With the moment from which on they were really speaking. Nobody comes back behind the one who was chosen after them. Where
     * Whisper does not tell it, the click counts, rounded down because it comes after the voice.
     */
    function listClicks() {
        let next = Infinity
        return listChosen().toReversed().map((click) => {
            next = Math.min(next, click.since ?? Math.floor(click.from))
            return { ...click, since: next }
        }).reverse()
    }

    /**
     * Who was speaking from when on, with the names as shown in the document. kind says how certain that is, see
     * TranscriptWriter::assignNames(): 'heard' by a server that tells voices apart, 'clicked' during the recording, 'given' to a
     * section by hand, 'added' if nobody has said that this one is speaking.
     */
    function listTurns() {
        const hearsVoices = detectsSpeakers.value || voicesUntil > 0
        const spoken = buffer.finalizedSegments.value.map(({ speaker, startTime }) => ({ id: speaker, from: startTime, kind: hearsVoices ? 'heard' : 'added' }))
        const turns = detectsSpeakers.value && !voicesUntil
            ? spoken
            : [
                ...spoken.filter(({ from }) => from <= voicesUntil),
                // Clicks while the server told the voices apart say nothing about the time after it
                ...listClicks().map(({ id, from, since, isClick, isHeard }) => ({ id, from: Math.max(since, voicesUntil), kind: isHeard ? 'heard' : isClick && from >= voicesUntil ? 'clicked' : 'added' })),
            ]
        const recognized = turns
            .filter(({ id }) => id !== null && people.find(id))
            .map(({ id, from, kind }) => ({ from, name: editor.displayName({ speaker: id, speakerInfo: people.find(id) }), kind }))
            .sort((a, b) => a.from - b.from)
        // Somebody may have said in the text who it really was
        return editor.listCorrections().reduce((known, { from, until: next, name }) => {
            // They know of no outage, and it has no text here: a name given before it ends with the last words
            const until = from < voicesUntil ? Math.min(next ?? Infinity, voicesUntil) : next
            const isOther = turn => turn.from < from || (until !== null && turn.from >= until)
            const after = until === null ? undefined : known.findLast(turn => turn.from <= until)
            return [...known.filter(isOther), { from, name, kind: 'given' }, ...(after ? [{ ...after, from: until }] : [])].sort((a, b) => a.from - b.from)
        }, recognized)
    }

    /** Everybody in this recording, and in the text */
    function listPeople() {
        const entered = purpose.value === null ? [] : people.speakers.value.map(({ name, assignedUser }) => ({ name, user: assignedUser }))
        const inText = editor.getSections().map(({ name, userId }) => ({ name, user: userId === null ? null : { id: userId, displayName: name } }))
        // During the recording, somebody with an account is only a name in the text
        const others = inText.filter(({ name, user: account }) => account || !entered.some(other => other.name === name))
        return [...new Map([...entered, ...others].map(person => [personKey({ name: person.name, userId: person.user?.id ?? null }), person]))]
            .map(([key, person]) => ({ key, ...person }))
    }

    /** What is being said right now: { text, start, changedAt } */
    let running = null
    watch(live, ({ text }) => {
        if (!text) running = null
        else if (text !== running?.text) {
            const goesOn = running?.text.slice(0, BEGINNING) === text.slice(0, BEGINNING)
            running = { text, start: goesOn ? running.start : usesServer() ? Math.max(0, heardUntil() - VOICE_AHEAD_S) : buffer.activeSegment.value.startTime ?? seconds(), changedAt: Date.now() }
        }
    }, { flush: 'sync' })
    function listRunning() {
        // That of Whisper in the browser is half a sentence, and the rest takes seconds
        if (!running || engine.activeProvider.value === Provider.TRANSFORMERS) return []
        const isOver = state.value !== 'recording' || Date.now() - running.changedAt > (usesServer() ? SERVER_SILENCE_MS : SILENCE_MS)
        const text = usesServer() && !isOver ? running.text.replace(/\s*\S+$/, '') : running.text
        return [{ name: liveSpeaker.value?.name ?? '', start: running.start, end: Math.max(running.start, heardUntil()), text, isOver }]
    }

    /** @param {boolean} isOver nothing is being recorded: only what stands there, and what the AI has suggested before */
    function openNotes(isOver) {
        isReadonly.value = editor.hasFailed.value ? isOver : !editor.isChangeable()
        // It stays the same one if the text has to go into a second file, or if there is none yet
        if (notesOf.value === null) {
            notesOf.value = file.value?.fileId ?? `new ${Date.now()}`
            seenText = null
            notes.open(notesOf.value)
            if (isOver) notes.close()
            look.find(notesOf.value) // what this browser tab still knows
        }
        hasNotes.value = true
    }
    function leaveNotes() {
        if (notesOf.value !== null) notes.retire()
        notesOf.value = null
        hasNotes.value = expectsNotes.value = false
    }
    /** The document is the only source, and people may change something there at any time, also after the end */
    function followNotes() {
        if (!hasNotes.value || !editor.isEditorReady.value) return
        if (isBusy.value) {
            notes.setLate(isServerAway.value || engine.transcriptionLag.value > LATE_S)
            notes.tick()
        }
        const text = editor.hasFailed.value ? null : editor.inDocument(({ state }) => state.doc)
        if (isBusy.value || !text || text === seenText) return
        seenText = text
        notes.look()
        notes.hear()
    }
    const notesTimer = setInterval(() => {
        mayStore()
        followNotes()
    }, 1000)
    // During the recording the end stores everything. Afterwards Text takes its time, and the page may be closed before.
    let watched = null
    watch(notes.notes, () => {
        const isLoaded = watched === notesOf.value
        watched = notesOf.value
        if (isLoaded && notesOf.value !== null && !isBusy.value && !isReadonly.value) storeNews()
    })
    /** Whatever is on its way does not know of the latest entry yet */
    async function storeNews() {
        const own = shown
        await saving
        if (own === shown) await saveAgain()
    }

    /** The AI looks through the whole transcript. Only when somebody has pressed the button: before that it gets nothing. */
    function lookThrough() {
        notes.hear()
        const passages = notes.listSpoken()
        look.start(notesOf.value, { title: title.value, passages, language: certainLanguage(passages.map(({ text }) => text).join('\n')) })
    }
    /** Its answers may have come while another transcript was open */
    async function showFound() {
        const fileId = notesOf.value
        const read = isBusy.value || isReadonly.value || !notes.listSpoken().length ? null : look.take(fileId)
        if (!read) return
        const found = await notes.addFound(read)
        if (fileId === notesOf.value) look.finish(fileId, found)
    }

    /** A voice gets its name. Then its tasks have to get it as well. */
    function followName(from, to) {
        if (!from || from === to || people.speakers.value.some(({ name }) => name === from)) return
        inDocument(renamePerson, from, to)
        notes.rename(from, to)
        look.rename(notesOf.value, from, to)
    }

    /** For a new file. Once there is one, its name counts, also for the sound. */
    const wantedTitles = () => file.value ? title.value : defaultTitles(settings.purpose, began)

    async function openDocument() {
        if (settings.goesOn) {
            editor.beginPart()
            return writeNewSegments()
        }
        const { documentFormat } = PURPOSES[settings.purpose]
        // Below the title, where it harms neither the sections nor the more accurate text
        const remark = settings.lacksCall ? t('scribe', 'Only the microphone was recorded, not the video call') : ''
        editor.begin({ container: settings.container, title: title.value, documentFormat, remark, began })
        const beganAt = Date.now()
        const own = creating = { answer: files.create(wantedTitles()), isTooLate: false }
        let created
        try {
            created = await own.answer
        } catch (err) {
            const isRunning = !own.isTooLate && state.value !== 'finishing'
            const hasSaid = buffer.finalizedSegments.value.length > 0 || liveText.value !== ''
            // Whoever wants to keep what they read along can try it again
            if (isRunning && (settings.keepCaptions || (!hasSaid && Date.now() - beganAt < AT_ONCE_MS))) throw err
            warn('The file could not be created', err)
            if (!isRunning) return // stop() goes on without it
            editor.collectOnly()
            if (settings.purpose === Purpose.MEETING) openNotes(false)
            return writeNewSegments()
        }
        if (own.isTooLate) return files.discard(created).catch(err => warn('A file is left that nobody needs', err))
        file.value = created
        title.value = created.title
        await editor.initEditor({
            fileId: created.fileId,
            container: settings.container,
            title: title.value,
            documentFormat,
            goesOnWithout: true,
            remark,
            began,
        })
        if (settings.purpose === Purpose.MEETING) openNotes(false)
        await writeNewSegments()
    }

    /** Captions are not stored by default; this starts a document midway. */
    async function keepCaptions() {
        if (settings.keepCaptions) return
        settings.keepCaptions = true
        try {
            await (opening = openDocument())
        } catch (err) {
            error('Could not store captions', err)
            settings.keepCaptions = false
            file.value = creating = null
            throw err
        }
    }

    /** Reading along is for people who are hard of hearing */
    const hearing = useHearing({ level, words: [liveText, spokenSegments], isActive: computed(() => isRecording.value && purpose.value === Purpose.CAPTIONS) })
    const serverText = createServerText({
        now: heardUntil,
        delay: () => engine.transcriptionLag.value,
        // REACTION_S was tried with whole seconds
        chosenPerson: at => selections.findLast(({ from }) => Math.floor(from) <= at + REACTION_S)?.id ?? null,
        onText({ speaker, text, start, end }) {
            people.add({ id: speaker, isNew: true })
            buffer.addFinalized({ speaker, text: correct(text), startTime: start, endTime: end })
        },
        onLive: ({ speaker, text }) => { serverLive.value = { speaker, text: correct(text) } },
    })

    function handleInterim({ text = '' } = {}) {
        if (usesServer()) return serverText.preview(text)
        if (state.value === 'paused') return
        buffer.updateInterim(correct(text), seconds(), currentSpeaker('A'))
    }

    /** A person chosen by the user always wins over the detected voice. */
    function currentSpeaker(detected) {
        return people.selectedId.value ?? detected
    }

    function setSelected(id, isClick = false) {
        people.selectedId.value = id
        selections.push({ id, from: stoppedAt ?? capture.exactSeconds(), isClick })
    }

    /** Whisper delivers some seconds of speech at once, many seconds later. Several people may have spoken in them. */
    function dividePiece({ text, start, end, words }) {
        const chosen = listChosen().filter(({ id }) => id !== null)
        const at = Math.max(0, chosen.findLastIndex(({ from, since }) => since !== undefined || from <= engineBegan))
        // The same person once more is no change
        const clicks = chosen.slice(at + 1).filter(({ id }, i, all) => id !== (all[i - 1] ?? chosen[at]).id)
        const timed = words?.map(word => ({ ...word, start: word.start + engineBegan, end: word.end + engineBegan })) ?? spread(text.split(/\s+/), start, end)
        const { runs, settled } = divide(timed, { id: chosen[at]?.id }, clicks)
        settled.forEach((time, i) => {
            const click = clicks[i]
            // After a long silence nobody has heard them any earlier, but the click is what is certain
            click.since = time <= click.from + 1 ? time : click.from
        })
        return runs.map((run, i) => {
            const from = Math.min(end, Math.max(start, run.from ?? start))
            return { id: run.id, text: runs.length > 1 ? run.words.map(word => word.text).join(' ') : text, start: from, end: i < runs.length - 1 ? Math.max(from, run.words.at(-1).end) : Math.max(from, end) }
        })
    }

    function handleSegments(segments) {
        // WhisperLiveKit sends everything said so far, all others only ever append
        if (usesServer()) return serverText.read(segments)
        const isDelayed = engine.activeProvider.value === Provider.TRANSFORMERS
        const incoming = segments.slice(segments.lastIndexOf(lastHandled) + 1).filter(segment => segment.text)
        lastHandled = segments.at(-1) ?? lastHandled

        const beginWith = (id) => {
            const active = buffer.activeSegment.value.speaker
            if (active && active !== id) buffer.finalizeBuffer()
            people.add({ id })
        }
        for (const segment of incoming) {
            if (!isDelayed) {
                const id = currentSpeaker(segment.speaker ?? 'A')
                beginWith(id)
                buffer.appendSegment({ ...segment, text: correct(segment.text), speaker: id }, seconds())
                continue
            }
            // With times, nothing stands there twice. "Ja, mach ich. Ich habe …" is no repetition.
            const text = segment.words ? segment.text : dropRepeatedStart(lastText, segment.text)
            lastText = segment.text
            if (!text) continue
            for (const piece of dividePiece({ ...segment, text, start: segment.start + engineBegan, end: segment.end + engineBegan })) {
                beginWith(piece.id)
                buffer.appendSegment({ ...segment, words: undefined, text: correct(piece.text), speaker: piece.id }, piece.end, piece.start)
            }
        }
        if (buffer.activeSegment.value.text.length > MAX_LIVE_CHARS) buffer.finalizeBuffer()
    }

    /**
     * Attribute what is said from now on to this person.
     *
     * @param {{isClick?: boolean}} options false: they were only added. Then nobody has said that they are speaking now, and it
     *   must not keep the voices from being told apart after the recording.
     */
    function selectSpeaker(id, { isClick = true } = {}) {
        if (!people.find(id)) return
        if (people.selectedId.value === id) {
            // With automatic detection a second click hands control back
            if (detectsSpeakers.value) setSelected(null)
            else if (isClick) setSelected(id, true)
            return
        }
        buffer.finalizeBuffer()
        buffer.clearBuffer()
        buffer.startNewSegment(seconds())
        setSelected(id, isClick)
        people.find(id).isExpected = false
    }

    /** Before anybody has heard them, or in the middle of the recording */
    const addSpeaker = (person) => people.add({ ...person, isExpected: detectsSpeakers.value })

    /** Their words are there, or may still come: a click says that they are speaking, whatever has arrived. Whoever was only added has not been clicked. */
    function mayHaveSpoken({ id, isNew, isExpected, hasText }) {
        if (isNew || hasText || onlyInSound.has(id) || (detectsSpeakers.value && !isExpected)) return true
        const active = buffer.activeSegment.value
        return buffer.finalizedSegments.value.some(({ speaker }) => speaker === id)
            || (active.speaker === id && active.text !== '')
            || (live.value.speaker === id && liveText.value !== '')
            || selections.some(({ id: other, isClick, isHeard }) => other === id && (isHeard || isClick))
    }

    /**
     * @returns {'text'|'only'|null} why somebody cannot be removed. Giving all their text to somebody else does not change that:
     *   it is the voice that stands in the list, and it may go on speaking.
     */
    function whyStays(id) {
        const speaker = people.find(id)
        if (!speaker || mayHaveSpoken(speaker)) return 'text'
        // Without voices told apart, everything belongs to somebody
        return !detectsSpeakers.value && people.speakers.value.length < 2 ? 'only' : null
    }

    /**
     * Somebody was added by mistake.
     *
     * @returns {(() => boolean)|null} takes it back, false if it is too late for that. null: this one has to stay.
     *   Whoever is chosen by then stays chosen: nobody has said that the one who comes back is speaking.
     */
    function removeSpeaker(id) {
        if (!isBusy.value || whyStays(id)) return null
        const own = selections.filter(selection => selection.id === id)
        // What comes late belongs to whoever was chosen before
        selections = selections.filter(selection => selection.id !== id)
        const removed = people.remove(id)
        if (people.selectedId.value === id) selectSpeaker((people.find(selections.at(-1)?.id) ?? people.speakers.value.at(-1)).id, { isClick: false })
        return () => {
            if (!isBusy.value) return false
            const back = people.bringBack(removed)
            selections = [...selections, ...own.map(selection => ({ ...selection, id: back.id }))].sort((a, b) => a.from - b.from)
            return true
        }
    }

    function renameSpeaker(id, name, assignedUser = null) {
        const before = people.find(id)?.name
        const accepted = people.rename(id, name, assignedUser)
        if (accepted) {
            editor.refreshSpeakers(people.speakers.value)
            followName(before, people.find(id).name)
        }
        return accepted
    }

    /**
     * Somebody says in the text who that was. If it counts everywhere, a voice keeps the name for all that it still says.
     *
     * @returns {(() => boolean)|null} see namePerson() in useTextEditor
     */
    function namePerson(key, person, only = null) {
        const { name, userId } = person
        const isMeant = ({ name: own, assignedUser }) => [null, assignedUser?.id ?? null].some(id => personKey({ name: own, userId: id }) === key)
        const voices = isBusy.value && !only ? people.speakers.value.filter(isMeant) : []
        if (!voices.length) {
            const before = editor.getSections()
            const takeBack = editor.namePerson(key, person, only)
            // The server may take this voice for somebody else, but it has been heard
            const chosen = takeBack && people.speakers.value.find(({ name: own, assignedUser }) => personKey({ name: own, userId: assignedUser?.id ?? null }) === personKey(person))
            if (chosen) chosen.hasText = true
            return takeBack && !only ? withNotes(takeBack, before, key, name) : takeBack
        }
        const isNamed = voices.map(({ id }) => renameSpeaker(id, name, userId === null ? null : { id: userId, displayName: name })).every(Boolean)
        // … and what somebody has given to this person by hand
        for (const section of editor.getSections().filter(other => other.key === key)) editor.namePerson(key, person, section)
        // During the recording nobody can take it back: the text goes on growing
        return isNamed ? () => false : null
    }

    /** The document has the name in the tasks as well, see assignPerson(). What the AI has suggested follows, there and back. */
    function withNotes(takeBack, before, key, name) {
        const from = before.find(section => section.key === key)?.name
        const to = validateSpeakerName(name).sanitized
        if (!hasNotes.value || !from || from === to || before.some(other => other.name === from && other.key !== key)) return takeBack
        const takeBackNotes = [notes.rename(from, to), look.rename(notesOf.value, from, to)]
        return () => {
            const isDone = takeBack()
            if (isDone) takeBackNotes.forEach(undo => undo())
            return isDone
        }
    }

    /** Write segments the document does not contain yet, one pass at a time. */
    function writeNewSegments() {
        writing ??= (async () => {
            while (editor.isEditorReady.value && (file.value || editor.hasFailed.value) && writtenCount < buffer.finalizedSegments.value.length) {
                const segment = buffer.finalizedSegments.value[writtenCount++]
                editor.insertFinalizedSegment(segment, people.find(segment.speaker))
            }
        })().finally(() => { writing = null })
        return writing
    }
    watch(buffer.finalizedSegments, () => {
        if (settings && writesDocument()) writeNewSegments()
    })

    /** What was recorded is kept. Nothing may listen any more either: the recognizer of the browser has a microphone of its own. */
    function onMicLost(isForbidden) {
        hasSoundGap = true
        lostMicrophone.value = { isForbidden, hearsCall: settings.source === 'both' }
        if (!isDeaf.value) return
        buffer.finalizeBuffer()
        engine.pause()
    }

    function pause() {
        if (state.value !== 'recording' || isDeaf.value) return
        buffer.finalizeBuffer()
        capture.pauseCapture()
        engine.pause()
        upload?.pause()
        state.value = 'paused'
    }

    function resume() {
        if (state.value !== 'paused' || isDeaf.value) return
        engine.resume()
        capture.resumeCapture()
        upload?.resume()
        state.value = 'recording'
    }

    async function stop() {
        if (!['recording', 'paused'].includes(state.value)) return
        stoppedAt = capture.elapsedSeconds.value
        const endedAt = new Date()
        state.value = 'finishing'
        let isOnlySound = false
        let isBare = false // nothing but title and date
        upload?.stop() // before the stream ends
        const recording = capture.stopCapture()
        // The sound gets the title of the text, but does not wait for it any longer than that. Whatever happens to the text, it is stored.
        const isCreated = limited(creating?.answer).catch(() => {})
        const storing = settings.keep !== 'text' && recording && isCreated.then(() => storeSound(recording))
        try {
            if (settings.keep !== 'audio') {
                const wasAway = engine.connectionState.value === ConnectionState.RECONNECTING
                const isComplete = await engine.finish().catch((err) => {
                    // What is there already must be stored all the same
                    warn('The last words may be missing', err)
                    return false
                })
                isTextIncomplete.value = !isComplete || hasGap
                serverText.finish()
                buffer.finalizeBuffer()
                // Still away: what is said since then comes with the more accurate text
                if (wasAway && !isComplete && upload && usesServer()) endVoices()
            }
            // Somebody may be faster than the document. Without it, there would seem to be no text.
            await isCreated
            if (creating && !file.value) {
                creating.isTooLate = true
                editor.collectOnly()
            }
            // Opening the document has a limit of its own
            else await opening?.catch(() => {})
            // The page has promised that the text comes after the end: this sound is all there is
            isOnlySound = upload !== null && isTextIncomplete.value && !buffer.finalizedSegments.value.length
            isBare = isOnlySound && !settings.goesOn && editor.isUntouched() && paper.isEmpty() && !isNeeded()
            if (file.value || editor.hasFailed.value) {
                await writeNewSegments() // a pass already running
                await writeNewSegments() // what that pass did not see
                if (hasNotes.value) notes.close({ readsRest: true })
                if (settings.goesOn && !buffer.finalizedSegments.value.length && !isOnlySound) {
                    // Nothing was said, so the text stays as it was
                    upload?.cancel()
                    upload = null
                } else if (!settings.goesOn && editor.isUntouched() && paper.isEmpty() && !isNeeded() && !isOnlySound) {
                    leaveNotes()
                    const [empty, remove] = [file.value, editor.hasFailed.value ? files.discard : files.remove]
                    editor.destroyEditor()
                    file.value = null
                    if (empty) await limited(remove(empty))
                } else {
                    editor.showAvatars(people.speakers.value)
                    editor.markEnd(endedAt)
                    await keepText()
                    // Somebody has kept what they have read along
                    if (hasNotes.value || editor.getSections().length) openNotes(true)
                }
            }
        } catch (err) {
            warn('Could not finish cleanly', err)
        }
        await storing
        release()
        if (upload && file.value) {
            hasSoundGap ||= upload.hasEndedEarly()
            // Before 'done': from then on any change is an edit by the user
            const isTaken = await upload.finish({
                fileId: file.value.fileId,
                turns: listTurns(),
                accounts: Object.fromEntries([
                    ...people.speakers.value
                        .filter(({ assignedUser }) => assignedUser)
                        .map(speaker => [editor.displayName({ speakerInfo: speaker }), speaker.assignedUser.id]),
                    ...editor.listCorrections().filter(({ userId }) => userId !== null).map(({ name, userId }) => [name, userId]),
                ]),
                live: buffer.finalizedSegments.value.map(({ startTime, endTime, text }) => ({ start: startTime, end: endTime, text })),
                hasHeadings: PURPOSES[settings.purpose].documentFormat !== 'plain',
                // If it only stands in the file, nobody can have changed it
                // Nothing of this part stands in a dictation that goes on. As its whole text (`tail` 0) the server would replace what was dictated before.
                isEdited: (settings.goesOn && isOnlySound) || (!editor.hasFailed.value && editor.isEdited()),
                tail: editor.countPart(),
                language: settings.language.slice(0, 2),
            }, { isAllThereIs: isOnlySound })
            hasLostText.value = isOnlySound && !isTaken
            // There will be no text, and an empty transcript helps nobody. Unless somebody has written something meanwhile.
            if (hasLostText.value && isBare && !isChanged() && paper.isEmpty() && !isNeeded()) {
                leaveNotes()
                const [empty, remove] = [file.value, editor.hasFailed.value ? files.discard : files.remove]
                editor.destroyEditor()
                file.value = null
                await limited(remove(empty)).catch(err => warn('Could not remove an empty transcript', err))
            }
        } else {
            upload?.cancel()
            hasLostText.value = isOnlySound
        }
        upload = null
        state.value = 'done'
    }

    /** Ends when it is stored, or when nothing has moved for a while. It may still arrive then. */
    async function storeSound(recording) {
        const own = settings
        const tell = (sound) => { if (own === settings) [audioFile.value, audioFailed.value] = [sound, sound === null] }
        let movedAt = Date.now()
        let isOver = false
        soundsUnderWay.value++
        const work = files.createAudio(wantedTitles(), recording, () => { movedAt = Date.now() }).catch((err) => {
            error('Could not store the recording', err)
            return null
        }).then((sound) => {
            isOver = true
            soundsUnderWay.value--
            tell(sound)
        })
        for (let rest = ANSWER_MS; !isOver && rest > 0; rest = movedAt + ANSWER_MS - Date.now()) await limited(work, rest).catch(() => {})
        if (!isOver) tell(null)
    }

    /** @returns {Promise<boolean>} see storeDocument(); says nothing if something else is shown by then */
    async function store(pauses) {
        const own = shown
        const isShown = () => own === shown
        const { isThere, found, now } = await storeDocument({ editor, files, getFile: () => file.value, isShown, getBefore: () => stored?.text, pauses })
        if (found && isShown()) {
            stored = now
            follow(found)
        }
        return isThere
    }
    /**
     * … before the document is closed. Somebody may go on typing while the page looks into the file. Not for ever: Text stores
     * what comes last by itself when it is closed. If nothing at all may come after it, ask isChanged() again.
     *
     * Also if nothing has changed: Text may not know yet that it is stored. Then the next text from the server would be a conflict.
     */
    async function storeAll() {
        const own = shown
        for (let left = MAX_LOOKS; left > 0; left--) {
            if ((isTextUnsaved.value || isChanged()) && !await store()) return false
            if (own !== shown) break
            // Without an answer it is closed all the same: nothing gets lost, everything stands in the file
            await editor.settle({ ms: SETTLE_MS })
            if (own !== shown || !isChanged()) break
        }
        return true
    }
    /** Somebody may have moved the file, or given it another name in Files */
    function follow({ path }) {
        const nameOf = (place) => place.split('/').pop()
        const before = file.value.path
        if (before && nameOf(before) !== nameOf(path) && !coming) title.value = nameOf(path).replace(/\.md$/i, '')
        file.value = { ...file.value, path }
    }
    const readDocument = () => editor.inDocument(({ state }) => state.doc) ?? null
    /** Whoever may only read has nothing to store. While Text has no connection it takes no changes, so this counts for good. */
    const mayStore = () => (isOwn ||= editor.isEditorReady.value && editor.isChangeable())
    const isChanged = () => {
        const now = readDocument()
        return isOwn && now !== null && !(stored?.doc && now.eq(stored.doc))
    }

    /** … at the end of a recording, or once more. If the document did not open at all, the file gets the text without Text. */
    async function keepText(pauses) {
        const own = shown
        if (!editor.hasFailed.value) {
            const isThere = await store(pauses)
            if (own !== shown) return
            isTextUnsaved.value = !isThere
            if (isThere) editor.settle({ ...SETTLE_LATER, isWanted: () => own === shown })
            // It stands on the page, with everything people have changed. Text goes on trying, and so can they.
            if (isThere || readDocument()) return
            paper.begin(notes.notes.value)
            editor.collectOnly()
        }
        try {
            const kept = await limited(files.keep({ ...file.value, title: wantedTitles() }, editor.getMarkdown(paper.getMarkdown())))
            if (own !== shown) return
            title.value = kept.title
            file.value = { ...kept, path: file.value?.path }
            follow(kept)
            isTextUnsaved.value = false
        } catch (err) {
            if (own !== shown) return
            error('Could not store the transcript', err)
            isTextUnsaved.value = true
        }
    }
    /** One try at a time, whoever asks for it */
    function saveAgain(pauses) {
        if (saving) return saving
        const own = saving = keepText(pauses).finally(() => { if (saving === own) saving = null })
        return own
    }
    useLookAgain(() => isTextUnsaved.value && state.value === 'done', async () => { if (!isTextAway.value) await saveAgain([0]) })

    /** Let go of microphone and engine. One of them may fail, but the others have to go as well, and nobody can do anything else until then. */
    function release() {
        const microphone = capture.isRecording.value ? capture.stopCapture : capture.discardPrepared
        for (const letGo of [microphone, engine.disconnect, serverText.clear, buffer.clearBuffer]) {
            try {
                letGo()
            } catch (err) {
                warn('Could not let go of everything', err)
            }
        }
    }

    /** Whatever closes the document for a moment, one after the other: a new title, the more accurate text */
    let turns = Promise.resolve()
    function inTurn(work) {
        turns = turns.catch(() => {}).then(work)
        return turns
    }
    let titles = 0 // entered, but not brought to their end
    let leaving = 0 // somebody waits for them, and does not need the document any more
    /** The newest title, until its file has it: { title, before }, with the one the file still has. Those in between do not count. */
    let coming = null
    const isTitleComing = ref(false)
    const isTextComing = ref(false) // the more accurate one is ready
    /** One of them waits, because somebody has the cursor in the text */
    const isWaitingForUser = ref(false)

    /**
     * One comes after the other, so a title that waits holds up the text behind it. Then it only waits for what the text waits
     * for as well: the dialog for the minutes waits for that text, and nobody may wait for something that waits for them.
     */
    const isUsed = (what) => editor.isInUse() || isOccupied(isTextComing.value ? 'text' : what)
    /**
     * A document is never closed while this user has the cursor in it. Ask isUsed() once more right before closing it.
     *
     * @param {() => boolean} isWanted false: nobody has to wait for it any more
     */
    async function untilFree(what, isWanted) {
        const own = shown
        const goesOn = () => own === shown && !leaving && isWanted()
        const pause = (ms) => new Promise(resolve => setTimeout(resolve, ms))
        // The title tells its change before the text gets the focus
        await pause(0)
        if (!goesOn() || !isUsed(what)) return
        isWaitingForUser.value = true
        // Twice: with a click the focus is nowhere for a moment, and what was pressed may open something
        for (let free = 0; goesOn() && free < 2;) {
            await pause(FREE_LOOK_MS)
            free = isUsed(what) ? 0 : free + 1
        }
        isWaitingForUser.value = false
    }

    /**
     * The title stands on the page and in the document at once. Its file gets it as soon as nobody has the cursor in the text.
     *
     * @returns {Promise<boolean>} whether the file has the new title and is still shown. Nobody loses a title by going on at once, see close().
     */
    function rename(newTitle) {
        const wanted = newTitle.trim()
        if (!wanted || !file.value || wanted === title.value) return Promise.resolve(false)
        const { fileId } = file.value
        const own = coming = { title: wanted, before: coming?.before ?? title.value }
        isTitleComing.value = true
        showTitle(wanted)
        titles++
        return inTurn(async () => {
            let isRenamed = false
            try {
                isRenamed = file.value?.fileId === fileId && await bringTitle(own)
            } finally {
                titles--
                if (own === coming) {
                    coming = null
                    isTitleComing.value = false
                }
            }
            if (!isRenamed || (leaving && !titles)) return false
            const now = shown
            await showAgain()
            return now === shown
        })
    }
    function showTitle(wanted) {
        title.value = wanted
        // Whoever may only read it can still give the file another name
        if (mayStore()) editor.setTitle(wanted)
    }
    async function bringTitle(own) {
        const isWanted = () => own === coming
        do {
            await untilFree('title', isWanted)
            // There is a newer one, or it is the old one again
            if (!isWanted() || own.title === own.before) return false
            if (!mayStore()) continue
            editor.setTitle(own.title)
            const isThere = await storeAll()
            if (!isWanted()) return false
            if (!isThere) {
                // Closing it now would lose something
                showTitle(own.before)
                isTextUnsaved.value = true
                throw new Error('The transcript could not be stored')
            }
            isTextUnsaved.value = false
        } while (!leaving && isUsed('title'))
        showOther()
        isTextAway.value = true
        editor.destroyEditor()
        try {
            const renamed = await limited(files.rename(file.value, own.title))
            file.value = { ...file.value, ...renamed }
            if (!isWanted()) coming.before = own.title
            return true
        } catch (err) {
            await showAgain()
            if (!isWanted()) return false // The newer one is tried next
            showTitle(own.before)
            throw err
        }
    }

    /**
     * Let the server put the more accurate text into the open transcript.
     *
     * @param {() => Promise<{data: {isReplaced: boolean}}>} change
     * @param {() => boolean} isWanted false: somebody does not want it any more
     */
    function replaceText(change, isWanted = () => true) {
        const { fileId } = file.value
        const isShown = () => file.value?.fileId === fileId && !isBusy.value
        const own = {}
        comingText = own
        isTextComing.value = true
        return inTurn(() => {
            if (!isShown()) throw new Error('Something else is shown')
            return bringText(change, isWanted)
        }).finally(() => { if (comingText === own) isTextComing.value = false })
    }
    let comingText = null
    async function bringText(change, isWanted) {
        const before = shown
        const stay = () => { if (before !== shown) throw new Error('Something else is shown') }
        if (editor.hasFailed.value) {
            // First what stands only here, with all decisions: the server would fill the empty file, and nobody would miss them
            await (isTextUnsaved.value ? saveAgain() : saving)
            stay()
            if (isTextUnsaved.value) throw new Error('The transcript could not be stored')
            // It would not open now either, and what was recognized during the recording stays on the page
            return limited(files.whenUnlocked(change))
        }
        do {
            await untilFree('text', isWanted)
            stay()
            if (!isWanted()) throw new Error('Nobody wants it any more')
            const isThere = await storeAll()
            stay()
            if (!isThere) {
                isTextUnsaved.value = true
                throw new Error('The transcript could not be stored')
            }
        } while (!leaving && isUsed('text'))
        // Text would store the rest while the server replaces the file. Its text waits until nobody is typing.
        if (isChanged()) throw new Error('Somebody is typing')
        const own = showOther()
        isTextAway.value = true
        editor.destroyEditor()
        try {
            const answer = await limited(files.whenUnlocked(change))
            // The server only begins if every piece of the sound has arrived. What it cannot know is whether something is missing in them.
            if (own === shown && answer?.data?.isReplaced && !hasSoundGap) isTextIncomplete.value = false
            return answer
        } finally {
            if (own === shown) await showAgain()
        }
    }
    async function showAgain() {
        const own = shown
        await showExisting(file.value.fileId).finally(() => { if (own === shown) isTextAway.value = false })
    }

    /** Show an existing transcript. */
    async function open(entry, target) {
        if (isBusy.value) return
        if (!await close() || isBusy.value) return
        container = target
        purpose.value = null
        file.value = entry
        title.value = entry.title
        isDictation.value = null
        state.value = 'done'
        await showExisting(entry.fileId)
    }

    async function showExisting(fileId) {
        const own = shown
        await editor.initEditor({ fileId, container, isExisting: true })
        if (own !== shown) return
        stored = { doc: readDocument(), text: editor.getWords() }
        const hasNames = editor.getSections().length > 0 || Boolean(editor.inDocument(hasOverview))
        isDictation.value = editor.isChangeable() && !hasNames
        if (hasNames) {
            openNotes(true)
            await showFound()
        }
    }

    /** After a problem: back to the dictation that should have gone on, otherwise to the start */
    async function giveUp() {
        if (!settings?.goesOn || !file.value) return close()
        problem.value = null
        state.value = 'done'
    }

    /**
     * Back to the start; saves the open document first.
     *
     * @param {{isSure?: boolean}} options also if something gets lost
     * @returns {Promise<boolean>} false if it could not be saved. Then it stays open.
     */
    async function close({ isSure = false } = {}) {
        if (isBusy.value) return false
        const fileId = file.value?.fileId
        leaving++
        while (titles) await turns.catch(() => {})
        leaving--
        // Somebody was faster
        if (isBusy.value || file.value?.fileId !== fileId) return true
        if (!isSure && editor.isEditorReady.value) {
            if (!editor.hasFailed.value) {
                const own = shown
                const isThere = await storeAll()
                // Closed already, or it gets the more accurate text or another name, and is still to be closed
                if (own !== shown) return isBusy.value || file.value?.fileId !== fileId ? true : close()
                isTextUnsaved.value = !isThere
            }
            if (isTextUnsaved.value) return false
        }
        leaveNotes()
        editor.destroyEditor()
        buffer.clearAll()
        settings = null
        file.value = null
        audioFile.value = null
        isTextIncomplete.value = isTextUnsaved.value = isTextAway.value = hasLostText.value = false
        problem.value = null
        showOther()
        stored = null
        isOwn = false
        state.value = 'idle'
        return true
    }

    onScopeDispose(() => {
        debug('Session disposed')
        clearInterval(notesTimer)
        notes.dispose()
        upload?.cancel()
        release()
    })

    return {
        state, problem, purpose, title, file, audioFile, audioFailed, soundsUnderWay, isBusy, isTooQuiet, hearing, level,
        isServerAway, isOverloaded, isTextIncomplete, hasLostText, isTextUnsaved, isTextAway, isDictation, meter,
        step: engine.connectStep, other: engine.other, isTitleComing, isTextComing, isWaitingForUser, hasStopped: engine.hasStopped, goesOnWith, lacksCall, lostMicrophone, hasNoSound: capture.hasNoSound,
        time: capture.formattedTime,
        speakers: people.speakers,
        selectedSpeakerId: people.selectedId,
        detectsSpeakers, hasLostVoices, liveText, liveSpeaker, spokenSegments, saidBy,
        notes, notesOf, hasNotes, expectsNotes, isReadonly, listPeople,
        /** See useLookThrough() */
        look, lookThrough,
        /** The AI reads what was said since its last answer */
        readRest() {
            notes.hear()
            notes.readRest()
        },
        start, cancelStart: engine.cancel, useOther: engine.useOther, startNow: engine.startNow, pause, resume, stop, open, close, giveUp, rename, replaceText, keepCaptions,
        selectSpeaker, renameSpeaker,
        addSpeaker,
        removeSpeaker,
        whyStays,
        getText: ({ isForMinutes = false } = {}) => (isForMinutes && editor.inDocument(textForMinutes)) || editor.getContent(paper.getText()),
        /** The document did not open: there is only the text, and nobody can change it here */
        hasOnlyText: editor.hasFailed,
        collectedText: editor.collectedText,
        saveAgain: () => saveAgain(),
        isEditorReady: editor.isEditorReady,
        getSections: editor.getSections,
        getCurrentSection: editor.getCurrentSection,
        getCuts: editor.getCuts,
        getSectionElement: editor.getSectionElement,
        focusText: editor.focusText,
        namePerson,
        getSelectedWord: editor.getSelectedWord,
        countWord: editor.countSpoken,
        correctWord: editor.correctWord,
    }
}
