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
import { personKey } from '../utils/transcriptDocument.js'
import { debug, warn, error } from '../utils/logger.js'

// Continuous speech is written to the document in portions of this size, so
// the transcript keeps growing even if nobody pauses
const MAX_LIVE_CHARS = 300

// The server is often back before anybody could read a warning, and nothing is lost
const WARN_AFTER_MS = 3000

// People click a little after somebody has begun to speak
const REACTION_S = 0.7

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
    const isTextIncomplete = ref(false)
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
            // Never begin a new file instead
            if (!file.value || !editor.isEditorReady.value) return
            buffer.clearAll()
            audioFile.value = null
        } else {
            await close()
        }
        settings = { keepCaptions: false, goesOn: false, ...options }
        correct = createCorrection(getWords())
        purpose.value = settings.purpose
        if (!settings.goesOn) title.value = defaultTitle(settings.purpose)
        isDictation.value = settings.purpose === Purpose.DICTATION
        state.value = 'connecting'
        problem.value = null
        audioFailed.value = false
        isTextIncomplete.value = false
        stoppedAt = null
        writtenCount = 0
        lastHandled = null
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
            if (writesDocument()) await openDocument()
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

    async function openDocument() {
        if (settings.goesOn) {
            editor.beginPart()
            return writeNewSegments()
        }
        const created = await files.create(title.value)
        file.value = created
        title.value = created.title
        await editor.initEditor({
            fileId: created.fileId,
            container: settings.container,
            title: title.value,
            documentFormat: PURPOSES[settings.purpose].documentFormat,
        })
        await writeNewSegments()
    }

    /** Captions are not stored by default; this starts a document midway. */
    async function keepCaptions() {
        if (settings.keepCaptions) return
        settings.keepCaptions = true
        try {
            await openDocument()
        } catch (err) {
            error('Could not store captions', err)
            settings.keepCaptions = false
            file.value = null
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
            while (editor.isEditorReady.value && file.value && writtenCount < buffer.finalizedSegments.value.length) {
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
        try {
            if (settings.keep !== 'audio') {
                const isComplete = await engine.finish()
                isTextIncomplete.value = !isComplete || hasGap
                serverText.finish()
                buffer.finalizeBuffer()
            }
            if (file.value) {
                await writeNewSegments() // a pass already running
                await writeNewSegments() // what that pass did not see
                if (settings.goesOn && !buffer.finalizedSegments.value.length) {
                    // Nothing was said, so the text stays as it was
                    upload?.cancel()
                    upload = null
                } else if (!settings.goesOn && editor.isUntouched()) {
                    editor.destroyEditor()
                    await files.remove(file.value)
                    file.value = null
                } else {
                    editor.showAvatars(people.speakers.value)
                    editor.markEnd(endedAt)
                    await editor.save()
                }
            }
        } catch (err) {
            warn('Could not finish cleanly', err)
        }
        if (recording) {
            try {
                audioFile.value = await files.createAudio(title.value, recording)
            } catch (err) {
                error('Could not store the recording', err)
                audioFailed.value = true
            }
        }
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
                isEdited: editor.isEdited(),
                tail: editor.countPart(),
                language: settings.language.slice(0, 2),
            })
        } else {
            upload?.cancel()
        }
        upload = null
        state.value = 'done'
    }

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

    async function rename(newTitle) {
        const wanted = newTitle.trim()
        if (!wanted || !file.value || wanted === title.value) return
        editor.setTitle(wanted)
        await editor.save()
        isTextAway.value = true
        editor.destroyEditor()
        try {
            const renamed = await files.rename(file.value, wanted)
            file.value = { ...file.value, ...renamed }
            title.value = wanted
        } finally {
            await showExisting(file.value.fileId).finally(() => { isTextAway.value = false })
            if (title.value !== wanted) editor.setTitle(title.value)
        }
    }

    /**
     * Let the server put the more accurate text into the open transcript.
     *
     * @param {() => Promise<{isReplaced: boolean}>} change
     */
    async function replaceText(change) {
        const { fileId } = file.value
        await editor.save()
        isTextAway.value = true
        editor.destroyEditor()
        try {
            return await files.whenUnlocked(change)
        } finally {
            if (file.value?.fileId === fileId) await showExisting(fileId).finally(() => { isTextAway.value = false })
            isTextAway.value = false
        }
    }

    /** Show an existing transcript. */
    async function open(entry, target) {
        if (isBusy.value) return
        await close()
        container = target
        purpose.value = null
        file.value = entry
        title.value = entry.title
        isDictation.value = null
        state.value = 'done'
        await showExisting(entry.fileId)
    }

    async function showExisting(fileId) {
        await editor.initEditor({ fileId, container, isExisting: true })
        if (file.value?.fileId === fileId) isDictation.value = editor.isChangeable() && !editor.getSections().length
    }

    /** After a problem: back to the dictation that should have gone on, otherwise to the start */
    async function giveUp() {
        if (!settings?.goesOn || !file.value) return close()
        problem.value = null
        state.value = 'done'
    }

    /** Back to the start; saves the open document first. */
    async function close() {
        if (isBusy.value) return
        if (editor.isEditorReady.value) {
            await editor.save().catch(err => warn('Save on close failed', err))
        }
        editor.destroyEditor()
        buffer.clearAll()
        settings = null
        file.value = null
        audioFile.value = null
        isTextIncomplete.value = false
        problem.value = null
        state.value = 'idle'
    }

    onScopeDispose(() => {
        debug('Session disposed')
        upload?.cancel()
        release()
    })

    return {
        state, problem, purpose, title, file, audioFile, audioFailed, isBusy, isTooQuiet, hearing, level,
        isServerAway, isTextIncomplete, isTextAway, isDictation, meter,
        step: engine.connectStep,
        time: capture.formattedTime,
        speakers: people.speakers,
        selectedSpeakerId: people.selectedId,
        detectsSpeakers, liveText, liveSpeaker, spokenSegments, saidBy,
        start, pause, resume, stop, open, close, giveUp, rename, replaceText, keepCaptions,
        selectSpeaker, renameSpeaker,
        addSpeaker,
        getText: editor.getContent,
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
