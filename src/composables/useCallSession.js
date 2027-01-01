import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import axios from '@nextcloud/axios'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { createAgendaKeeper } from '../talk/agendaKeeper.js'
import { createAnnouncement, NOBODY } from '../talk/announcement.js'
import { callLook, showLook } from '../talk/callLook.js'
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
import { quietWhile } from '../utils/quiet.js'
import { withoutFirstMarks } from '../utils/sections.js'
import { limited } from '../utils/limited.js'
import { storeDocument } from '../utils/storeDocument.js'
import { cleanTitle, isAlike, readAgenda, readAgendaTitle } from '../utils/agendaDocument.js'
import { newId } from '../utils/notes.js'
import { latestHeading, latestTopic, nameOf } from '../utils/topics.js'
import { REFUSED } from '../utils/topicSteps.js'
import { tellError } from '../utils/tell.js'
import { certainLanguage } from '../utils/textLanguage.js'
import { formatTimestamp } from '../utils/transcriptDocument.js'
import { watchWait } from '../utils/lateStart.js'
import { settingsNow } from '../utils/settingsNow.js'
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
/** The answers of the AI are there, but the document could not be read */
const AGAIN_MS = 15_000
/** … then after twice as long each time: the document is opened for it */
const LONGEST_AGAIN_MS = 300_000
/** For the first store of a new document, before others are invited. Mostly it takes less than a second. */
const FIRST_STORE_MS = 20_000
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
/** So long an entry waits after the end until nobody else is writing in its line, see whenQuiet() in useLiveNotes() */
const MOVING_MS = 30_000

/** Whoever has just begun a sentence when they press the key announces the new topic with it */
const ANNOUNCED_S = 0.5
/**
 * The same with the Agenda Bot: its message and its answer take a moment, it only knows whole seconds, and captions count as said up to a
 * second too early. In a real call the first sentence of an item stood above its topic.
 */
const ANNOUNCED_BY_BOT_S = 1.5
/** Whoever has clicked on the wrong item chooses the right one this soon, whoever is speaking meanwhile … */
const WRONG_CLICK_S = 4
/** … or a little later, if nobody has said anything */
const WRONG_ITEM_S = 30
/** The heading somebody has asked for needs a moment until it has arrived in this browser as well */
const ARRIVAL_MS = 15_000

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
 * @param {() => string} options.getWsUrl of the WhisperLiveKit server as it is now, '' if there is none
 * @param {() => boolean} options.mayUseServer false as soon as the page knows that the user wants speech recognized only on this device
 * @param {() => Promise<string[]|null>} options.findSources what is there now, best first; null if nothing has changed since the page was opened
 * @param {() => Array<{word: string, heard: string[]}>} options.getWords right spellings, may be a newer list later on
 */
export function useCallSession({ user, files, getWsUrl = () => '', mayUseServer = () => true, findSources = async () => null, getWords = () => [], createSource = createDefaultSource }) {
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
    const topic = ref(null) // what people are talking about
    /** The last one this browser has begun, or asked for: { id, title, isByBot, canMove }. For a while it is easy to take back. */
    const begun = shallowRef(null)
    /** Title of the one that is on its way, for whoever has asked for it */
    const askedTopic = ref(null)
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
        listPeople: () => call?.listPeople() ?? [],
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
    // Also for whoever only works on the notes: their microphone is in this call as well
    quietWhile(isBusy)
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
    let waitingTopics = [] // { title, at }: Text takes no changes at the moment
    let topicTimes = [] // when they have begun, for what has not been written down yet
    let dividedFor = new Set() // IDs of those somebody is still typing
    let ownAsked = null // { id, at, title, since, isTaken }, for whoever helps
    let lastByBot = null // see putTopic()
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

    const isServer = (provider) => [TALK_CAPTIONS, Provider.WHISPERLIVEKIT].includes(provider)
    /** The captions of Talk are a server as well. Asked before every use, also for a source that takes over or comes back. */
    const mayUse = (provider) => !isServer(provider) || (mayUseServer() && (provider !== Provider.WHISPERLIVEKIT || getWsUrl().trim() !== ''))

    /** The user or the administrators may have chosen something else since the page was opened. Only whoever would use a server waits for that. */
    async function lookAgain(current) {
        if (isServer(sources[0])) await settingsNow()
        const found = await findSources()
        checkStillWanted(current)
        if (!found) return
        sources = found
        waiting = [...found]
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
                call, language, capture, speaking, now,
                currentLanguage: room.liveTranscriptionLanguageId ?? '',
                onSentence: write,
                onLive: show,
                onStep(is) {
                    if (state.value === 'connecting') waited.waitForPack()
                    step.value = is
                },
                canWait: () => state.value === 'connecting',
                hasWhisper: () => waiting.includes(Provider.TRANSFORMERS),
                listTopics: () => topicTimes,
            }
            await lookAgain(current)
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
            // What is said from now on belongs below the topics that stand there already, however fast it comes
            if (record) editor.noticeTopics(-Infinity)

            if (!record) startedAt = Date.now()
            beganAt.value = startedAt
            file.value = document
            notes.open(document.fileId, { isEncrypted: isEncrypted() })
            saveRecord({ userId: user.uid, room, file: document, startedAt, language })
            agendaKeeper = createAgendaKeeper({ token: room.token, fileId: document.fileId, inDocument: editor.inDocument, elapsed: now, isActive: () => call.isActive(), beginTopic: followBot })
            announcement = createAnnouncement({ token: room.token, fileId: document.fileId, elapsed: now, onAlive: meet })
            if (record || wanted === NOBODY) setAudience(wanted)
            // That it runs, everybody may know at once. Otherwise somebody else begins a second one.
            else announcement.begin().catch(err => warn('Others may not see yet that Scribe is writing', err))
            if (!record) inviting = Promise.all([inviting, storeFirst(current)])
            if (!record && wanted !== NOBODY) setAudience(wanted)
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

    /**
     * Text writes the file first, and a moment later that it was stored. Whoever opens a document for the first time in between gets the
     * file as its beginning, and with the changes everything stands there twice, for everybody. By itself Text stores a new document
     * only after ten seconds, just when the others come. So it is stored at once, and they are invited afterwards. Nothing else waits.
     * On a slow server save() may give up before it has asked for anything, see askToStore(). Then the moment is still to come.
     */
    async function storeFirst(current) {
        const end = Date.now() + FIRST_STORE_MS
        try {
            while (current === attempt && await limited(editor.save(), end - Date.now()) === false) {
                if (Date.now() >= end) throw new Error('No version in time')
            }
        } catch (err) {
            warn('The new transcript could not be stored at once', err)
        }
    }

    /** Let others work on the notes, or not any more. Never a reason to stop writing. */
    function setAudience(wanted) {
        audience.value = wanted
        hasAudienceFailed.value = false
        // One after the other; what was changed again meanwhile does not matter any more
        const own = announcement
        inviting = inviting.then(() => own === announcement && audience.value === wanted ? invite(wanted) : undefined)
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
            const next = waiting.shift()
            if (isServer(next)) await settingsNow()
            if (current !== attempt) throw new Abandoned()
            if (!mayUse(next)) continue
            provider.value = next
            step.value = null
            const own = candidate = createSource(next, { ...sourceOptions, wsUrl: getWsUrl() })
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
            // Only servers were known, and this user wants none any more: something in the browser may do it
            if (!waiting.some(mayUse)) {
                const found = await findSources()
                if (current !== attempt) return
                if (found) waiting = [...sources = found]
            }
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
            stopWaiting = awaitCaptions(call, () => { returning = goBack() }, { mayAsk: () => mayUse(TALK_CAPTIONS) })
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
        if (isHelping.value) {
            followAsked()
            lookAtTopic()
            return
        }
        agendaKeeper.tick(editor.isUntouched)
        takeAsked()
        writeWaiting()
        editor.noticeTopics(now())
        lookAtTopic()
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

    /**
     * A new topic begins in this second, however long somebody types its title. See beginTopic() in useSession.
     *
     * @returns {{id: string, at: number}} for addTopic() and cancelTopic()
     */
    function beginTopic() {
        const own = { id: newId(), at: Math.max(0, now() - ANNOUNCED_S) }
        if (isHelping.value) notes.topics.ask({ ...own, title: null }).catch(err => warn('Nobody knows yet that a topic begins', err))
        else divideAt(own.at)
        return own
    }
    /** Nobody wants it after all. What is said stays divided, and no word is different. */
    function cancelTopic({ id }) {
        if (isHelping.value) notes.topics.take(id).catch(err => warn('The topic could not be taken back', err))
    }

    /** Whatever is said from this second on belongs to another topic, or may do so */
    function divideAt(at) {
        topicTimes.push(at)
        editor.divideAt(at)
    }

    const isSameTopic = (title) => (other) => nameOf({ title: other }) === nameOf({ title })
    const canPut = () => notes.canWrite()
    /** @returns {boolean} false: Text takes no changes at the moment */
    function put({ id = newId(), at, title }, { isIt = isSameTopic(title), isByBot = false, isOwn = true } = {}) {
        const added = canPut() ? editor.putTopic(Math.min(at, now()), title, { isIt, isBot: isByBot }) : null
        if (!added) return false
        if (!topicTimes.includes(at)) topicTimes.push(at)
        if (isByBot) lastByBot = added.isThere ? null : { ...added, at }
        if (!added.isThere && isOwn) begun.value = { id, title: added.title, isByBot, canMove: true, takeBack: added.takeBack }
        lookAtTopic()
        return true
    }

    /**
     * @param {{id: string, at: number}} topic see beginTopic()
     * @returns {boolean} false if that was not possible. Then the form has to stay.
     */
    function addTopic({ id, at }, title) {
        const own = { id, at, title: cleanTitle(title) }
        if (!isHelping.value) return put(own)
        if (!notes.isRunning.value) return put(own)
        ownAsked = { ...own, since: Date.now(), isTaken: false }
        askedTopic.value = own.title
        notes.topics.ask(own).catch((err) => {
            warn('The topic could not be asked for', err)
            // This user may not take part any more, or the transcript is over
            if (ownAsked?.id === id) writeOwn()
        })
        return true
    }
    /** The call ends while somebody is typing. What they have typed shall not be lost. */
    function keepTopic(topic, title) {
        if (!addTopic(topic, title)) waitingTopics.push({ ...topic, title: cleanTitle(title) })
    }
    function writeWaiting() {
        waitingTopics = waitingTopics.filter(wanted => !put(wanted, { isOwn: false }))
    }

    /** For whoever writes: what the others have asked for */
    function takeAsked() {
        for (const { id, at, title } of notes.topics.asked.value) {
            if (title === null) {
                if (!dividedFor.has(id)) divideAt(Math.min(at, now()))
                dividedFor.add(id)
            } else if (!taking.has(id)) {
                // It goes out of the state first, so nobody else writes it as well
                taking.set(id, notes.topics.take(id)
                    .then(wanted => { if (wanted?.title) waitingTopics.push(wanted) }, err => warn('A topic of somebody else waits', err))
                    .finally(() => taking.delete(id)))
            }
        }
    }
    const taking = new Map()

    /** For whoever has asked: it is there as soon as it stands in the document here */
    function followAsked() {
        if (!ownAsked) return
        const isAsked = notes.topics.asked.value.some(({ id }) => id === ownAsked.id)
        if (!notes.isRunning.value && isAsked) writeOwn()
        else if (!isAsked) {
            ownAsked.takenAt ??= Date.now()
            // Somebody else may have begun the same one at that moment, in other letters
            const latest = editor.inDocument(latestHeading)?.own
            const isThere = latest !== undefined && isSameTopic(ownAsked.title)(latest)
            if (!isThere && Date.now() - ownAsked.takenAt < ARRIVAL_MS) return
            if (isThere) begun.value = { id: ownAsked.id, title: latest, isByBot: false, canMove: false }
            ownAsked = askedTopic.value = null
        }
    }
    /** Nobody writes the call any more, so nothing can cross. Unless somebody has been faster at the last moment. */
    async function writeOwn() {
        const own = ownAsked
        ownAsked = askedTopic.value = null
        if (!own) return
        const isMine = await notes.topics.take(own.id).catch(() => own)
        if (isMine && !put(own)) tellError(t('scribe', 'The topic “{title}” could not be written into the transcript.', { title: own.title }, undefined, { escape: false, sanitize: false }))
    }

    /** By the signals of Talk, or by words that are only just arriving */
    const hasSpoken = (from, until) => speaking.hasSpoken(from, until) || [...liveTexts.values()].some(({ start, end }) => start < until && end > from)

    /** The Agenda Bot has begun an item. Somebody may have begun the same topic by hand, maybe in their own words. */
    function followBot({ title, at, until, others = [] }) {
        if (until !== null && !editor.hasHeard(at, until) && !hasSpoken(at, until)) return true
        if (!canPut()) return false
        // It was the wrong item, and the right one came after it. Not if somebody has given it another title: that one is theirs.
        // Without a text below it, a short item may only be waiting for its words: rather one topic too many than one that is lost.
        const isWrong = lastByBot && (at - lastByBot.at <= WRONG_CLICK_S || (at - lastByBot.at <= WRONG_ITEM_S && !hasSpoken(lastByBot.at, at)))
        if (isWrong && editor.isOpenTopic(lastByBot.title)) lastByBot.takeBack()
        // "Report by Anna" and "Report by Ben" are two items, and so are "1. Quarter" and "2. Quarter"
        const isOtherItem = (other) => other !== cleanTitle(title) && others.some(item => cleanTitle(item) === other)
        const isInOtherWords = (other) => isAlike(other, title) && !others.some(item => isAlike(other, item))
        const isPut = put({ at: Math.max(0, at - ANNOUNCED_BY_BOT_S), title }, { isByBot: true, isIt: other => !isOtherItem(other) && (isSameTopic(title)(other) || isInOtherWords(other)) })
        // The line with the agenda shows the same item in the same moment
        lookAtAgenda()
        // Nobody has spoken since then, not since the moment before
        if (isPut && lastByBot) lastByBot.at = at
        return isPut
    }

    function lookAtTopic() {
        topic.value = editor.inDocument(latestTopic) ?? null
    }
    /** The last topic goes again, as long as nobody has changed it. What was said stays. */
    function takeTopicBack() {
        const last = begun.value
        begun.value = null
        const isDone = last?.takeBack ? last.takeBack() : Boolean(last && editor.changeLatest(null, last.title))
        lookAtTopic()
        return isDone
    }
    const getTopicElement = (title) => editor.inDocument((tiptap) => {
        const heading = latestHeading(tiptap, title)
        return heading && tiptap.view.nodeDOM?.(heading.pos)
    }) ?? null
    /** Without the one above it, unlike `topic`. For changeTopic(). */
    const getTopicTitle = () => editor.inDocument(latestHeading)?.own ?? null
    /**
     * @param {string|null} title null: it is no topic
     * @param {string|null} [own] its title until now: the Agenda Bot may have begun another one while somebody was typing
     */
    function changeTopic(title, own = null) {
        const isDone = canPut() && editor.changeLatest(title, own)
        if (isDone) begun.value = null
        lookAtTopic()
        return isDone
    }
    /**
     * See moveTopic() in useTextEditor, and passTopic() while others have the document open: what is divided may stand there twice then.
     * Only for whoever writes the call, who alone knows the sentences.
     */
    async function moveTopic(title, direction) {
        const current = attempt
        if (!editor.isOpenElsewhere()) await editor.hearOthers()
        if (current !== attempt || !canPut()) return REFUSED
        const step = editor.isOpenElsewhere() ? editor.passTopic(title, direction) : editor.moveTopic({ own: title }, direction)
        lookAtTopic()
        return step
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

    let wordsAt = 0
    function heard() {
        wordsAt = Date.now()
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
        await finishTopics()
        letGo()
        notes.close({ readsRest: !isHelping.value, isLeaving: isAway })
        await notes.settled(isAway ? PATIENCE_MS : MOVING_MS)
        // An agenda alone is no transcript
        const isEmpty = !isHelping.value && !isContinued && (editor.isUntouched() || agendaKeeper.isAlone())
        if (!isEmpty && !isHelping.value) agendaKeeper.finish(editor.isUntouched)
        if (isEmpty) {
            editor.destroyEditor()
            forgetRecord()
            if (await removeEmpty()) file.value = null
        } else {
            if (!isHelping.value) {
                editor.showAvatars(listDistinct(), [...people.speakers.value, ...call.listPeople().map(({ name, user }) => ({ name, assignedUser: user }))])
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

    /** Behind the last words: what somebody has asked for or typed until now */
    async function finishTopics() {
        if (isHelping.value) return ownAsked ? Promise.race([writeOwn(), sleep(PATIENCE_MS)]) : undefined
        await Promise.race([notes.refreshTopics(), sleep(PATIENCE_MS)])
        takeAsked()
        await Promise.race([Promise.all(taking.values()), sleep(PATIENCE_MS)])
        writeWaiting()
        for (const { title } of waitingTopics) tellError(t('scribe', 'The topic “{title}” could not be written into the transcript.', { title }, undefined, { escape: false, sanitize: false }))
        waitingTopics = []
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
            if (change) await notes.settled(MOVING_MS)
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

    /** … or saves the entry with what was settled later in its form */
    const correctEntry = (note, typed) => changeAfterwards(() => notes.correct(note, typed))

    /** The AI reads what was said since its last answer. After a reload that has to be looked up first. */
    async function readRest() {
        notes.aiState.value = 'working'
        if (!notes.readWords().length) await reopen()
        // Unless somebody has pressed "Cancel" meanwhile
        if (notes.aiState.value === 'working') notes.readRest()
    }

    const look = callLook()
    /** The AI reads the whole transcript once. Only when somebody has pressed the button: before that it gets nothing. */
    async function lookThrough() {
        const { fileId, title } = file.value
        // Others may have corrected something since, and after a reload nothing is known here
        await reopen()
        const passages = notes.listSpoken()
        if (file.value?.fileId !== fileId || state.value !== 'done') return
        if (!passages.length) return tellError(t('scribe', 'The text of this transcript could not be read.'))
        look.start(fileId, { title, passages, entries: notes.notes.value, language: certainLanguage(passages.map(({ text }) => text).join('\n')) })
    }
    let isShowing = false
    let againMs = AGAIN_MS
    /** Its answers are there, maybe since another conversation was open. They are read with the text as it is now. */
    async function showFound() {
        const { fileId } = file.value
        const isMine = () => stopShowing !== null && file.value?.fileId === fileId
        if (isShowing || look.find(fileId)?.state !== 'ready') return
        isShowing = true
        let isShown = false
        try {
            await reopen()
            const read = isMine() && notes.listSpoken().length ? look.take(fileId) : null
            if (read) {
                const found = await notes.addFound(read)
                // Unless somebody has pressed "Cancel" meanwhile
                if (look.find(fileId)) look.finish(fileId, found)
                isShown = true
            }
        } catch (err) {
            warn('What the AI has found could not be shown', err)
        } finally {
            isShowing = false
        }
        // The connection may be lost
        if (isShown) againMs = AGAIN_MS
        else if (isMine()) {
            setTimeout(() => { if (isMine()) showFound() }, againMs)
            againMs = Math.min(againMs * 2, LONGEST_AGAIN_MS)
        }
    }
    let stopShowing = null
    function hideLook() {
        stopShowing?.()
        stopShowing = null
    }
    /** Only for whoever wrote the transcript: the others see what is found as suggestions of that person */
    watch([state, () => file.value?.fileId], ([now, fileId]) => {
        hideLook()
        if (now !== 'done' || !fileId || isHelping.value) return
        stopShowing = showLook(fileId, showFound)
        showFound()
    })

    /**
     * Somebody else looks after the notes of the finished transcript from now on, see KeptNotes. If both did,
     * each would write over what the other has remembered.
     */
    function handOver() {
        news++
        hideLook()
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
        topic.value = begun.value = askedTopic.value = ownAsked = lastByBot = null
        waitingTopics = []
        topicTimes = []
        dividedFor = new Set()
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
        hideLook()
        letGo()
        announcement?.stop()
        notes.dispose()
        window.removeEventListener('beforeunload', warnBeforeLeaving)
    })

    return {
        notes, state, problem, step, file, provider, switchedFrom, isSilent, isBusy, time, live, agenda, agendaTitle,
        getTopicChoices: editor.getTopicChoices,
        topic, begun, askedTopic, beginTopic, cancelTopic, addTopic, keepTopic, takeTopicBack, getTopicTitle, getTopicElement, isOpenElsewhere: editor.isOpenElsewhere, changeTopic, moveTopic,
        /** Somebody has just told the bot to go on. Returns how to forget that again. */
        goOnAgenda: () => agendaKeeper?.goOn?.(),
        /** When the last words have arrived, see useNotIdle() */
        heardAt: () => wordsAt,
        audience, hasAudienceFailed, setAudience, isHelping, hasSaveFailed, seconds, startedAt: beganAt,
        start, join, stop, useOther, startNow: () => startNow(), restore, amend, accept, correct: correctEntry, readRest, handOver,
        /** See useLookThrough() */
        look, lookThrough,
        saveAgain: () => saveAgain(),
        /** While something is not stored: all of it, to copy */
        getText: editor.getContent,
        getSections: editor.getSections,
        getSectionElement: editor.getSectionElement,
        getMention: editor.getMention,
        countPlaces: editor.countPlaces,
        showNextPlace: editor.showNextPlace,
        focusText: editor.focusText,
        /** After the end: see what others have changed since then */
        reread: () => reopen(),
    }
}
