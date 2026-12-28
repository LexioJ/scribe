import { ref, shallowRef, computed, watch, onScopeDispose } from 'vue'
import { useTranscriptionEngine, ConnectionState, Provider } from './useTranscriptionEngine.js'
import { useAudioCapture } from './useAudioCapture.js'
import { startAudioUpload } from './useAudioUpload.js'
import { useSpeakers } from './useSpeakers.js'
import { useTextEditor } from './useTextEditor.js'
import { useTranscriptBuffer } from './useTranscriptBuffer.js'
import { useHearing } from './useHearing.js'
import { useLevelHint } from './useLevelHint.js'
import { useMicMeter } from './useMicMeter.js'
import { dropRepeatedStart } from '../utils/sections.js'
import { createCorrection } from '../utils/words.js'
import { Purpose, PURPOSES, defaultTitle } from '../utils/purposes.js'
import { createServerText } from '../utils/serverText.js'
import { soundToKeep } from '../utils/startChoice.js'
import { personKey } from '../utils/transcriptDocument.js'
import { isStored } from '../utils/transcriptText.js'
import { ANSWER_MS, limited } from '../utils/limited.js'
import { debug, warn, error } from '../utils/logger.js'

// Continuous speech is written to the document in portions of this size, so
// the transcript keeps growing even if nobody pauses
const MAX_LIVE_CHARS = 300

// The server is often back before anybody could read a warning, and nothing is lost
const WARN_AFTER_MS = 3000

// People click a little after somebody has begun to speak
const REACTION_S = 0.7

/** Text may be connecting again when the recording ends */
const SAVE_AGAIN_MS = [0, 1000, 2000]
/** As long as something is not stored, look again after this time, and then always after twice as long: many may wait for the same server */
const LOOK_AGAIN_MS = 15_000
const LOOK_SELDOM_MS = 5 * 60_000
/** A server that says so soon that there can be no file is told at once, if nobody has said anything yet. Later nothing may get lost. */
const AT_ONCE_MS = 5000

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
 */
export function useSession({ user, files, improves = false, getWords = () => [] }) {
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
    /** What was said stands only on this page: it could not be stored */
    const isTextUnsaved = ref(false)
    /** The Text app locks an open file. While it is renamed or replaced, the page has no text. */
    const isTextAway = ref(false)

    /** Text without names and times that this user may change, so that more can be dictated. null: not known yet */
    const isDictation = ref(null)

    const isRecording = computed(() => state.value === 'recording')
    const meter = useMicMeter(isRecording)
    const capture = useAudioCapture({ onMicSound: meter.hear })
    const soundFormat = (provider) => provider === Provider.TRANSFORMERS ? 'transformers' : 'whisperlivekit'
    const engine = useTranscriptionEngine({ onProviderChange: takeOver })
    const people = useSpeakers()
    const editor = useTextEditor()
    const buffer = useTranscriptBuffer()
    let correct = createCorrection()

    const isBusy = computed(() => ['connecting', 'recording', 'paused', 'finishing'].includes(state.value))
    const level = computed(() => Math.max(capture.micLevel.value, capture.screenLevel.value))
    const { isTooQuiet } = useLevelHint(level, isRecording)
    const serverLive = shallowRef({ speaker: null, text: '' })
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
    watch(() => engine.connectionState.value === ConnectionState.RECONNECTING && state.value !== 'paused', (isAway, before, onCleanup) => {
        isServerAway.value = false
        const timer = isAway && setTimeout(() => { isServerAway.value = true }, WARN_AFTER_MS)
        onCleanup(() => clearTimeout(timer))
    })

    // The capture timer resets when capturing stops, but late results still
    // need the real time
    let stoppedAt = null
    const seconds = () => stoppedAt ?? capture.elapsedSeconds.value

    let settings = null
    let writtenCount = 0
    let writing = null
    let lastHandled = null // The engines keep only their latest segments
    let engineBegan = 0 // Whisper in the browser counts from its first sound
    let voicesUntil = 0 // up to here the engine told who was speaking, afterwards the user
    let hasGap = false // nobody listened for a while
    let lastText = ''
    let selections = [] // [{ id, from }]: who was selected since when
    let container = null
    let upload = null // sound for the more accurate text
    let opening = null // the document, which may take a while
    /** What is shown right now. After every wait, look whether it is still the same: an answer that comes later belongs to something else. */
    let shown = {}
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
        correct = createCorrection(getWords())
        purpose.value = settings.purpose
        if (!settings.goesOn) title.value = defaultTitle(settings.purpose)
        isDictation.value = settings.purpose === Purpose.DICTATION
        state.value = 'connecting'
        problem.value = null
        audioFailed.value = false
        isTextIncomplete.value = isTextUnsaved.value = false
        stoppedAt = null
        writtenCount = 0
        lastHandled = opening = creating = null
        engineBegan = 0
        voicesUntil = 0
        hasGap = false
        lastText = ''
        selections = []
        container = settings.container
        people.reset()

        const transcribes = settings.keep !== 'audio'
        let stage = 'share'
        try {
            if (settings.source !== 'microphone') await capture.prepareDisplay()
            if (transcribes) {
                stage = 'engine'
                buffer.startNewSegment(0)
                await engine.connect({
                    language: settings.language,
                    source: settings.source,
                    onBuffer: handleInterim,
                    onSegments: handleSegments,
                    onConnectionLost: serverText.finish,
                    onReconnected: serverText.restart,
                })
            }
            if (!detectsSpeakers.value) {
                setSelected(people.add({ user: { id: user.uid, displayName: user.displayName } }).id)
            }
            stage = 'microphone'
            await capture.startCapture(
                settings.source,
                transcribes ? engine.sendAudio : null,
                { text: 'transcribe', 'text-audio': 'both', audio: 'store-audio' }[settings.keep],
                soundFormat(engine.activeProvider.value),
            )
            if (improves && writesDocument()) upload = startUpload()
            state.value = 'recording'
            stage = 'document'
            if (writesDocument()) await (opening = openDocument())
        } catch (err) {
            error(`Could not start (${stage})`, err)
            const isDenied = err?.name === 'NotAllowedError' || /not-allowed/.test(err?.message)
            upload?.cancel()
            upload = null
            problem.value = stage === 'engine' && isDenied ? 'microphone' : stage
            release()
            state.value = 'failed'
        }
    }

    /** Another engine goes on in the middle of a recording, e.g. because the server is gone */
    async function takeOver(from) {
        if (!capture.isRecording.value) return
        hasGap = true
        engineBegan = seconds()
        if (from === Provider.WHISPERLIVEKIT) voicesUntil = engineBegan
        if (!detectsSpeakers.value && people.selectedId.value === null) {
            const latest = people.find(buffer.finalizedSegments.value.at(-1)?.speaker)
            setSelected((latest ?? people.add({ user: { id: user.uid, displayName: user.displayName } })).id)
        }
        await capture.changeFormat(soundFormat(engine.activeProvider.value))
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

    /** Who was speaking from when on, with the names as shown in the document */
    function listTurns() {
        const spoken = buffer.finalizedSegments.value.map(({ speaker, startTime }) => ({ id: speaker, from: startTime }))
        const turns = detectsSpeakers.value
            ? spoken
            : [
                ...spoken.filter(({ from }) => from < voicesUntil),
                ...selections.map(({ id, from }) => ({ id, from: Math.max(from, voicesUntil) })),
            ]
        const recognized = turns
            .filter(({ id }) => id !== null && people.find(id))
            .map(({ id, from }) => ({ from, name: editor.displayName({ speaker: id, speakerInfo: people.find(id) }) }))
        // Somebody may have said in the text who it really was
        return editor.listCorrections().reduce((known, { from, until, name }) => {
            const isOther = turn => turn.from < from || (until !== null && turn.from >= until)
            const after = until === null ? undefined : known.findLast(turn => turn.from <= until)
            return [...known.filter(isOther), { from, name }, ...(after ? [{ from: until, name: after.name }] : [])].sort((a, b) => a.from - b.from)
        }, recognized)
    }

    const ownTimer = setInterval(() => mayStore(), 1000)

    async function openDocument() {
        if (settings.goesOn) {
            editor.beginPart()
            return writeNewSegments()
        }
        const { documentFormat } = PURPOSES[settings.purpose]
        editor.begin({ container: settings.container, title: title.value, documentFormat })
        const beganAt = Date.now()
        const own = creating = { answer: files.create(title.value), isTooLate: false }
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
        })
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

    const usesServer = () => engine.activeProvider.value === Provider.WHISPERLIVEKIT
    /** Reading along is for people who are hard of hearing */
    const hearing = useHearing({ level, words: [liveText, spokenSegments], isActive: computed(() => isRecording.value && purpose.value === Purpose.CAPTIONS) })
    const serverText = createServerText({
        now: () => seconds() - engine.transcriptionLag.value,
        delay: () => engine.transcriptionLag.value,
        chosenPerson: at => selections.findLast(({ from }) => from <= at + REACTION_S)?.id ?? null,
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

    function setSelected(id) {
        people.selectedId.value = id
        selections.push({ id, from: seconds() })
    }

    /** Transformers.js reports speech many seconds later, so look back. */
    function selectedAt(time) {
        return selections.findLast(selection => selection.from <= time)?.id ?? selections[0]?.id
    }

    function handleSegments(segments) {
        // WhisperLiveKit sends everything said so far, all others only ever append
        if (usesServer()) return serverText.read(segments)
        const isDelayed = engine.activeProvider.value === Provider.TRANSFORMERS
        const incoming = segments.slice(segments.lastIndexOf(lastHandled) + 1)
            .map(segment => segment.text ? { ...segment, text: correct(segment.text) } : segment)
        lastHandled = segments.at(-1) ?? lastHandled

        for (const segment of incoming) {
            const [start, end] = [segment.start + engineBegan, segment.end + engineBegan]
            const id = isDelayed
                ? selectedAt((start + end) / 2)
                : currentSpeaker(segment.speaker ?? 'A')
            const active = buffer.activeSegment.value.speaker
            if (active && active !== id) buffer.finalizeBuffer()
            people.add({ id })
            if (isDelayed) {
                const text = dropRepeatedStart(lastText, segment.text)
                lastText = segment.text
                if (text) buffer.appendSegment({ ...segment, text, speaker: id }, end, start)
            } else {
                buffer.appendSegment({ ...segment, speaker: id }, seconds())
            }
        }
        if (buffer.activeSegment.value.text.length > MAX_LIVE_CHARS) buffer.finalizeBuffer()
    }

    /** Attribute what is said from now on to this person. */
    function selectSpeaker(id) {
        if (!people.find(id)) return
        if (people.selectedId.value === id) {
            // With automatic detection a second click hands control back
            if (detectsSpeakers.value) setSelected(null)
            return
        }
        buffer.finalizeBuffer()
        buffer.clearBuffer()
        buffer.startNewSegment(seconds())
        setSelected(id)
        people.find(id).isExpected = false
    }

    /** Before anybody has heard them, or in the middle of the recording */
    const addSpeaker = (person) => people.add({ ...person, isExpected: detectsSpeakers.value })

    function renameSpeaker(id, name, assignedUser = null) {
        const accepted = people.rename(id, name, assignedUser)
        if (accepted) editor.refreshSpeakers(people.speakers.value)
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
            const takeBack = editor.namePerson(key, person, only)
            // The server may take this voice for somebody else, but it has been heard
            const chosen = takeBack && people.speakers.value.find(({ name: own, assignedUser }) => personKey({ name: own, userId: assignedUser?.id ?? null }) === personKey(person))
            if (chosen) chosen.hasText = true
            return takeBack
        }
        const isNamed = voices.map(({ id }) => renameSpeaker(id, name, userId === null ? null : { id: userId, displayName: name })).every(Boolean)
        // … and what somebody has given to this person by hand
        for (const section of editor.getSections().filter(other => other.key === key)) editor.namePerson(key, person, section)
        // During the recording nobody can take it back: the text goes on growing
        return isNamed ? () => false : null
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

    function pause() {
        if (state.value !== 'recording') return
        buffer.finalizeBuffer()
        capture.pauseCapture()
        engine.pause()
        upload?.pause()
        state.value = 'paused'
    }

    function resume() {
        if (state.value !== 'paused') return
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
        upload?.stop() // before the stream ends
        const recording = capture.stopCapture()
        // The sound gets the title of the text, but does not wait for it any longer than that. Whatever happens to the text, it is stored.
        const isCreated = limited(creating?.answer).catch(() => {})
        const storing = settings.keep !== 'text' && recording && isCreated.then(() => storeSound(recording))
        try {
            if (settings.keep !== 'audio') {
                const isComplete = await engine.finish().catch((err) => {
                    // What is there already must be stored all the same
                    warn('The last words may be missing', err)
                    return false
                })
                isTextIncomplete.value = !isComplete || hasGap
                serverText.finish()
                buffer.finalizeBuffer()
            }
            // Somebody may be faster than the document. Without it, there would seem to be no text.
            await isCreated
            if (creating && !file.value) {
                creating.isTooLate = true
                editor.collectOnly()
            }
            // Opening the document has a limit of its own
            else await opening?.catch(() => {})
            if (file.value || editor.hasFailed.value) {
                await writeNewSegments() // a pass already running
                await writeNewSegments() // what that pass did not see
                if (settings.goesOn && !buffer.finalizedSegments.value.length) {
                    // Nothing was said, so the text stays as it was
                    upload?.cancel()
                    upload = null
                } else if (!settings.goesOn && editor.isUntouched()) {
                    const [empty, remove] = [file.value, editor.hasFailed.value ? files.discard : files.remove]
                    editor.destroyEditor()
                    file.value = null
                    if (empty) await limited(remove(empty))
                } else {
                    editor.showAvatars(people.speakers.value)
                    editor.markEnd(endedAt)
                    await keepText()
                }
            }
        } catch (err) {
            warn('Could not finish cleanly', err)
        }
        await storing
        release()
        if (upload && file.value) {
            // Before 'done': from then on any change is an edit by the user
            await upload.finish({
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
                isEdited: !editor.hasFailed.value && editor.isEdited(),
                tail: editor.countPart(),
                language: settings.language.slice(0, 2),
            })
        } else {
            upload?.cancel()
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
        const work = files.createAudio(title.value, recording, () => { movedAt = Date.now() }).catch((err) => {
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

    /**
     * Let Text store the document, and look into the file whether everything is there: that alone counts, because without a
     * connection, or if somebody else has changed the file, Text says nothing.
     *
     * @param {number[]} pauses before each try
     * @returns {Promise<boolean>} says nothing if something else is shown by then
     */
    async function store(pauses = SAVE_AGAIN_MS) {
        const own = shown
        const until = Date.now() + ANSWER_MS
        for (const pause of pauses) {
            if (Date.now() >= until) break
            if (pause) await new Promise(resolve => setTimeout(resolve, pause))
            if (own !== shown) return true // This one was closed meanwhile, see close()
            try {
                const now = { doc: readDocument(), text: editor.getWords() }
                const found = await limited(editor.save().catch(err => warn('Text could not store the transcript', err)).then(() => files.look(file.value)))
                if (own !== shown) return true
                // If nobody can look, say nothing about it
                if (found && (found.content === null || isStored(found.content, now.text, stored?.text))) {
                    stored = now
                    follow(found)
                    return true
                }
            } catch (err) {
                warn('Could not look whether the transcript is stored', err)
            }
        }
        return false
    }
    /** Somebody may have moved the file, or given it another name in Files */
    function follow({ path }) {
        const nameOf = (place) => place.split('/').pop()
        const before = file.value.path
        if (before && nameOf(before) !== nameOf(path)) title.value = nameOf(path).replace(/\.md$/i, '')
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
            // It stands on the page, with everything people have changed. Text goes on trying, and so can they.
            if (isThere || readDocument()) return
            editor.collectOnly()
        }
        try {
            const kept = await limited(files.keep({ ...file.value, title: title.value }, editor.getMarkdown()))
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
    // The connection may come back, and then Text stores everything by itself. Not while nobody sees the page.
    watch(() => isTextUnsaved.value && state.value === 'done', (isWaiting, before, onCleanup) => {
        if (!isWaiting) return
        let timer = null
        let pause = LOOK_AGAIN_MS
        let isOver = false
        const goOn = () => {
            clearTimeout(timer)
            if (isOver || document.hidden) return
            timer = setTimeout(async () => {
                pause = Math.min(pause * 2, LOOK_SELDOM_MS)
                if (!isTextAway.value) await saveAgain([0])
                goOn()
            }, pause)
        }
        const comeBack = () => {
            pause = LOOK_AGAIN_MS
            goOn()
        }
        document.addEventListener('visibilitychange', comeBack)
        onCleanup(() => {
            isOver = true
            clearTimeout(timer)
            document.removeEventListener('visibilitychange', comeBack)
        })
        goOn()
    })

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

    /** @returns {Promise<boolean>} whether it has the new title and is still shown. Nobody loses a title by going on at once, see close(). */
    function rename(newTitle) {
        const fileId = file.value?.fileId
        titles++
        return inTurn(async () => {
            let isRenamed = false
            try {
                isRenamed = file.value?.fileId === fileId && await bringTitle(newTitle.trim())
            } finally {
                titles--
            }
            if (!isRenamed || (leaving && !titles)) return false
            const own = shown
            await showAgain()
            return own === shown
        })
    }
    async function bringTitle(wanted) {
        const before = title.value
        if (!wanted || !file.value || wanted === before) return false
        // Whoever may only read it can still give the file another name
        if (mayStore()) {
            editor.setTitle(wanted)
            if (!await store()) {
                // Closing it now would lose something
                editor.setTitle(before)
                isTextUnsaved.value = true
                throw new Error('The transcript could not be stored')
            }
            isTextUnsaved.value = false
        }
        showOther()
        isTextAway.value = true
        editor.destroyEditor()
        try {
            const renamed = await limited(files.rename(file.value, wanted))
            file.value = { ...file.value, ...renamed }
            title.value = wanted
            return true
        } catch (err) {
            await showAgain()
            if (mayStore()) editor.setTitle(before)
            throw err
        }
    }

    /**
     * Let the server put the more accurate text into the open transcript.
     *
     * @param {() => Promise<{isReplaced: boolean}>} change
     */
    function replaceText(change) {
        const { fileId } = file.value
        return inTurn(() => {
            if (file.value?.fileId !== fileId || isBusy.value) throw new Error('Something else is shown')
            return bringText(change)
        })
    }
    async function bringText(change) {
        const before = shown
        const stay = () => { if (before !== shown) throw new Error('Something else is shown') }
        if (editor.hasFailed.value) {
            await saving // Otherwise that finds the new text, and makes a second file
            stay()
            // It would not open now either, and what was recognized during the recording stays on the page
            const answer = await files.whenUnlocked(change)
            if (answer.data?.isReplaced && before === shown) isTextUnsaved.value = false
            return answer
        }
        const isThere = !isChanged() || await store()
        stay()
        if (!isThere) {
            isTextUnsaved.value = true
            throw new Error('The transcript could not be stored')
        }
        const own = showOther()
        isTextAway.value = true
        editor.destroyEditor()
        try {
            return await files.whenUnlocked(change)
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
        isDictation.value = editor.isChangeable() && !editor.getSections().length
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
            if (!editor.hasFailed.value && (isTextUnsaved.value || isChanged())) {
                const own = shown
                const isThere = await store()
                // Closed already, or it gets the more accurate text or another name, and is still to be closed
                if (own !== shown) return isBusy.value || file.value?.fileId !== fileId ? true : close()
                isTextUnsaved.value = !isThere
            }
            if (isTextUnsaved.value) return false
        }
        editor.destroyEditor()
        buffer.clearAll()
        settings = null
        file.value = null
        audioFile.value = null
        isTextIncomplete.value = isTextUnsaved.value = isTextAway.value = false
        problem.value = null
        showOther()
        stored = null
        isOwn = false
        state.value = 'idle'
        return true
    }

    onScopeDispose(() => {
        debug('Session disposed')
        clearInterval(ownTimer)
        upload?.cancel()
        release()
    })

    return {
        state, problem, purpose, title, file, audioFile, audioFailed, soundsUnderWay, isBusy, isTooQuiet, hearing, level,
        isServerAway, isTextIncomplete, isTextUnsaved, isTextAway, isDictation, meter,
        step: engine.connectStep,
        time: capture.formattedTime,
        speakers: people.speakers,
        selectedSpeakerId: people.selectedId,
        detectsSpeakers, liveText, liveSpeaker, spokenSegments, saidBy,
        start, pause, resume, stop, open, close, giveUp, rename, replaceText, keepCaptions,
        selectSpeaker, renameSpeaker,
        addSpeaker,
        getText: editor.getContent,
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
