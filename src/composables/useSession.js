import { ref, shallowRef, computed, watch, onScopeDispose } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { fullTitle } from '../utils/documentTitle.js'
import { findObstacle, loadsFirst } from '../utils/engineObstacle.js'
import { Cancelled, NoEngine, packText } from '../utils/engineProblem.js'
import { pack } from '../utils/languagePack.js'
import { findMicrophoneProblem } from '../utils/microphoneProblem.js'
import { tellError, tellNews } from '../utils/tell.js'
import { SECOND_MS, secondText } from '../utils/savedText.js'
import { useTranscriptionEngine, ConnectionState, Provider } from './useTranscriptionEngine.js'
import { isWithoutAnswer } from './useConnection.js'
import { useAudioCapture } from './useAudioCapture.js'
import { startAudioUpload } from './useAudioUpload.js'
import { useKeptRecording } from './useKeptRecording.js'
import { useLiveNotes } from './useLiveNotes.js'
import { REFUSED } from '../utils/topicSteps.js'
import { useLookThrough } from './useLookThrough.js'
import { useSpeakers } from './useSpeakers.js'
import { useTextEditor } from './useTextEditor.js'
import { useTranscriptBuffer } from './useTranscriptBuffer.js'
import { useHearing } from './useHearing.js'
import { useLookAgain } from './useLookAgain.js'
import { useCalmText } from './useCalmText.js'
import { QUIET_LEVEL, useLevelHint } from './useLevelHint.js'
import { useMicMeter } from './useMicMeter.js'
import { takeOwnChange } from '../utils/othersWriting.js'
import { hasOverview, renamePerson, textForMinutes } from '../utils/notesDocument.js'
import { writeDocument } from '../utils/documentMarkdown.js'
import { createPaper } from '../utils/notesOnPaper.js'
import { dropRepeatedStart, endsSentence } from '../utils/sections.js'
import { followWords } from '../utils/words.js'
import { Purpose, PURPOSES, defaultTitles } from '../utils/purposes.js'
import { createServerText } from '../utils/serverText.js'
import { soundToKeep } from '../utils/startChoice.js'
import { withIndex } from '../utils/webmIndex.js'
import { certainLanguage } from '../utils/textLanguage.js'
import { personKey } from '../utils/transcriptDocument.js'
import { validateSpeakerName } from '../utils/validation.js'
import { escapeMarkdown, isStored } from '../utils/transcriptText.js'
import { completeFile, fingerprint, STATE_VERSION } from '../utils/unsentText.js'
import { ANSWER_MS, limited } from '../utils/limited.js'
import { storeDocument } from '../utils/storeDocument.js'
import { createDivider } from '../utils/personAt.js'
import { spread } from '../utils/whisperWords.js'
import { debug, warn, error } from '../utils/logger.js'

// Continuous speech is written to the document in portions of this size, so
// the transcript keeps growing even if nobody pauses
/** Between two levels, also behind another tab. After more than that nobody knows how loud it was. */
const LONGEST_LEVEL_MS = 1000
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

/** Whoever has just begun a sentence when they press the key announces the new topic with it. */
const ANNOUNCED_S = 0.5
/** While a topic begins, the sentence under way may take so long at most to end. Without a full stop nobody knows where that is. */
const SENTENCE_MS = 10_000
/** Between two words, this is no hesitation in the middle of a sentence */
const PAUSE_S = 1

/** A server that says so soon that there can be no file is told at once, if nobody has said anything yet. Later nothing may get lost. */
const AT_ONCE_MS = 5000

/** Text stores every 30 seconds at the latest, and the document may change once a second */
const KNOWN_STATES = 400
/** So often the page looks into the file while somebody goes on typing */
const MAX_LOOKS = 3
/** After a document was opened */
const OPENED_MS = 3000
/** Whoever closes a transcript waits so long at most for an entry that waits for somebody else, see whenQuiet() in useLiveNotes() */
const MOVING_MS = 5000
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
 * 'microphone' | 'share' | 'engine' | 'document' | 'offline'
 *
 * @param {object} options
 * @param {{uid: string, displayName: string}} options.user
 * @param {ReturnType<import('./useTranscriptFiles.js').useTranscriptFiles>} options.files
 * @param {boolean|(() => boolean)} options.improves Whether a service writes a more accurate text afterwards, as the page says it before the start
 * @param {() => Promise<boolean>} options.mayImprove … and as it is chosen now. It fails as long as the server does not say.
 * @param {() => Array<{word: string, heard: string[]}>} options.getWords Right spellings
 * @param {boolean} options.hasAi Whether an AI can suggest what to write down
 * @param {() => void} options.onLeft Something of the recording could not be sent, and waits on this device now, see useUnsent()
 * @param {(run: object) => void} options.onLooked The AI has looked through a transcript, or could not, see useLookThrough(). `count` is null if another one is open.
 * @param {(what: 'title'|'text') => boolean} options.isOccupied Whether something is open on the page that needs the document or its file,
 *   so that a new title or the more accurate text has to wait
 * @param {() => boolean} options.isNeeded Whether somebody is still typing something for this transcript, so that it has to stay
 */
export function useSession({ user, files, improves = false, mayImprove = async () => true, getWords = () => [], hasAi = false, onLooked = () => {}, onLeft = () => {}, isNeeded = () => false, isOccupied = () => false }) {
    const state = ref('idle')
    const problem = ref(null)
    const purpose = ref(null)
    const title = ref('')
    const file = ref(null)
    const audioFile = ref(null)
    /** Changes as soon as the server knows of a new sound for the transcript on the page */
    const soundsLinked = ref(0)
    const audioFailed = ref(false)
    /** The server still gets a sound recording, maybe one of the transcript before */
    const soundsUnderWay = ref(0)
    const isTextIncomplete = ref(false)
    /** Text was wanted, speech recognition has listened all the time, and has not recognized a word. Not if a service still looks for some in the sound, and not above what somebody has typed. */
    const hasNoWords = ref(false)
    /** Speech recognition was gone before the first word, and the service does not have the sound: there will be no text */
    const hasLostText = ref(false)
    /** What was said stands only on this page: it could not be stored */
    const isTextUnsaved = ref(false)
    /** … because somebody else has written the file, and Text stores nothing any more */
    const isChangedElsewhere = ref(false)
    /** The Text app locks an open file. While it is renamed or replaced, the page has no text. */
    const isTextAway = ref(false)

    /** Text without names and times that this user may change, so that more can be dictated. null: not known yet */
    const isDictation = ref(null)

    /** The microphone went away during the recording: null | { isForbidden, hearsCall: there is still the sound of a tab } */
    const lostMicrophone = ref(null)
    /** Sharing has ended during the recording: null | { hearsMicrophone: there is still the microphone } */
    const lostShare = ref(null)
    const isDeaf = computed(() => lostMicrophone.value?.hearsCall === false || lostShare.value?.hearsMicrophone === false)
    const isRecording = computed(() => state.value === 'recording' && !isDeaf.value)
    const meter = useMicMeter(isRecording)
    const capture = useAudioCapture({ onStoredPiece: piece => copy.addPiece(piece), onMicSound: meter.hear, onMicLost, onShareLost, onNoSound: () => {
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
    const { isTooQuiet, hasHeardVoice, voiceAt } = useLevelHint(level, isRecording)
    let levelAt = 0
    watch(level, (value) => {
        const before = levelAt
        levelAt = Date.now()
        if (isRecording.value && value >= QUIET_LEVEL) engine.noteSound?.(Math.min(levelAt - before, LONGEST_LEVEL_MS))
    }, { flush: 'sync' })
    const serverLive = shallowRef({ speaker: null, text: '' })
    const usesServer = () => engine.activeProvider.value === Provider.WHISPERLIVEKIT
    const live = computed(() => usesServer() ? serverLive.value : buffer.liveCaptionBuffer.value)
    const liveText = computed(() => live.value.text)
    const calmText = useCalmText(liveText)
    /** What was finished last is a whole sentence, although its full stop came too late */
    const isNewSentence = computed(() => live.value.isNewSentence === true)
    const liveSpeaker = computed(() => people.find(live.value.speaker) ?? null)
    const spokenSegments = buffer.finalizedSegments
    /** When the last words have arrived. Without speech recognition there is only the voice. */
    let wordsAt = 0
    watch([liveText, spokenSegments], ([text, segments], [before, segmentsBefore]) => {
        if ((text && text !== before) || segments.length > segmentsBefore.length) wordsAt = Date.now()
    }, { flush: 'sync' })
    const heardAt = () => Math.max(wordsAt, voiceAt.value)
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
        listPeople: () => listPeople(),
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
    /** For what is compared with the moment of a key: within the same second, a sentence may have begun before or after it */
    const exactly = () => stoppedAt ?? capture.exactSeconds()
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
    let topicTimes = [] // when somebody has begun to enter one
    let underWay = null // the sentence of that moment: { at, words: how many of what is being said were there, timer }
    const topic = ref(null) // what people are talking about
    let waitingTopics = [] // { title, at }: somebody has finished while Text took no changes
    const unwrittenTopics = ref([]) // … their titles
    /** IDs of those who were chosen while nothing recognized speech: what they have said is only in the sound */
    const onlyInSound = new Set()
    watch([engine.hasStopped, people.selectedId], ([hasStopped, id]) => { if (hasStopped && id) onlyInSound.add(id) }, { flush: 'sync' })
    let container = null
    let upload = null // sound for the more accurate text
    let isImproving = false // whether it may go to the service: what the page has said counts, unless something stricter was chosen since
    let isAgreed = false // … and the server has said so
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

    /**
     * The transcript as it would be written now, for the copy in this browser. Every way ends here: with the document, without
     * one, and while it is still being opened. What stands in none of them yet comes as `rest`.
     */
    let known = [] // see compareWithFile()
    /** Text has had this document open here, and how often it could not store its copy: see completeFile() */
    let wasInText = false
    let textTries = 0
    function readForCopy() {
        const doc = editor.hasFailed.value ? null : readDocument()
        const isOpening = !doc && !editor.hasFailed.value
        const sectionOf = ({ speaker, text, startTime, endTime }) => {
            const person = people.find(speaker)
            return { name: person?.name ?? '', userId: person?.assignedUser?.id ?? null, text, startTime, endTime }
        }
        const markdown = [writeForCopy(doc), ...waitingTopics.map(({ title }) => `#### ${escapeMarkdown(title)}`)].join('\n\n')
        remember(markdown)
        wasInText ||= Boolean(doc)
        return {
            version: STATE_VERSION,
            known,
            wasInText,
            textTries,
            fileId: file.value?.fileId ?? null,
            title: wantedTitles(),
            hasText: writesDocument(),
            isTextStored: isTextThere(),
            keepsSound: settings.keep !== 'text' && !settings.soundId,
            // Once it is over, everything is known. Until then the server gets what is known so far.
            isSoundAgreed: isAgreed,
            sound: isImproving && writesDocument() ? { ...(unsentSound ?? describeSound()) } : null,
            hasNames: PURPOSES[settings.purpose].documentFormat !== 'plain',
            // Speech recognition may have stopped, and then what was said is only in the sound
            isEmpty: !settings.goesOn && editor.isUntouched() && !waitingTopics.length && paper.isEmpty() && !(upload && (hasGap || engine.hasStopped.value)),
            markdown,
            rest: [
                ...buffer.finalizedSegments.value.slice(isOpening ? 0 : writtenCount),
                ...(running?.text ? [{ speaker: live.value.speaker, text: running.text, startTime: running.start, endTime: Math.max(running.start, seconds()) }] : []),
            ].map(sectionOf),
        }
    }
    let latest = ''
    /** Text stores the document now and then. So its file says what the page has said at some moment before. */
    function remember(markdown) {
        if (markdown === latest) return
        latest = markdown
        const now = fingerprint(markdown)
        if (!known.includes(now)) known = [...known, now].slice(-KNOWN_STATES)
    }
    /** Something in the document may be unknown after an update of Text. Then at least what was said. */
    function writeForCopy(doc) {
        try {
            if (doc) return writeDocument(doc)
        } catch (err) {
            warn('Could not read the document for the copy in the browser', err)
        }
        return editor.getMarkdown(paper.getMarkdown())
    }
    const copy = useKeptRecording(readForCopy)
    /** Details of a sound the server could not get, see describeSound() */
    let unsentSound = null
    /** Something else has not arrived. The session does not need it any more, so whoever looks after interrupted recordings does it. */
    const isSoundUnsent = ref(false)
    const isTextThere = () => state.value === 'done' && !isTextUnsaved.value
    /** Also later, if the connection comes back after the end */
    function endCopy() {
        // One at a time: it may still arrive
        if (!isTextThere() || soundsUnderWay.value || !copy.isActive.value) return
        if (!unsentSound && !(settings?.keep !== 'text' && audioFailed.value)) return copy.forget()
        isSoundUnsent.value = copy.isKept.value
        copy.leave().then(onLeft)
    }
    watch([state, isTextUnsaved, soundsUnderWay], endCopy)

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
        const hasPromised = typeof improves === 'function' ? improves() : improves // before anything is waited for: this is what people have read
        if (options.goesOn) {
            await turns.catch(() => {}) // a new title, just entered
            if (isBusy.value) return
            // Never begin a new file instead
            if (!file.value || !editor.isEditorReady.value || editor.hasFailed.value) return
            // As it is now: with what belongs to the new part, its sound would replace the whole text
            copy.leave().then(onLeft)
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
        audioFailed.value = isSoundUnsent.value = false
        unsentSound = null
        isImproving = hasPromised
        isAgreed = false
        known = []
        wasInText = false
        textTries = 0
        latest = ''
        isTextIncomplete.value = hasNoWords.value = hasLostText.value = hasHeardVoice.value = false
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
        lostMicrophone.value = lostShare.value = null
        lastText = ''
        selections = []
        divide = createDivider()
        topicTimes = []
        waitingTopics = []
        unwrittenTopics.value = []
        endSentence()
        topic.value = null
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
                const inTime = (answer) => Promise.race([answer, new Promise(resolve => setTimeout(resolve, OBSTACLE_MS))])
                const obstacle = transcribes && await inTime(findObstacle(settings))
                if (obstacle) {
                    stage = 'engine'
                    throw new NoEngine(obstacle)
                }
                // Whisper or a language pack may have to be fetched first, which takes a while. The browser leads whoever shares a tab there, and nobody
                // would see that a click is missing here. So the question comes before that.
                sharesLater = transcribes && await inTime(loadsFirst({ language: settings.language, readsAlong: settings.purpose === Purpose.CAPTIONS }).catch(() => false)) === true
                if (!sharesLater) await capture.prepareDisplay()
            }
            let shareProblem = null
            /** Loading a language pack uses up the click, although it may be there already. Browsers often open the dialog all the same. */
            const share = async () => {
                try {
                    await capture.prepareDisplay()
                    // Cancelled meanwhile
                    if (state.value !== 'connecting') capture.discardPrepared()
                    sharesLater = false
                } catch (err) {
                    if (err?.name === 'InvalidStateError') return false
                    shareProblem = err
                }
                return true
            }
            if (transcribes) {
                stage = 'engine'
                buffer.startNewSegment(0)
                await engine.connect({
                    language: settings.language,
                    source: settings.source,
                    readsAlong: settings.purpose === Purpose.CAPTIONS,
                    getSound: capture.getStream,
                    // Nobody expects a question from a page out of sight
                    needsClick: async () => sharesLater && (document.hidden || !await share()),
                    onBuffer: handleInterim,
                    onSegments: handleSegments,
                    onDropped,
                    onConnectionLost: serverText.finish,
                    onReconnected: serverText.restart,
                })
            }
            if (sharesLater) {
                stage = 'share'
                if (shareProblem) throw shareProblem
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
            if (transcribes && settings.source !== 'microphone') engine.begin()
            began = new Date()
            // Not before: a language pack may have taken a while
            if (!settings.goesOn) title.value = defaultTitles(settings.purpose, began)[0]
            if (isImproving && writesDocument()) upload = startUpload()
            goesOnWith.value = upload ? 'text' : settings.keep === 'text' ? null : 'sound'
            state.value = 'recording'
            stage = 'document'
            if (writesDocument() || settings.keep !== 'text') copy.start()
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
            copy.forget()
            upload?.cancel()
            upload = null
            problem.value = { monitor: 'screen', window: 'window' }[err?.silentSurface] ?? (stage === 'share' && ['AbortError', 'NotReadableError'].includes(err?.name) ? 'share-failed' : null) ?? microphoneProblem ?? (stage === 'engine' ? err?.problem ?? stage : stage === 'document' && isWithoutAnswer(err) ? 'offline' : stage)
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
            const own = shown
            const mayLeave = async () => {
                if (own === shown && isAgreed) return true
                const may = await mayImprove()
                if (own === shown) may ? isAgreed = true : keepSoundHere()
                return may
            }
            // At once, not with the first piece: the page says what comes after the end
            mayLeave().catch(err => warn('Nobody knows yet whether the sound may leave this page', err))
            return startAudioUpload(capture.getStream(), copy.addSent, mayLeave)
        } catch (err) {
            warn('Could not keep the sound', err)
            return null
        }
    }

    /** Somebody has chosen “Only on this device” since the page was opened, or the service is gone */
    function keepSoundHere() {
        isImproving = false
        goesOnWith.value = settings.keep === 'text' ? null : 'sound'
        upload?.cancel()
        if (state.value !== 'finishing') upload = null // otherwise finish() comes to its end by itself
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
    function listTurns(corrections, nameOf) {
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
            .map(({ id, from, kind }) => ({ from, name: nameOf(editor.displayName({ speaker: id, speakerInfo: people.find(id) }), people.find(id).assignedUser?.id), kind }))
            .sort((a, b) => a.from - b.from)
        // Somebody may have said in the text who it really was
        return corrections.reduce((known, { from, until: next, name: given, userId }) => {
            const name = nameOf(given, userId)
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
        followTopic()
    }, 1000)
    // During the recording the end stores everything. Afterwards Text takes its time, and the page may be closed before.
    let watched = null
    watch(notes.notes, () => {
        const isLoaded = watched === notesOf.value
        watched = notesOf.value
        // What others have written their browser stores. Two at once, and Text refuses everything from then on (409, seen in Text 8).
        const isOurs = inDocument(takeOwnChange) !== false
        if (isLoaded && isOurs && notesOf.value !== null && !isBusy.value && !isReadonly.value) storeNews()
    })
    /** Whatever is on its way does not know of the latest entry yet */
    async function storeNews() {
        const own = shown
        await saving
        if (own === shown) await saveAgain(undefined, true)
    }
    /** Somebody has decided that this text counts, and not what somebody else has written into the file */
    async function keepThisText() {
        await saving
        await limited(editor.forceSave()).catch(err => warn('Could not replace the file', err))
        await saveAgain()
    }
    /**
     * The file may have an older state than the document: Text could not store it any more, and everybody has closed it. Then it
     * opens as if nothing had happened, and whoever reads the file somewhere else does not get the end.
     */
    async function storeWhatIsMissing() {
        const own = shown
        const isStill = () => own === shown && !saving && state.value === 'done' && !isTextAway.value
        try {
            // Only then it is known whether this user may change it
            await new Promise(resolve => setTimeout(resolve, OPENED_MS))
            await saving
            if (!editor.collisions || !isStill() || !editor.isChangeable()) return
            const found = await limited(files.look(file.value))
            if (!isStill() || typeof found?.content !== 'string' || isStored(found.content, editor.getWords())) return
            const before = editor.collisions.value
            await limited(editor.save({ isGentle: true }))
            // Only if Text refuses it. Otherwise it is stored now, or the file only writes something in another way.
            if (isStill() && editor.collisions.value !== before) await saveAgain()
        } catch (err) {
            warn('Could not look whether the file has everything', err)
        }
    }
    // Text stores by itself as well, and nobody would learn that it could not
    watch(editor.collisions ?? (() => 0), () => {
        if (!saving && state.value === 'done' && notesOf.value !== null && !isTextAway.value && !isReadonly.value) saveAgain()
    })

    /** The AI looks through the whole transcript. Only when somebody has pressed the button: before that it gets nothing. */
    function lookThrough() {
        notes.hear()
        const passages = notes.listSpoken()
        look.start(notesOf.value, { title: title.value, passages, entries: notes.notes.value, language: certainLanguage(passages.map(({ text }) => text).join('\n')) })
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
    function followName({ name: from, userId: before }, { name: to, assignedUser }) {
        const userId = assignedUser?.id ?? null
        if (!from || (from === to && before === userId)) return
        const isShared = (name) => people.speakers.value.filter(other => other.name === name && other.assignedUser?.id !== userId).length > 0
        if (from !== to && isShared(from)) return
        inDocument(renamePerson, from, to, { before, userId: isShared(to) ? null : userId })
        if (from === to) return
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
            await copy.settle()
            const isSafe = isWithoutAnswer(err) && copy.isKept.value
            const hasSaid = buffer.finalizedSegments.value.length > 0 || liveText.value !== ''
            // This user may not write there. A server with a fault may be right again in a moment.
            const isForbidden = err?.response?.status >= 400 && err.response.status < 500 && !hasSaid && Date.now() - beganAt < AT_ONCE_MS
            // Whoever wants to keep what they read along can try it again
            if (isRunning && !isSafe && (settings.keepCaptions || isForbidden)) throw err
            warn('The file could not be created', err)
            if (!isRunning) return // stop() goes on without it
            // The page has said that it records, and people begin to speak. So it goes on, and the file comes at the end.
            if (!isSafe) tellError(`${t('scribe', 'The transcript could not be created')}. ${t('scribe', 'The text is collected here and saved at the end.')}`)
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
        copy.start()
        try {
            await (opening = openDocument())
        } catch (err) {
            error('Could not store captions', err)
            settings.keepCaptions = false
            copy.forget()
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
        buffer.updateInterim(correct(text), exactly(), currentSpeaker('A'))
    }

    /** A person chosen by the user always wins over the detected voice. */
    function currentSpeaker(detected) {
        return people.selectedId.value ?? detected
    }

    function setSelected(id, isClick = false) {
        people.selectedId.value = id
        selections.push({ id, from: exactly(), isClick })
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
            return { id: run.id, words: run.words, text: runs.length > 1 ? run.words.map(word => word.text).join(' ') : text, start: from, end: i < runs.length - 1 ? Math.max(from, run.words.at(-1).end) : Math.max(from, end) }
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
                buffer.appendSegment({ ...segment, text: correct(segment.text), speaker: id }, exactly())
                // With full stops, Chrome may only finish the sentence before that one. Then the rest is still to come.
                const isBefore = segment.isSentence && buffer.activeSegment.value.text.split(/\s+/).length < underWay?.words
                if (underWay && !isBefore) endSentence(buffer.finalizeSentence)
                continue
            }
            // With times, nothing stands there twice. "Ja, mach ich. Ich habe …" is no repetition.
            const text = segment.words ? segment.text : dropRepeatedStart(lastText, segment.text)
            lastText = segment.text
            if (!text) continue
            for (const piece of dividePiece({ ...segment, text, start: segment.start + engineBegan, end: segment.end + engineBegan }).flatMap(piece => divideByTopic(piece))) {
                beginWith(piece.id)
                if (piece.startsTopic) buffer.finalizeBuffer()
                buffer.appendSegment({ ...segment, words: undefined, text: correct(piece.text), speaker: piece.id }, piece.end, piece.start)
            }
        }
        if (buffer.activeSegment.value.text.length > MAX_LIVE_CHARS) buffer.finalizeBuffer()
    }

    /**
     * Whisper delivers what was said before a topic together with what came after it. A sentence that has begun before belongs
     * above the heading.
     */
    function divideByTopic(piece, since = null) {
        const { id, words, start, end } = piece
        const active = buffer.activeSegment.value
        // A window may end in the middle of a sentence, and until the next one comes it is written already
        const last = active.text ? active : buffer.finalizedSegments.value.at(-1)
        const at = topicTimes.find(time => time > (since ?? Math.min(last?.startTime ?? start, start)) && time <= end)
        if (at === undefined) return [piece]
        const goesOn = since === null && last?.speaker === id && !endsSentence(last.text) && start - last.endTime < PAUSE_S
        const isBegin = (word, i) => word.start >= at && (i === 0 ? !goesOn : endsSentence(words[i - 1].text) || word.start - words[i - 1].end >= PAUSE_S)
        const i = words.findIndex(isBegin)
        // Whatever begins behind the topic would stand below it
        const before = Math.min(start, at - 0.01)
        if (i < 0) return [{ ...piece, start: before }]
        // Two of them may have begun in what Whisper delivers at once
        const divideRest = (rest) => divideByTopic(rest, at).map((own, n) => n ? own : { ...own, startsTopic: true })
        if (i === 0) return divideRest(piece)
        const part = (own, more) => ({ id, words: own, text: own.map(({ text }) => text).join(' '), ...more })
        return [part(words.slice(0, i), { start: before, end: Math.max(start, words[i - 1].end) }), ...divideRest(part(words.slice(i), { start: Math.max(at, words[i].start), end: Math.max(end, words[i].start) }))]
    }

    /** @param {Function} [end] see finalizeSentence() in useTranscriptBuffer; without it nobody waits any more */
    function endSentence(end = null) {
        clearTimeout(underWay?.timer)
        const { at, words } = underWay ?? {}
        underWay = null
        const { speaker, startTime } = buffer.activeSegment.value
        // Something else may have ended it in the meantime
        if (end && speaker && startTime < at) end(words, at)
    }

    /**
     * Somebody begins to enter a new topic. It begins now, however long they type: what is said from now on gets a section of its
     * own, so that the heading can stand above it.
     *
     * @returns {number} this second, for addTopic()
     */
    function beginTopic() {
        const at = Math.max(0, exactly() - ANNOUNCED_S)
        editor.divideAt(at)
        topicTimes.push(at)
        // A server hands over whole sentences with their times, and Whisper tells the time of each word, see divideByTopic()
        if (usesServer() || engine.activeProvider.value === Provider.TRANSFORMERS) return at
        endSentence()
        if (buffer.interimText.value) {
            const words = buffer.liveCaptionBuffer.value.text.split(/\s+/).length
            underWay = { at, words, timer: setTimeout(() => endSentence(buffer.finalizeBuffer), SENTENCE_MS) }
        } else buffer.finalizeBuffer()
        return at
    }

    /** @returns {(() => boolean)|null} see insertTopic() in useTextEditor */
    function addTopic(newTitle, at) {
        const takeBack = editor.insertTopic(at, newTitle)
        followTopic()
        return takeBack && (() => {
            const isDone = takeBack()
            followTopic()
            if (isDone && !isBusy.value) storeNews()
            return isDone
        })
    }
    /**
     * People say first what comes next, and then press the key. So a topic can begin a sentence earlier, and go back again.
     *
     * @returns {Promise<object|string>} see moveTopic() in useTextEditor
     */
    async function moveTopic(topic, direction) {
        const own = shown
        await editor.hearOthers()
        if (own !== shown) return REFUSED
        // What has just arrived may stand above it
        const place = topic.start === undefined ? topic : editor.getTopics().filter(other => other.own === topic.own && other.start === topic.start)
            .toSorted((a, b) => Math.abs(a.pos - topic.pos) - Math.abs(b.pos - topic.pos))[0]
        if (!place) return REFUSED
        const isOver = !isBusy.value
        const step = isOver || notes.canWrite() ? editor.moveTopic(place, direction, { isOver }) : REFUSED
        if (typeof step === 'string') return step
        if (isOver) return { ...step, takeBack: storedAtOnce(step.takeBack) }
        followTopic()
        return step
    }
    /** For whoever finishes while they type it: nobody can press Enter once more then. It is tried again until it stands in the text. */
    function keepTopic(newTitle, at) {
        waitingTopics.push({ title: newTitle.trim(), at })
        writeWaitingTopics()
    }
    function writeWaitingTopics() {
        waitingTopics = waitingTopics.filter(({ title, at }) => editor.insertTopic(at, title) === null)
        unwrittenTopics.value = waitingTopics.map(({ title }) => title)
    }
    /** Somebody may write a heading into the text themselves, or change one */
    function followTopic() {
        if (isBusy.value && editor.isEditorReady.value && settings?.purpose === Purpose.MEETING) {
            editor.noticeTopics(exactly())
            topic.value = editor.getLatestTopic()
        }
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
        buffer.startNewSegment(exactly())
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
        const { name: old = '', assignedUser: account = null } = people.find(id) ?? {}
        const before = { name: old, userId: account?.id ?? null }
        const accepted = people.rename(id, name, assignedUser)
        if (accepted) {
            editor.refreshSpeakers(people.speakers.value)
            followName(before, people.find(id))
        }
        return accepted
    }

    /** During the recording, a name for everything belongs to the voice. The text only has the name of it, and two people may have the same one. */
    function findVoices(key, only, clicked) {
        const isMeant = ({ name: own, assignedUser }) => [null, assignedUser?.id ?? null].some(id => personKey({ name: own, userId: id }) === key)
        const called = isBusy.value && !only ? people.speakers.value.filter(isMeant) : []
        if (new Set(called.map(({ assignedUser }) => assignedUser?.id)).size < 2) return { voices: called, isTheirs: () => true, isUnclear: false }
        const clickedVoice = clicked && called.find(({ id }) => id === editor.voiceOf(clicked))
        const voices = clickedVoice ? called.filter(({ assignedUser }) => assignedUser?.id === clickedVoice.assignedUser?.id) : []
        return { voices, isTheirs: section => voices.some(({ id }) => id === editor.voiceOf(section)), isUnclear: !clickedVoice }
    }
    /** How many sections a name for everything reaches from here */
    const countTheirs = (section) => editor.getSections().filter(({ key }) => key === section.key).filter(findVoices(section.key, null, section).isTheirs).length

    /**
     * Somebody says in the text who that was. If it counts everywhere, a voice keeps the name for all that it still says.
     *
     * @param {object|null} clicked the section somebody has clicked, if it counts everywhere
     * @returns {(() => boolean)|null} see namePerson() in useTextEditor
     */
    function namePerson(key, person, only = null, clicked = null) {
        const { name, userId } = person
        const { voices, isTheirs, isUnclear } = findVoices(key, only, clicked)
        if (isUnclear) return null
        if (!voices.length) {
            const before = editor.getSections()
            const isShared = listPeople().some(other => other.name === name && ![key, personKey(person)].includes(other.key))
            const takeBack = editor.namePerson(key, person, only, !isBusy.value, isShared)
            // The server may take this voice for somebody else, but it has been heard
            const chosen = takeBack && people.speakers.value.find(({ name: own, assignedUser }) => personKey({ name: own, userId: assignedUser?.id ?? null }) === personKey(person))
            if (chosen) chosen.hasText = true
            return storedAtOnce(takeBack && !only ? withNotes(takeBack, before, key, name) : takeBack)
        }
        const isNamed = voices.map(({ id }) => renameSpeaker(id, name, userId === null ? null : { id: userId, displayName: name })).every(Boolean)
        // … and what somebody has given to this person by hand
        for (const section of editor.getSections().filter(other => other.key === key && isTheirs(other))) editor.namePerson(key, person, section)
        // During the recording nobody can take it back: the text goes on growing
        return isNamed ? () => false : null
    }

    /** @returns {(() => boolean)|null} see changeTopic() in useTextEditor */
    const changeTopic = (...change) => storedAtOnce(editor.changeTopic(...change))
    /** @returns {Promise<{takeBack: () => boolean, start: number}|string>} see addTopicAt() in useTextEditor */
    async function addTopicAt(place, title) {
        const own = shown
        const added = await editor.addTopicAt(place, title)
        return typeof added === 'string' || own !== shown ? added : { ...added, takeBack: storedAtOnce(added.takeBack) }
    }

    /**
     * What people change after the end without typing, as an entry is: Text alone takes half a minute, and the page may be closed before.
     *
     * @param {(() => boolean)|null} takeBack null if nothing was changed
     */
    function storedAtOnce(takeBack) {
        if (!takeBack) return null
        const store = (isDone) => {
            if (isDone && !isBusy.value) storeNews()
            return isDone
        }
        store(true)
        return () => store(takeBack())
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
        copy.look()
    })

    /** What was recorded is kept. Nothing may listen any more either: the recognizer of the browser has a microphone of its own. */
    function onMicLost(isForbidden) {
        hasSoundGap = true
        lostMicrophone.value = { isForbidden, hearsCall: settings.source === 'both' && !lostShare.value }
        if (isDeaf.value) hearNothing()
    }

    /** No gap in the sound: whoever closes the tab at the end of a meeting has all of it */
    function onShareLost() {
        lostShare.value = { hearsMicrophone: settings.source === 'both' && !lostMicrophone.value }
        if (isDeaf.value) hearNothing()
    }

    function hearNothing() {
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
        stoppedAt = capture.exactSeconds()
        endSentence()
        const endedAt = new Date()
        state.value = 'finishing'
        let isSilent = false
        let isOnlySound = false
        let isBare = false // nothing but title and date
        upload?.stop() // before the stream ends
        // Whatever goes wrong with the sound, the text still has to be written, and everything let go
        const recording = new Promise(resolve => resolve(capture.stopCapture()))
        recording.catch(() => {}) // told below, if somebody wanted the sound
        // The sound gets the title of the text, but does not wait for it any longer than that. Whatever happens to the text, it is stored.
        const isCreated = limited(creating?.answer).catch(() => {})
        const storing = settings.keep !== 'text' && Promise.all([recording, isCreated]).then(([blob]) => {
            // The last piece comes behind the end
            copy.writePieces()
            return blob && storeSound(blob)
        }).catch((err) => {
            error('The recorder has failed at the end', err)
            audioFailed.value = true
        })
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
            isBare = isOnlySound && !settings.goesOn && editor.isUntouched() && !waitingTopics.length && paper.isEmpty() && !isNeeded()
            if (file.value || editor.hasFailed.value) {
                await writeNewSegments() // a pass already running
                await writeNewSegments() // what that pass did not see
                if (hasNotes.value) notes.close({ readsRest: true })
                if (settings.goesOn && !buffer.finalizedSegments.value.length && !isOnlySound) {
                    // Nothing was said, so the text stays as it was
                    upload?.cancel()
                    upload = null
                } else if (!settings.goesOn && editor.isUntouched() && !waitingTopics.length && paper.isEmpty() && !isNeeded() && !isOnlySound) {
                    leaveNotes()
                    const [empty, remove] = [file.value, editor.hasFailed.value ? files.discard : files.remove]
                    editor.destroyEditor()
                    file.value = null
                    isSilent = true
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
        linkText()
        release()
        hasNoWords.value = (isSilent || (!upload && !settings.goesOn && file.value !== null && !buffer.finalizedSegments.value.length && (editor.hasFailed.value || !editor.isEdited()))) && writesDocument() && !isTextIncomplete.value
        if (upload && file.value) {
            hasSoundGap ||= upload.hasEndedEarly()
            // Before 'done': from then on any change is an edit by the user
            const details = describeSound(isOnlySound)
            // What this device keeps can wait. Otherwise it is lost if this fails.
            const isTaken = await upload.finish(details, { isAllThereIs: isOnlySound && !copy.isKept.value })
            if (!isTaken && isImproving) unsentSound = { ...details, duration: upload.duration() }
            hasLostText.value = isOnlySound && !isTaken && !(unsentSound && copy.isKept.value)
            // There will be no text, and an empty transcript helps nobody. Unless somebody has written something meanwhile.
            // Not if the server may still work on it: then the text needs this file
            if (hasLostText.value && !upload.isUnclear?.() && isBare && !isChanged() && paper.isEmpty() && !isNeeded()) {
                leaveNotes()
                const [empty, remove] = [file.value, editor.hasFailed.value ? files.discard : files.remove]
                editor.destroyEditor()
                file.value = null
                await limited(remove(empty)).catch(err => warn('Could not remove an empty transcript', err))
            }
        } else {
            // Its file could not be created, so it comes together with the text
            if (upload && isImproving && isTextUnsaved.value) unsentSound = { ...describeSound(isOnlySound), duration: upload.duration() }
            upload?.cancel()
            hasLostText.value = isOnlySound && !(unsentSound && copy.isKept.value)
        }
        upload = null
        state.value = 'done'
    }

    /** All the server needs to know about this recording, for the more accurate text */
    function describeSound(isOnlySound = false) {
        const corrections = editor.listCorrections()
        const accounts = [
            ...people.speakers.value
                .filter(({ assignedUser }) => assignedUser)
                .map(speaker => [editor.displayName({ speakerInfo: speaker }), speaker.assignedUser.id]),
            ...corrections.filter(({ userId }) => userId !== null).map(({ name, userId }) => [name, userId]),
        ]
        // Two accounts with the very same name would become one person there. Only then the server gets to know who is who.
        const namesakes = accounts.filter(([name, userId]) => accounts.some(([other, id]) => other === name && id !== userId))
        const nameOf = (name, userId) => namesakes.some(([other, id]) => other === name && id === userId) ? `${name} (${userId})` : name
        return {
            fileId: file.value?.fileId ?? null,
            turns: listTurns(corrections, nameOf),
            accounts: Object.fromEntries(accounts.map(([name, userId]) => [nameOf(name, userId), userId])),
            ...(namesakes.length && { labels: Object.fromEntries(namesakes.map(([name, userId]) => [nameOf(name, userId), name])) }),
            // Also those who have said nothing: nobody else knows that there are two Annas
            people: editor.listParticipants(people.speakers.value).map(({ name }) => name),
            live: buffer.finalizedSegments.value.map(({ startTime, endTime, text }) => ({ start: startTime, end: endTime, text })),
            hasHeadings: PURPOSES[settings.purpose].documentFormat !== 'plain',
            // Nothing of this part stands in a dictation that goes on. As its whole text (`tail` 0) the server would replace what was dictated before.
            isEdited: (settings.goesOn && isOnlySound) || editor.isEdited(),
            tail: editor.countPart(),
            language: settings.language.slice(0, 2),
        }
    }

    /** Ends when it is stored, or when nothing has moved for a while. It may still arrive then. */
    async function storeSound(recording) {
        const own = settings
        const tell = (sound) => { if (own === settings) [audioFile.value, audioFailed.value] = [sound, sound === null] }
        let movedAt = Date.now()
        let isOver = false
        soundsUnderWay.value++
        const work = withIndex(recording).then(sound => files.createAudio(wantedTitles(), sound, () => { movedAt = Date.now() })).catch((err) => {
            error('Could not store the recording', err)
            return null
        }).then((sound) => {
            isOver = true
            soundsUnderWay.value--
            tell(sound)
            own.soundId = sound?.fileId
            linkSound(own)
        })
        for (let rest = ANSWER_MS; !isOver && rest > 0; rest = movedAt + ANSWER_MS - Date.now()) await limited(work, rest).catch(() => {})
        if (!isOver) tell(null)
    }

    /**
     * The sound of a recording belongs to its transcript. It may arrive when something else is shown already, and the text may
     * get another file, so this is called whenever one of both is known. If it fails, the name and the time still tell it.
     */
    function linkSound(own) {
        const { fileId, soundId, linkedTo } = own
        if (!fileId || !soundId || linkedTo === fileId) return
        own.linkedTo = fileId
        files.linkSound(fileId, soundId).catch(err => warn('Could not remember which sound belongs to a transcript', err)).then(() => {
            // It may arrive when another transcript is open already, and somebody may be listening there
            if (file.value?.fileId === fileId) soundsLinked.value++
        })
    }
    function linkText() {
        if (!settings || !file.value) return
        settings.fileId = file.value.fileId
        linkSound(settings)
    }

    /** @returns {Promise<boolean>} see storeDocument(); says nothing if something else is shown by then */
    async function store(pauses, isCalm = false) {
        const own = shown
        const isShown = () => own === shown
        const { isThere, isCollision = false, found, now } = await storeDocument({ editor, files, getFile: () => file.value, isShown, getBefore: () => stored?.text, isCalm, pauses })
        if (isShown()) isChangedElsewhere.value = isCollision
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
        // With another title or once it is closed, nobody would try it any more
        writeWaitingTopics()
        if (waitingTopics.length) return false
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
    async function keepText(pauses, isCalm) {
        const own = shown
        writeWaitingTopics()
        if (!editor.hasFailed.value) {
            const isThere = await store(pauses, isCalm)
            if (own !== shown) return
            isTextUnsaved.value = !isThere || waitingTopics.length > 0
            if (isThere) editor.settle({ ...SETTLE_LATER, isWanted: () => own === shown })
            // It stands on the page, with everything people have changed. Text goes on trying, and so can they.
            if (isThere || readDocument()) return
            paper.begin(notes.notes.value)
            editor.collectOnly()
            writeWaitingTopics()
        }
        try {
            const kept = await limited(completeFile({ ...file.value, title: wantedTitles() }, editor.getMarkdown(paper.getMarkdown()), files, { known, wasInText, textTries }, (change) => { textTries = change.textTries ?? textTries }))
            if (own !== shown) return
            if (file.value && kept.fileId !== file.value.fileId) {
                const [first, name] = [file.value, title.value]
                files.hasShares(first).then(isShared => tellNews(secondText(name, kept.title, isShared), SECOND_MS))
            }
            title.value = kept.title
            file.value = { ...kept, path: file.value?.path }
            follow(kept)
            if (state.value === 'done') linkText()
            isTextUnsaved.value = false
        } catch (err) {
            if (own !== shown) return
            error('Could not store the transcript', err)
            isTextUnsaved.value = true
        }
    }
    /** The session has ended. Text cannot store anything until somebody signs in again, and must not do it afterwards, see letGo(). */
    function letGoOfDocument() {
        if (!isBusy.value || editor.hasFailed.value || !readDocument()) return
        paper.begin(notes.notes.value)
        wasInText = true
        editor.letGo()
        writeWaitingTopics()
    }
    /** One try at a time, whoever asks for it */
    function saveAgain(pauses, isCalm = false) {
        if (saving) return saving
        const own = saving = keepText(pauses, isCalm).finally(() => { if (saving === own) saving = null })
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
    const isUsed = (what) => editor.isInUse() || Boolean(notes.waitingFor.value && !notes.waitingFor.value.hasStayed) || isOccupied(isTextComing.value ? 'text' : what)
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
        title.value = fullTitle(editor.getTitle()?.title, title.value)
        const hasNames = editor.getSections().length > 0 || Boolean(editor.inDocument(hasOverview))
        isDictation.value = editor.isChangeable() && !hasNames
        if (hasNames) {
            openNotes(true)
            await showFound()
        }
        if (own === shown) storeWhatIsMissing()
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
                await notes.settled(MOVING_MS)
                const isThere = await storeAll()
                // Closed already, or it gets the more accurate text or another name, and is still to be closed
                if (own !== shown) return isBusy.value || file.value?.fileId !== fileId ? true : close()
                isTextUnsaved.value = !isThere
            }
            // It is on this device, and Scribe brings it to its file as soon as it can
            if (isTextUnsaved.value && copy.isKept.value) copy.leave().then(onLeft)
            else if (isTextUnsaved.value) return false
        }
        // The sound may still be on its way, and then nobody here looks after it any more
        soundsUnderWay.value && !isSure ? copy.leave() : copy.forget()
        leaveNotes()
        editor.destroyEditor()
        buffer.clearAll()
        settings = null
        file.value = null
        audioFile.value = null
        isChangedElsewhere.value = isTextIncomplete.value = isTextUnsaved.value = isTextAway.value = hasNoWords.value = hasLostText.value = false
        waitingTopics = []
        unwrittenTopics.value = []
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
        state, problem, purpose, title, file, audioFile, audioFailed, soundsLinked, soundsUnderWay, isBusy, isTooQuiet, hearing, level,
        /** What this device has kept is on the server now. @returns {boolean} whether it belongs to what is shown */
        hasArrived(fileId) {
            if (!isSoundUnsent.value || (file.value?.fileId ?? null) !== fileId) return false
            isSoundUnsent.value = audioFailed.value = false
            return true
        },
        isKept: copy.isKept, isSoundUnsent, isServerAway, isOverloaded, isTextIncomplete, hasNoWords, hasHeardVoice, hasLostText, isTextUnsaved, isChangedElsewhere, keepThisText, isTextAway, isDictation, meter,
        step: engine.connectStep, other: engine.other, isTitleComing, isTextComing, isWaitingForUser, hasStopped: engine.hasStopped, goesOnWith, lacksCall, lostMicrophone, lostShare, hasNoSound: capture.hasNoSound,
        time: capture.formattedTime, heardAt,
        speakers: people.speakers,
        selectedSpeakerId: people.selectedId,
        detectsSpeakers, hasLostVoices, liveText, calmText, isNewSentence, liveSpeaker, spokenSegments, saidBy,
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
        getText: ({ isForMinutes = false } = {}) => (isForMinutes && editor.inDocument(textForMinutes)) || editor.getContent(paper.getText(), { hasTopics: !isForMinutes }),
        /** The document did not open: there is only the text, and nobody can change it here */
        hasOnlyText: editor.hasFailed,
        collectedText: editor.collectedText,
        saveAgain: () => saveAgain(),
        letGoOfDocument,
        /** Without a connection, the copy on this device can be opened without the server */
        setOffline: copy.setOffline,
        /** Everything so far is written on this device */
        settleCopy: copy.settle,
        isEditorReady: editor.isEditorReady,
        getSections: editor.getSections,
        countTheirs,
        getCurrentSection: editor.getCurrentSection,
        getCuts: editor.getCuts,
        getMention: editor.getMention,
        countPlaces: editor.countPlaces,
        showNextPlace: editor.showNextPlace,
        forgetMention: pos => storedAtOnce(editor.forgetMention(pos)),
        getSectionElement: editor.getSectionElement,
        focusText: editor.focusText,
        placeCursor: editor.placeCursor,
        namePerson,
        topic, beginTopic, addTopic, moveTopic, keepTopic, unwrittenTopics,
        getTitle: editor.getTitle,
        keepOutOfTitle: editor.keepOutOfTitle,
        getTopics: editor.getTopics,
        getTopicChoices: editor.getTopicChoices,
        changeTopic,
        getTopicPlace: editor.getTopicPlace,
        getTopicReach: editor.getTopicReach,
        getTopicAtCursor: editor.getTopicAtCursor,
        toTopic: editor.toTopic,
        toSpoken: editor.toSpoken,
        getPlaceRect: editor.getPlaceRect,
        addTopicAt,
        getSelectedWord: editor.getSelectedWord,
        countWord: editor.countSpoken,
        correctWord: editor.correctWord,
    }
}
