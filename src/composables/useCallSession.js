import { computed, onScopeDispose, ref, shallowRef } from 'vue'
import axios from '@nextcloud/axios'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { createAgendaKeeper } from '../talk/agendaKeeper.js'
import { createAnnouncement, NOBODY } from '../talk/announcement.js'
import { nameCall } from '../talk/callName.js'
import { awaitCaptions } from '../talk/captionReturn.js'
import { createCaptionSource } from '../talk/captionSource.js'
import { forgetRecord, saveRecord } from '../talk/callRecord.js'
import { isEncrypted } from '../talk/callSources.js'
import { canTranscribe, isPublic } from '../talk/rooms.js'
import { createSoundSource } from '../talk/soundSource.js'
import { createDelayWatch } from '../talk/delayWatch.js'
import { createSpeakingTimes } from '../talk/speakingTimes.js'
import { createStallWatch } from '../talk/stallWatch.js'
import { Provider, TALK_CAPTIONS } from '../utils/engineChoice.js'
import { error, warn } from '../utils/logger.js'
import { withoutFirstMarks } from '../utils/sections.js'
import { limited } from '../utils/limited.js'
import { storeDocument } from '../utils/storeDocument.js'
import { readAgenda, readAgendaTitle } from '../utils/agendaDocument.js'
import { tellError } from '../utils/tell.js'
import { formatTimestamp } from '../utils/transcriptDocument.js'
import { watchWait } from '../utils/lateStart.js'
import { followWords } from '../utils/words.js'
import { useAudioCapture } from './useAudioCapture.js'
import { useLiveNotes } from './useLiveNotes.js'
import { useLookAgain } from './useLookAgain.js'
import { useSpeakers } from './useSpeakers.js'
import { useTextEditor } from './useTextEditor.js'

const createDefaultSource = (provider, options) => provider === TALK_CAPTIONS
    ? createCaptionSource(options)
    : createSoundSource({ provider, ...options })

/** So often the page looks into the file while somebody goes on typing */
const MAX_LOOKS = 3
/** Captions that come and go would cost more text than another source */
const MAX_RETURNS = 3
/** Nobody waits longer for the server before something ends */
const PATIENCE_MS = 5000
/** Somebody else may have accepted the same suggestion. Then this takes three requests, and their text needs up to five seconds as well. */
const ACCEPT_MS = 15_000
/** What others accept or correct after the end stands in the document soon after the news about it, on a slow server a little later */
const CATCH_UP_MS = [1000, 5000]
/** … and only a moment for the news that it has ended */
const NEWS_MS = 2000
/** Others look this often whether they are still invited, and then close the document */
const CLOSING_MS = 3500
/** Whisper in the browser reads twelve seconds at a time, and needs almost as long for it on a slow computer */
const WHISPER_S = 30
/** Text appears about this long after the voice … */
const VOICE_AHEAD_S = 1.5
/** … and grows several times a second while somebody speaks */
const SILENCE_S = 0.5
/** Talk is asked this often who somebody is, and not for ever: a telephone may have no name */
const NAME_AGAIN_S = 10
const MAX_NAME_ATTEMPTS = 6

/** Whoever goes to another conversation does not wait longer, see TalkTab */
const LEAVING_MS = 15_000

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/** The user left the call, or gave up, while something was still being prepared */
class Abandoned extends Error {}

/**
 * One transcript of a call in Talk, from click to finished document.
 *
 * idle → connecting → recording → finishing → done
 * Anything that goes wrong before the first word leads to 'failed' with a `problem`:
 * 'talk' | 'role' | 'engine' | 'share' | 'document' | 'join' | 'rights'
 *
 * Or join() instead of start(): help somebody else who writes down the call, with the
 * same document and the same notes, but without recognizing anything.
 *
 * Nothing is written down before the document is shared in the conversation: the
 * message there tells everybody about the transcript.
 *
 * @param {object} options
 * @param {{uid: string, displayName: string}} options.user
 * @param {ReturnType<import('./useTranscriptFiles.js').useTranscriptFiles>} options.files
 * @param {string} options.wsUrl of the WhisperLiveKit server, if there is one
 * @param {() => Array<{word: string, heard: string[]}>} options.getWords right spellings, may be a newer list later on
 */
export function useCallSession({ user, files, wsUrl = '', getWords = () => [], createSource = createDefaultSource }) {
    const state = ref('idle')
    const problem = ref(null)
    /** What people wait for before it begins: 'language-pack' or null */
    const step = ref(null)
    const file = ref(null)
    const provider = ref(null)
    const switchedFrom = ref(null) // source that went silent
    const isSilent = ref(false) // people speak, but none of the sources delivers
    const seconds = ref(0)
    const beganAt = ref(null) // for others to read, in milliseconds
    const live = shallowRef(null) // { text, person }
    const agenda = shallowRef(null) // as it stands in the document, see readAgenda()
    const agendaTitle = ref(null) // … and the word above it
    const audience = ref(NOBODY) // who works on the notes as well
    const hasAudienceFailed = ref(false)
    const isHelping = ref(false) // somebody else writes down the call
    /** The document is not stored as it is. Then it stays open after the end, because Text sends what is missing only from there. */
    const hasSaveFailed = ref(false)
    let saving = null
    let storedText // as it stands in the file for certain, to notice what was removed since
    const isKeptOpen = () => hasSaveFailed.value && editor.isEditorReady.value

    const editor = useTextEditor()
    const capture = useAudioCapture()
    const people = useSpeakers()
    const correct = followWords(getWords)
    const notes = useLiveNotes({
        inDocument: editor.inDocument,
        listNames: () => call.listPeople().map(({ name }) => name),
        // The running text of Whisper in the browser is half a sentence, and the rest takes seconds
        listRunning: () => provider.value === Provider.TRANSFORMERS ? [] : [...liveTexts].map(([session, { text, start, end, at }]) => ({
            name: identify(session).name, start, end, text: correct(text), isOver: now() - at > SILENCE_S,
        })),
        now: () => now(),
        delay: () => delay(),
        ownName: user?.displayName ?? '',
        aiKey: `scribe-notes-ai ${user?.uid}`,
        onNews: catchUp,
    })

    const isBusy = computed(() => ['connecting', 'recording', 'finishing'].includes(state.value))
    const time = computed(() => formatTimestamp(seconds.value).replace(/^00:/, ''))

    let call = null
    let announcement = null // tells others about this transcript
    let agendaKeeper = null // only for whoever writes down the call
    let source = null
    let sources = [] // providers, best first
    let waiting = [] // those not tried yet
    let sourceOptions = null
    let speaking = null
    let delays = null
    let stall = null
    let startedAt = 0
    let attempt = 0
    let isMoving = false
    let candidate = null // a source that is not ready yet
    let abandon = () => {} // … and nobody waits for it any more
    let waited = null // since the click
    let startNow = () => {}
    let stopWaiting = () => {} // for the captions of Talk
    let returns = 0
    let returning = Promise.resolve() // never rejects
    let isContinued = false
    let place = null // where the editor is mounted
    let invited = NOBODY // as the server knows it
    let inviting = Promise.resolve() // never rejects
    let stops = []
    let underWay = Promise.resolve() // start() or stop(), never rejects
    const personIds = new Map() // person or unknown session → id of the speaker
    const nameless = new Map() // unknown session → how often Talk was asked who this is
    let isAsking = false
    const liveTexts = new Map() // session → { text, start, at, change }; whoever has begun first comes first
    let changes = 0
    let isAway = false // the user has gone to another conversation before the end
    let news = 0 // of others, after the end
    let changing = 0 // changes after the end that are not stored yet

    const now = () => (Date.now() - startedAt) / 1000

    /**
     * @param {object} options
     * @param {ReturnType<import('../talk/talkCall.js').openCall>} options.call
     * @param {string[]} options.sources providers, best first
     * @param {string} options.language
     * @param {HTMLElement} options.container where the editor is mounted
     * @param {{file: object, startedAt: number}|null} options.record an interrupted transcript to go on with
     * @param {'none'|'moderators'|'all'} options.audience who works on the notes as well
     */
    const start = (options) => begin(current => prepare(current, options))

    /**
     * @param {object} options
     * @param {ReturnType<import('../talk/talkCall.js').openCall>} options.call
     * @param {number} options.id of the notes, see createSharedNotes()
     * @param {HTMLElement} options.container where the editor is mounted
     */
    const join = (options) => begin(current => help(current, options))

    function begin(work) {
        if (isBusy.value) return underWay
        // Nothing may take the place of the only version there is
        if (isKeptOpen()) return saveAgain().then(isSaved => isSaved ? begin(work) : undefined)
        const current = ++attempt
        reset()
        waited?.end()
        waited = watchWait()
        state.value = 'connecting'
        // An attempt that was cancelled may still be cleaning up
        underWay = underWay.then(() => current === attempt ? work(current) : undefined)
        return underWay
    }

    /** The user may have given up, or left the call */
    function checkStillWanted(current) {
        if (current !== attempt || !call.isActive()) throw new Abandoned()
    }

    async function prepare(current, { call: newCall, sources: providers, language, container, record = null, audience: wanted = NOBODY }) {
        call = newCall
        place = container
        sources = providers
        waiting = [...providers]
        startedAt = record?.startedAt ?? Date.now()
        isContinued = record !== null
        speaking = createSpeakingTimes()

        let created = null
        let stage = 'talk'
        try {
            stops = [call.onSpeaking(({ session, isSpeaking }) => {
                if (isSpeaking) speaking.start(session, now())
                else speaking.stop(session, now())
                // Somebody new, and their text may come after they have left
                if (isSpeaking && !call.personOf(session)) askWho(session)
            })]
            const room = await call.getRoom()
            if (!canTranscribe(room)) {
                stage = 'role'
                throw new Error('Only moderators can start a transcript here')
            }
            await call.loadPeople()

            const naming = record ? null : nameCall(room, new Date(), user.displayName) // The calendar may take a moment

            stage = 'engine'
            sourceOptions = {
                call, language, wsUrl, capture, speaking, now,
                currentLanguage: room.liveTranscriptionLanguageId ?? '',
                onSentence: write,
                onLive: show,
                onStep(is) {
                    if (state.value === 'connecting') waited.waitForPack()
                    step.value = is
                },
                canWait: () => state.value === 'connecting',
                hasWhisper: () => waiting.includes(Provider.TRANSFORMERS),
            }
            await connectNext()
            checkStillWanted(current)

            stage = 'document'
            if (!record) {
                const names = await naming
                checkStillWanted(current)
                created = await files.create(names)
                checkStillWanted(current)
            }
            const document = record?.file ?? created
            if (!record || !await files.isShared(document, room.token)) {
                stage = 'share'
                await tellEverybody(document, room)
                checkStillWanted(current)
                stage = 'document'
            }
            await editor.initEditor({ fileId: document.fileId, container, title: document.title, isExisting: Boolean(record) })
            checkStillWanted(current)

            if (!record) startedAt = Date.now()
            beganAt.value = startedAt
            file.value = document
            notes.open(document.fileId, { isEncrypted: isEncrypted() })
            saveRecord({ userId: user.uid, room, file: document, startedAt, language })
            agendaKeeper = createAgendaKeeper({ token: room.token, fileId: document.fileId, inDocument: editor.inDocument, elapsed: now, isActive: () => call.isActive() })
            announcement = createAnnouncement({ token: room.token, fileId: document.fileId, elapsed: now, onAlive: meet })
            setAudience(wanted)
        } catch (err) {
            letGo()
            editor.destroyEditor()
            const isGone = record && stage === 'document' && !(err instanceof Abandoned)
            if (isGone) forgetRecord() // The next attempt gets a new document
            if (created) await files.remove(created).catch(cause => warn('Could not remove the empty transcript', cause))
            // Cancelled: the user may have started again already
            if (current !== attempt) return
            if (err instanceof Abandoned) {
                state.value = 'idle'
                return
            }
            error(`Could not start (${stage})`, err)
            problem.value = (stage === 'engine' && err.problem) || stage
            state.value = 'failed'
            return
        }
        speaking.startOver(now())
        run()
        try {
            await source.begin()
            waitForCaptions()
        } catch (err) {
            warn(`${provider.value} failed at the last moment`, err)
            await moveOn()
        }
    }

    async function help(current, { call: newCall, id, container }) {
        call = newCall
        place = container
        isHelping.value = true
        try {
            const { data: { fileId, title, elapsed } } = await axios.post(generateUrl('/apps/scribe/api/call-notes/{id}/join', { id }))
            checkStillWanted(current)
            startedAt = beganAt.value = Date.now() - elapsed * 1000
            await editor.initEditor({ fileId, container, title, isExisting: true })
            checkStillWanted(current)
            file.value = { fileId, title }
            notes.open(fileId, { sharedId: id, isHelping: true, onGone: sendAway })
        } catch (err) {
            editor.destroyEditor()
            if (current !== attempt) return
            isHelping.value = false
            if (err instanceof Abandoned) {
                state.value = 'idle'
                return
            }
            error('Could not help with the transcript', err)
            problem.value = err.response?.status === 403 ? 'rights' : 'join'
            state.value = 'failed'
            return
        }
        run()
    }

    /** The other one does not want help any more */
    async function sendAway() {
        await stop()
        if (state.value !== 'done') return
        closeDocument({ isForGood: true })
        reset()
        state.value = 'idle'
    }

    function run() {
        waited.end()
        state.value = 'recording'
        const timer = setInterval(tick, 1000)
        stops.push(() => clearInterval(timer))
    }

    /** Let others work on the notes, or not any more. Never a reason to stop writing. */
    function setAudience(wanted) {
        audience.value = wanted
        hasAudienceFailed.value = false
        // One after the other; what was changed again meanwhile does not matter any more
        inviting = inviting.then(() => audience.value === wanted ? invite(wanted) : undefined)
        return inviting
    }

    async function invite(wanted) {
        const own = announcement
        if (!own) return
        // Changes that are on their way still belong to everybody
        if (wanted === NOBODY) await Promise.race([notes.idle(), sleep(PATIENCE_MS)])
        try {
            const { id, state: last } = await own.open(wanted)
            if (own !== announcement) return // that was about the transcript before
            invited = wanted
            hasAudienceFailed.value = false
            if (wanted === NOBODY) notes.keepToMyself(last)
            else meet(id)
        } catch (err) {
            warn('Could not change who works on the notes', err)
            if (own !== announcement) return
            if (audience.value === wanted) audience.value = invited
            hasAudienceFailed.value = wanted !== invited
        }
    }

    /** Under this number the others find the notes */
    function meet(id) {
        if (invited !== NOBODY) notes.shareAs(id)
    }

    function tellEverybody(document, room) {
        const canEdit = !isPublic(room)
        return files.share(document, {
            token: room.token,
            canEdit,
            message: canEdit
                ? t('scribe', 'Scribe is writing down this call. Everyone can read along and edit.')
                : t('scribe', 'Scribe is writing down this call. Everyone can read along.'),
        })
    }

    /** Take the best source that answers. During the transcript it begins right away. */
    async function connectNext() {
        const current = attempt
        let reason = null
        while (waiting.length) {
            const next = provider.value = waiting.shift()
            step.value = null
            const own = candidate = createSource(next, sourceOptions)
            // The captions have to be switched off again, which only works once they are on
            const abandoned = next === TALK_CAPTIONS ? new Promise(() => {}) : new Promise((resolve, reject) => { abandon = () => reject(new Abandoned()) })
            try {
                await Promise.race([own.connect(), abandoned])
                step.value = null
                if (current === attempt && state.value === 'connecting') await waitForClick()
                if (current === attempt && state.value === 'recording') await own.begin()
                if (current !== attempt) throw new Abandoned()
                follow(own)
                return
            } catch (err) {
                own.stop()
                if (current !== attempt || err instanceof Abandoned) throw err
                warn(`${next} is not available`, err)
                // What tells people what to do counts more than what failed after it
                if (!reason?.problem) reason = err
            } finally {
                if (candidate === own) candidate = null
            }
        }
        throw reason ?? new Error('There is no source of text')
    }

    /** After a long wait nothing begins, and nobody is told that it does, until somebody presses a button */
    async function waitForClick() {
        if (!waited.isTooLong()) return
        step.value = 'confirm'
        let timer
        try {
            await new Promise((resolve, reject) => {
                startNow = resolve
                abandon = () => reject(new Abandoned())
                timer = setInterval(() => { if (!call.isActive()) abandon() }, 1000)
            })
        } finally {
            clearInterval(timer)
            step.value = null
        }
        waited.startOver()
    }

    /** From now on this source delivers the text */
    function follow(candidate) {
        source = candidate
        delays = createDelayWatch(provider.value === Provider.TRANSFORMERS ? { patience: WHISPER_S } : {})
        stall = createStallWatch({
            onRetry: async () => { if (!await candidate.retry() && source === candidate) moveOn() },
            onGiveUp: moveOn,
        })
    }

    /** Nobody reports that a source has died, see createStallWatch() */
    async function moveOn() {
        if (isMoving || state.value !== 'recording') return
        isMoving = true
        stopWaiting()
        const current = attempt
        const previous = provider.value
        source?.stop()
        source = null
        if (!waiting.length) {
            // Maybe the best one is back by now
            isSilent.value = true
            waiting = [...sources]
        }
        try {
            await connectNext()
            switchedFrom.value = previous === provider.value ? null : previous
        } catch (err) {
            if (current !== attempt) return
            warn('No source of text answers', err)
            isSilent.value = true
            stall = createStallWatch({ onRetry: moveOn, onGiveUp: moveOn })
        } finally {
            isMoving = false
        }
        waitForCaptions()
    }

    /** While another source delivers. The user may have excluded the captions. */
    function waitForCaptions() {
        stopWaiting()
        const isWorthwhile = sources.includes(TALK_CAPTIONS) && provider.value !== TALK_CAPTIONS && returns < MAX_RETURNS
        if (isWorthwhile && state.value === 'recording') {
            stopWaiting = awaitCaptions(call, () => { returning = goBack() })
        }
    }

    /** The captions deliver again */
    async function goBack() {
        if (isMoving || state.value !== 'recording') return
        isMoving = true
        const previous = source
        // The last words of the other source come first, however long it takes
        let held = []
        const captions = createSource(TALK_CAPTIONS, {
            ...sourceOptions,
            onSentence: sentence => held ? held.push(sentence) : write(sentence),
        })
        try {
            await captions.connect()
            if (state.value !== 'recording') throw new Abandoned()
            captions.begin()
            returns++
            provider.value = TALK_CAPTIONS
            follow(captions)
            switchedFrom.value = null
            await previous?.finish().catch(err => warn('The last words may be missing', err))
        } catch (err) {
            captions.stop()
            warn('The captions are not back yet', err)
        }
        held.forEach(write)
        held = null
        isMoving = false
        waitForCaptions()
    }

    function tick() {
        seconds.value = Math.floor(now())
        if (!call.isActive()) {
            stop()
            return
        }
        notes.tick()
        lookAtAgenda()
        if (isHelping.value) return
        agendaKeeper.tick(editor.isUntouched)
        const isTalking = speaking.isAnyoneTalking(now())
        if (isTalking) delays.wait()
        notes.setLate(delays.isLate())
        if (nameless.size && seconds.value % NAME_AGAIN_S === 0) learnNames()
        const gone = speaking.speakers().filter(session => !call.isPresent(session))
        gone.forEach(session => speaking.leave(session, now()))
        // Whisper in the browser takes longer than that, and nothing comes after it
        const isPatient = source && provider.value === Provider.TRANSFORMERS
        if (!isPatient) stall?.tick(isTalking)
    }

    /** Others may change it as well, and whoever helps only knows it from the document */
    function lookAtAgenda() {
        const found = editor.inDocument(readAgenda) ?? null
        if (found) agendaTitle.value = editor.inDocument(readAgendaTitle) || null
        if (JSON.stringify(found) !== JSON.stringify(agenda.value)) agenda.value = found
    }

    function write({ session, text, start: from, end }) {
        heard()
        noteDelay({ session, text, from, to: end })
        const person = identify(session)
        editor.insertFinalizedSegment({ speaker: person.id, text: correct(text), startTime: from, endTime: end }, person)
    }

    function noteDelay({ session, text, from, to }) {
        if (isMoving) return // the last words of the source before
        if (provider.value === TALK_CAPTIONS) delays.heard(session, { quietFor: speaking.quietFor(session, now()), from, to, text })
        else delays.measure(now() - to)
    }

    /** Seconds the text is behind. The captions do not tell, see createDelayWatch(): there both the running and the finished text have the time at which they arrive. */
    const delay = () => source?.delay?.() ?? 0

    /** Several people may speak at the same time; the last one to say something is shown */
    function show({ session, text: spoken }) {
        const text = withoutFirstMarks(spoken)
        if (text) {
            heard()
            const before = liveTexts.get(session)
            const isSame = before?.text === text
            const start = before?.start ?? Math.max(0, now() - delay() - VOICE_AHEAD_S)
            liveTexts.set(session, {
                text,
                start,
                end: isSame ? before.end : Math.max(start, now() - delay()),
                at: isSame ? before.at : now(), // when it arrived
                change: ++changes,
            })
        } else liveTexts.delete(session)
        const [latest] = [...liveTexts].sort(([, a], [, b]) => b.change - a.change)
        live.value = latest ? { text: correct(latest[1].text), person: identify(latest[0]) } : null
    }

    function heard() {
        stall?.heard()
        delays.arrive()
        isSilent.value = false
    }

    function identify(session) {
        const known = call.personOf(session)
        if (known) giveName(session, known)
        const key = known?.key ?? session
        if (!personIds.has(key)) {
            personIds.set(key, people.add({ name: known?.name, user: known?.user }).id)
            if (!known && session) askWho(session)
        }
        return people.find(personIds.get(key))
    }

    function askWho(session) {
        if (nameless.has(session)) return
        nameless.set(session, 1)
        learnNames()
    }

    /** Somebody new: Talk's list of people is only read when it is needed. A busy server may not answer at once. */
    async function learnNames() {
        if (isAsking) return
        isAsking = true
        await call.loadPeople().catch(err => warn('Could not load the names', err))
        isAsking = false
        for (const [session, attempts] of nameless) {
            const known = call.personOf(session)
            if (known) giveName(session, known)
            else if (attempts < MAX_NAME_ATTEMPTS) nameless.set(session, attempts + 1)
            else nameless.delete(session)
        }
    }

    /** What somebody said before their name was known belongs to them as well */
    function giveName(session, known) {
        nameless.delete(session)
        const id = personIds.get(session)
        if (id === undefined) return
        personIds.delete(session)
        personIds.set(known.key, personIds.get(known.key) ?? id)
        if (known.name && people.rename(id, known.name, known.user)) editor.refreshSpeakers(people.speakers.value)
    }

    /**
     * Resolves when everything is saved and closed.
     *
     * @param {object} options
     * @param {boolean} options.isLeaving the user goes to another conversation, and does not see what comes after the end
     */
    function stop({ isLeaving = false } = {}) {
        isAway ||= isLeaving
        if (state.value === 'connecting') {
            attempt++ // prepare() notices and cleans up
            abandon()
            state.value = 'idle'
        } else if (state.value === 'recording') {
            underWay = finish()
        } else if (isLeaving && isKeptOpen()) {
            underWay = underWay.then(() => save()).then(closeDocument)
        }
        return underWay
    }

    /** Go on with Whisper instead of waiting for the language pack */
    function useOther() {
        waited?.startOver()
        candidate?.skip?.()
    }

    async function finish() {
        attempt++ // A source that is still loading must not begin any more
        const endedAt = new Date()
        state.value = 'finishing'
        stops.forEach(end => end())
        stops = []
        stopWaiting()
        await returning
        await source?.finish().catch(err => warn('The last words may be missing', err))
        await Promise.race([inviting, sleep(PATIENCE_MS)])
        letGo()
        notes.close({ readsRest: !isHelping.value, isLeaving: isAway })
        // An agenda alone is no transcript
        const isEmpty = !isHelping.value && !isContinued && (editor.isUntouched() || agendaKeeper.isAlone())
        if (!isEmpty && !isHelping.value) agendaKeeper.finish(editor.isUntouched)
        if (isEmpty) {
            editor.destroyEditor()
            forgetRecord()
            if (await removeEmpty()) file.value = null
        } else {
            if (!isHelping.value) {
                editor.showAvatars(listDistinct())
                editor.markEnd(endedAt)
            }
            await save()
            closeDocument()
        }
        // The list of transcripts asks the server right after this
        const told = isEmpty ? null : announcement?.finish().catch(err => warn('Others may not see that the transcript is finished', err))
        announcement = null
        await Promise.race([told, sleep(NEWS_MS)])
        state.value = 'done'
    }

    /** The same as in useSession: only the file tells whether something is stored. Once more if somebody has changed something meanwhile. */
    async function storeAll(pauses) {
        for (let left = MAX_LOOKS; ; left--) {
            const result = await storeDocument({ editor, files, getFile: () => file.value, isShown: () => editor.isEditorReady.value, getBefore: () => storedText, isForeign: isHelping.value || !file.value.path, pauses })
            if (result.now) storedText = result.now.text
            const doc = editor.inDocument(({ state }) => state.doc)
            if (left <= 1 || !result.now?.doc || !doc || doc.eq(result.now.doc)) return result
        }
    }
    async function save(pauses) {
        const storing = storeAll(pauses)
        // The next conversation waits for this one
        const { isThere } = await (isAway ? limited(storing, LEAVING_MS).catch(() => ({ isThere: false })) : storing)
        hasSaveFailed.value = !isThere
    }

    /**
     * Others may go on editing, and here nothing must keep the file locked. Unless something stands only here.
     *
     * @param {boolean} options.isForGood nobody can come back to it, so it is closed in any case
     */
    function closeDocument({ isForGood = isAway } = {}) {
        if (hasSaveFailed.value && !isForGood) return
        // Nobody sees the warning any more
        if (hasSaveFailed.value) tellError(t('scribe', 'The transcript “{title}” could not be saved completely.', { title: file.value.title }, undefined, { escape: false, sanitize: false }))
        editor.destroyEditor()
    }

    /** One try at a time, whoever asks for it. @returns {Promise<boolean>} whether everything is stored now */
    function saveAgain(pauses) {
        saving ??= (underWay = underWay.then(async () => {
            if (!isKeptOpen()) return
            await save(pauses)
            closeDocument()
        })).finally(() => { saving = null })
        return saving.then(() => !hasSaveFailed.value)
    }
    useLookAgain(() => hasSaveFailed.value && state.value === 'done', () => saveAgain([0]))

    /** Without those who share their name with somebody else in the call: the name does not tell which account it was */
    function listDistinct() {
        const plainName = (name) => name.replace(/^@+/, '').trim()
        const names = new Map([
            ...call.listPeople().map(({ key, name }) => [key, name]),
            ...[...personIds].map(([key, id]) => [key, people.find(id).name]),
        ])
        const count = (name) => [...names.values()].filter(other => plainName(other) === plainName(name)).length
        return people.speakers.value.filter(({ name }) => count(name) === 1)
    }

    /** Nobody said a word. @returns {Promise<boolean>} false if the file could not be removed */
    async function removeEmpty() {
        await announcement?.remove().catch(err => warn('Others may not see that there is no transcript', err))
        const remove = () => files.remove(file.value).then(() => true)
        try {
            // Whoever helps has it open, and Text keeps the file locked until they have closed it
            return await remove().catch(async (err) => {
                if (invited === NOBODY) throw err
                await sleep(CLOSING_MS)
                return remove()
            })
        } catch (err) {
            warn('Could not remove the empty transcript', err)
            return false
        }
    }

    /**
     * The user has left the conversation, or loaded the page anew. What is not in the chat
     * yet can still go there: reread(), amend(), accept() and notes.claim() work as after the end.
     *
     * @param {object} options
     * @param {object} options.call see openConversation()
     * @param {{fileId: number, title: string}} options.file
     * @param {number|null} options.sharedId others have worked on the notes as well
     * @param {HTMLElement} options.container where the document can be read
     */
    function restore({ call: conversation, file: document, sharedId = null, container }) {
        call = conversation
        place = container
        file.value = document
        notes.open(document.fileId, { sharedId })
        notes.close()
        state.value = 'done'
    }

    /**
     * After the end others may go on editing. Open the document once more to see what stands
     * there now, or to change something.
     *
     * @param {(() => Promise)|null} change what it does in the document, it does at once.
     *   Nobody waits for the server with an open document.
     * @param {object} options
     * @param {number} options.waitMs … unless the answer may change the document once more
     */
    function reopen(change = null, { waitMs = 0 } = {}) {
        underWay = underWay.then(async () => {
            if (state.value !== 'done' || !file.value) return
            const { fileId, title } = file.value
            let isOpen = false
            try {
                if (!isKeptOpen()) {
                    await editor.initEditor({ fileId, container: place, title, isExisting: true })
                    storedText = editor.getWords()
                }
                notes.look()
                notes.hear()
                if (change) await untilEditable()
                isOpen = true
            } catch (err) {
                warn('Could not open the document again', err)
                editor.destroyEditor() // Nothing is written into what is left of it
            }
            const changing = change?.()
            if (waitMs) await Promise.race([changing, sleep(waitMs)])
            if (change && isOpen) await save()
            if (isOpen) closeDocument()
            await Promise.race([changing, sleep(PATIENCE_MS)])
        })
        return underWay
    }

    /** Others go on after the end as well, and the document is closed here */
    async function catchUp() {
        const current = ++news
        for (const ms of CATCH_UP_MS) {
            await sleep(ms)
            if (current !== news) return
            await reopen()
        }
    }

    /** Text takes changes a moment after it has shown the document */
    async function untilEditable() {
        for (let waited = 0; waited < PATIENCE_MS && !editor.inDocument(({ isEditable }) => isEditable); waited += 100) await sleep(100)
    }

    /** @returns {Promise<boolean>} whether it worked */
    async function changeAfterwards(change, options) {
        let hasWorked = false
        changing++
        await reopen(() => {
            hasWorked = true // as long as the server does not say anything else: it stands in the document
            return change().then((is) => { hasWorked = is })
        }, options)
        changing--
        return hasWorked
    }

    /** Nobody has to wait until something is stored, so the browser asks whoever closes the page too early */
    function warnBeforeLeaving(event) {
        if (changing || state.value === 'finishing' || isKeptOpen()) event.preventDefault()
    }
    window.addEventListener('beforeunload', warnBeforeLeaving)

    /**
     * After the end somebody corrects a note, removes it, or brings it back.
     *
     * @param {object|null} note null: the other one was removed by mistake
     * @param {object|null} changed null: remove it
     */
    const amend = (note, changed) => changeAfterwards(() => {
        if (!note) return notes.bringBack(changed)
        return changed ? notes.change(note, changed) : notes.remove(note)
    })

    /** … or accepts what the AI has suggested, maybe with other words */
    const accept = (suggestion, changed) => changeAfterwards(() => notes.accept(suggestion, changed), { waitMs: ACCEPT_MS })

    /** The AI reads what was said since its last answer. After a reload that has to be looked up first. */
    async function readRest() {
        notes.aiState.value = 'working'
        if (!notes.readWords().length) await reopen()
        // Unless somebody has pressed "Cancel" meanwhile
        if (notes.aiState.value === 'working') notes.readRest()
    }

    /**
     * Somebody else looks after the notes of the finished transcript from now on, see KeptNotes. If both did,
     * each would write over what the other has remembered.
     */
    function handOver() {
        news++
        notes.retire()
    }

    /** Let go of the call. The document stays open. */
    function letGo() {
        stops.forEach(end => end())
        stops = []
        stopWaiting()
        source?.stop()
        source = null
        stall = null
        liveTexts.clear()
        live.value = null
    }

    function reset() {
        problem.value = null
        file.value = null
        provider.value = null
        agenda.value = null
        agendaTitle.value = null
        agendaKeeper = null
        switchedFrom.value = null
        isSilent.value = false
        isHelping.value = false
        hasSaveFailed.value = false
        storedText = undefined
        audience.value = invited = NOBODY
        hasAudienceFailed.value = false
        seconds.value = 0
        isAway = false
        returns = 0
        people.reset()
        personIds.clear()
        nameless.clear()
    }

    onScopeDispose(() => {
        // Whatever is still on its way closes the document behind it
        isAway = true
        attempt++
        news++
        letGo()
        announcement?.stop()
        notes.dispose()
        window.removeEventListener('beforeunload', warnBeforeLeaving)
    })

    return {
        notes, state, problem, step, file, provider, switchedFrom, isSilent, isBusy, time, live, agenda, agendaTitle,
        audience, hasAudienceFailed, setAudience, isHelping, hasSaveFailed, seconds, startedAt: beganAt,
        start, join, stop, useOther, startNow: () => startNow(), restore, amend, accept, readRest, handOver,
        saveAgain: () => saveAgain(),
        /** While something is not stored: all of it, to copy */
        getText: editor.getContent,
        getSections: editor.getSections,
        getSectionElement: editor.getSectionElement,
        /** After the end: see what others have changed since then */
        reread: () => reopen(),
    }
}
