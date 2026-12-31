import { shallowRef } from 'vue'
import { asksFirst, isFirefox, surelyAsks } from './browserPack.js'
import { ASK_AGAIN_MS, FOLLOW_MS, FORGET_AFTER_MS, LOADING_WAIT_MS, LONG_WAIT_MS, LOOK_MS, OTHER_MS, REFUSED_FOR_MS, SHORT_WAIT_MS } from './startLimits.js'
import { checkWebSpeechAvailability, installWebSpeechLanguage } from './webSpeech.js'

const KEY = 'scribe-language-pack-unanswered'
/** Languages for which somebody has said no, and when */
const REFUSED_KEY = 'scribe-language-pack-refused'
/** Languages for which a recording has begun without the pack */
const AWAITED_KEY = 'scribe-language-pack-awaited'

/** The languages somebody has asked for in this browser, and not refused */
const ASKED_KEY = 'scribe-language-pack-asked'

function read(key) {
    try {
        return JSON.parse(localStorage.getItem(key)) ?? {}
    } catch {
        return {}
    }
}
/** @param {any} value undefined: forget it. Without storage nothing is remembered, everything else works. */
function write(key, language, value) {
    try {
        localStorage.setItem(key, JSON.stringify({ ...read(key), [language]: value }))
    } catch {
        // see above
    }
}
const remember = (language, isUnanswered) => write(KEY, language, isUnanswered ? Date.now() : undefined)
const rememberAsked = (language, isAsked) => write(ASKED_KEY, language, isAsked)

/**
 * Whether the browser may be asked for the state of this pack without a reason. As long as the model is missing, Firefox asks a
 * server of Mozilla every time (model-hub.mozilla.org), so not before somebody wants it. install() asks nobody until people have
 * said yes, and a model that is there is found without the network.
 */
export const mayLook = (language) => !isFirefox() || read(ASKED_KEY)[language] === true

/** Whether this browser was asked for the pack a short time ago, and it did not come */
export const wasUnanswered = (language) => Date.now() - (read(KEY)[language] ?? -Infinity) < FORGET_AFTER_MS
/** … or somebody has said no. Only the settings offer it then. */
export const wasInVain = (language) => wasUnanswered(language) || Date.now() - (read(REFUSED_KEY)[language] ?? -Infinity) < REFUSED_FOR_MS

/** @returns {boolean} once, if recordings had to begin without this pack before: people do not know yet that it has come */
export function takeArrival(language) {
    const isNew = read(AWAITED_KEY)[language] === true
    if (isNew) write(AWAITED_KEY, language, undefined)
    return isNew
}

/** Somebody has asked for the pack in the settings. Until it is there, a recording takes something else at once, if there is anything. */
export const expectLate = (language) => remember(language, true)

export const needsPack = (status) => ['downloadable', 'downloading'].includes(status)

/** Two languages nearly every recognizer has: one that offers neither does not work at all, for example because Chrome has switched it off */
const USUAL = ['en-US', 'de-DE']

/**
 * The pack somebody has waited for, for the pages that tell people about it:
 * 'loading' (the browser says so), 'unsure' (it has not answered), 'ready', 'failed'
 *
 * @type {import('vue').ShallowRef<{language: string, state: string, isAwaited: boolean}|null>}
 */
export const pack = shallowRef(null)
const loads = new Map() // language → { work, state, show }, as long as the browser may still be loading

/** Somebody did not wait until it was there, and wants to know when it is */
export function followPack() {
    if (pack.value) pack.value = { ...pack.value, isAwaited: true }
}
export function forgetPacks() {
    loads.clear()
    pack.value = null
}

/**
 * Let the browser load its pack. It goes on whatever people do meanwhile, and is not asked twice while it is loading.
 *
 * @param {boolean} options.asksAgain somebody has pressed a button, and the browser does not say that it is loading: the first
 *   time may have come too late after the click, or without a network
 * @returns {Promise<'ready'|'failed'|'unsure'>} unsure: there is no answer yet, and nobody looks any more
 */
export function loadPack(language, { asksAgain = false } = {}) {
    const known = loads.get(language)
    if (known) {
        if (asksAgain) known.ask()
        return known.work
    }
    const load = { state: 'unsure', ...askBrowser(language) }
    rememberAsked(language, true)
    loads.set(language, load)
    const isKnown = () => loads.get(language) === load
    const show = (state) => {
        load.state = state
        if (isKnown() && pack.value?.state !== state) pack.value = { language, isAwaited: pack.value?.language === language && pack.value.isAwaited, state }
    }
    load.show = show
    pack.value = null
    show('unsure')
    load.work = follow(language, show, load).then((state) => {
        show(state)
        if (state === 'ready') {
            remember(language, false)
            write(REFUSED_KEY, language, undefined)
        } else if (state === 'failed') {
            rememberAsked(language, false)
            // A lost connection gives the same answer as a person
            load.isRefused = load.answer() === false && navigator.onLine !== false
            if (asksFirst() && load.isRefused) write(REFUSED_KEY, language, Date.now())
        }
        if (isKnown()) loads.delete(language)
        return state
    })
    return load.work
}

/** A refusal only counts if no other request is still open */
function askBrowser(language) {
    let open = 0
    let answer = null
    let tell
    let answered
    const ask = () => {
        answer = null
        answered = new Promise((resolve) => { tell = resolve })
        open++
        // Longer than anybody looks: afterwards "no" would mean something else
        installWebSpeechLanguage(language, 2 * FOLLOW_MS).then((is) => {
            open--
            if (!is && open) return
            answer = is ?? 'error'
            tell()
        })
    }
    ask()
    // null: none yet. 'error': nobody was asked
    return { ask, answer: () => answer, answered: () => answered }
}

/** install() may never answer, and may answer although nothing is there. So only available() counts. */
async function follow(language, show, asked) {
    const begun = Date.now()
    let looks = 0 // after the answer
    while (Date.now() - begun < FOLLOW_MS) {
        const pause = new Promise(resolve => setTimeout(resolve, LOOK_MS))
        await (asked.answer() === null ? Promise.race([pause, asked.answered()]) : pause)
        // It answers when all of it is there, or when somebody has said no. Until then every look would go to Mozilla.
        if (isFirefox() && asked.answer() === null) continue
        if (isFirefox() && [false, 'error'].includes(asked.answer())) return 'failed'
        const status = await checkWebSpeechAvailability(language)
        const answer = asked.answer()
        if (status === 'available') return 'ready'
        if (status === 'downloading') show('loading')
        else if (answer === false || answer === 'error' || (answer && ++looks > 1)) return 'failed'
    }
    return 'unsure'
}

/** @returns {boolean|undefined} whether Whisper can take over, from the answer of findModel(). undefined: nobody can say it right now */
export const isThere = (model) => ({ ready: true, missing: false })[model]

/**
 * A slow server does not say in time what is there. It is asked until it does.
 *
 * @param {() => Promise<any>} ask undefined: not known
 * @param {Promise<any>} first its first answer
 * @param {() => boolean} isOver nobody wants to know any more
 */
export async function whenKnown(ask, first, isOver) {
    let answer = await first
    while (answer === undefined && !isOver()) {
        await new Promise(resolve => setTimeout(resolve, ASK_AGAIN_MS))
        if (!isOver()) answer = await ask()
    }
    return answer
}

/**
 * Get the recognizer of the browser ready for a language. The browser loads its language pack only once, on every computer.
 *
 * @param {string} language as in BCP 47
 * @param {object} options
 * @param {() => void} options.onLoading people have to wait for the language pack
 * @param {boolean} options.canWait false during a recording: the pack is loaded beside it then
 * @param {Promise<any>|any} options.hasOther whether something else can take over. undefined: not known, which is not the same as
 *   nothing: only without anything else the wait is long. Not awaited first: the browser only loads
 *   something shortly after a click. If it asks somebody before, nobody waits for the answer then.
 * @param {Promise<any>} options.knownOther the same, once it is certain, see whenKnown()
 * @param {Promise<'skipped'|'cancelled'>} options.until nobody wants to wait any longer
 * @returns {Promise<null|'no-recognizer'|'no-language'|'no-pack'|'pack-late'>} null: it can be used. Otherwise why not.
 *   'pack-late': it may still come
 */
export async function prepareRecognizer(language, { onLoading = () => {}, canWait = true, hasOther = false, knownOther = hasOther, until = new Promise(() => {}) } = {}) {
    let isOver = false
    until.then(() => { isOver = true })
    const status = await checkWebSpeechAvailability(language)
    if (status === 'available') {
        if (pack.value?.language === language) pack.value = null
        rememberAsked(language, true)
        return null
    }
    if (!needsPack(status)) {
        const others = await Promise.all(USUAL.map(other => checkWebSpeechAvailability(other)))
        return others.some(other => other !== 'unavailable') ? 'no-language' : 'no-recognizer'
    }
    // Cancelled while the browser was looking
    if (isOver) return 'pack-late'
    const work = loadPack(language, { asksAgain: canWait && status !== 'downloading' })
    const load = loads.get(language)
    // Somebody has said yes already
    if (status === 'downloading') load?.show('loading')
    if (!canWait) return 'pack-late'
    const begun = Date.now()
    /** The recording begins without the pack, and it may come later */
    const goWithout = () => {
        remember(language, true)
        write(AWAITED_KEY, language, true)
        // Nobody has said no: then the next recording asks again
        work.then((state) => { if (state === 'failed' && !load?.isRefused) remember(language, false) })
        return 'pack-late'
    }
    if (asksFirst() && await Promise.race([hasOther, new Promise(resolve => setTimeout(resolve, OTHER_MS))])) return goWithout()
    onLoading()
    let patience = LONG_WAIT_MS
    let isAlone = false // certainly
    let take
    const taken = new Promise((resolve) => { take = resolve })
    const learn = (is) => {
        if (is) {
            patience = SHORT_WAIT_MS
            // Nobody waits there for the answer to a question, also if it took a while to find that out
            if (asksFirst()) take('other')
        } else if (is !== undefined) isAlone = true
    }
    Promise.resolve(hasOther).then(learn)
    Promise.resolve(knownOther).then(learn)
    let timer
    const isTooLong = new Promise((resolve) => {
        timer = setInterval(() => {
            // Firefox never says that it is loading. A browser nobody has tried may never answer at all.
            const isLoading = patience === LONG_WAIT_MS && ((surelyAsks() && isAlone) || loads.get(language)?.state === 'loading')
            if (Date.now() - begun >= (isLoading ? LOADING_WAIT_MS : patience)) resolve('late')
        }, 1000)
    })
    const end = await Promise.race([work, isTooLong, taken, until])
    clearInterval(timer)
    if (end === 'ready') return null
    if (end === 'other') return goWithout()
    if (end !== 'cancelled') remember(language, !(end === 'failed' && asksFirst() && !load?.isRefused))
    return end === 'failed' ? 'no-pack' : 'pack-late'
}
