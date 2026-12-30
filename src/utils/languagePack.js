import { shallowRef } from 'vue'
import { isFirefox } from './browserPack.js'
import { checkWebSpeechAvailability, installWebSpeechLanguage } from './webSpeech.js'

/** If something else can take over, nobody has to wait as long for the language pack as without it */
const SHORT_WAIT_MS = 20_000
/** Without anything else, for a browser that does not say whether it is loading at all */
export const LONG_WAIT_MS = 45_000
/** … and for one that is loading. With 1 Mbit/s, the German one (110 MB) was not there after 19 minutes: a new Chrome loads
 *  other things beside it. English has 150 MB. People can cancel at any time. */
const LOADING_WAIT_MS = 30 * 60_000
/** Meanwhile it goes on by itself. For so long the page looks whether the pack has come. */
export const FOLLOW_MS = 60 * 60_000
const LOOK_MS = 2000
/** A browser that has not answered is not asked again for so long, as long as there is something else. Firefox only answers
 *  when all of it is there, or when somebody has said no. */
const FORGET_AFTER_MS = 24 * 3600_000
const KEY = 'scribe-language-pack-unanswered'

/** The languages somebody has asked for in this browser, and not refused */
const ASKED_KEY = 'scribe-language-pack-asked'

function read(key) {
    try {
        return JSON.parse(localStorage.getItem(key)) ?? {}
    } catch {
        return {}
    }
}
function remember(language, isUnanswered) {
    try {
        const { [language]: before, ...others } = read(KEY)
        localStorage.setItem(KEY, JSON.stringify(isUnanswered ? { ...others, [language]: Date.now() } : others))
    } catch {
        // Then it is asked again every time
    }
}
function rememberAsked(language, isAsked) {
    try {
        localStorage.setItem(ASKED_KEY, JSON.stringify({ ...read(ASKED_KEY), [language]: isAsked }))
    } catch {
        // Then nobody looks before the next click
    }
}
/**
 * Whether the browser may be asked for the state of this pack without a reason. As long as the model is missing, Firefox asks a
 * server of Mozilla every time (model-hub.mozilla.org), so not before somebody wants it. install() asks nobody until people have
 * said yes, and a model that is there is found without the network.
 */
export const mayLook = (language) => !isFirefox() || read(ASKED_KEY)[language] === true

/** Whether this browser was asked for the pack a short time ago, and it did not come */
export const wasUnanswered = (language) => Date.now() - (read(KEY)[language] ?? -Infinity) < FORGET_AFTER_MS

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
const loads = new Map() // language → { work, state }, as long as the browser may still be loading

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
 * @returns {Promise<'ready'|'failed'>}
 */
export function loadPack(language, { asksAgain = false } = {}) {
    const known = loads.get(language)
    if (known) {
        if (asksAgain) known.ask()
        return known.work
    }
    const begun = Date.now()
    const load = { state: 'unsure', ...askBrowser(language) }
    rememberAsked(language, true)
    loads.set(language, load)
    const isKnown = () => loads.get(language) === load
    const show = (state) => {
        load.state = state
        if (isKnown() && pack.value?.state !== state) pack.value = { language, isAwaited: pack.value?.language === language && pack.value.isAwaited, state }
    }
    pack.value = null
    show('unsure')
    load.work = follow(language, show, load).then((state) => {
        show(state)
        if (state === 'ready') remember(language, false)
        // Refused. After an hour without an answer it may still be loading.
        else if (Date.now() - begun < FOLLOW_MS) rememberAsked(language, false)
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
        installWebSpeechLanguage(language, FOLLOW_MS).then((is) => {
            open--
            if (!is && open) return
            answer = is
            tell()
        })
    }
    ask()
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
        if (isFirefox() && asked.answer() === false) return 'failed'
        const status = await checkWebSpeechAvailability(language)
        const answer = asked.answer()
        if (status === 'available') return 'ready'
        if (status === 'downloading') show('loading')
        else if (answer === false || (answer && ++looks > 1)) return 'failed'
    }
    return 'failed'
}

/**
 * Get the recognizer of the browser ready for a language. The browser loads its language pack only once, on every computer.
 *
 * @param {string} language as in BCP 47
 * @param {object} options
 * @param {() => void} options.onLoading people have to wait for the language pack
 * @param {boolean} options.canWait false during a recording: the pack is loaded beside it then
 * @param {Promise<any>|any} options.hasOther whether something else can take over. Not awaited first: the browser only loads
 *   something shortly after a click.
 * @param {Promise<'skipped'|'cancelled'>} options.until nobody wants to wait any longer
 * @returns {Promise<null|'no-recognizer'|'no-language'|'no-pack'|'pack-late'>} null: it can be used. Otherwise why not.
 *   'pack-late': it may still come
 */
export async function prepareRecognizer(language, { onLoading = () => {}, canWait = true, hasOther = false, until = new Promise(() => {}) } = {}) {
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
    if (!canWait) return 'pack-late'
    onLoading()
    const begun = Date.now()
    let patience = LONG_WAIT_MS
    Promise.resolve(hasOther).then((is) => { if (is) patience = SHORT_WAIT_MS })
    let timer
    const isTooLong = new Promise((resolve) => {
        timer = setInterval(() => {
            const isLoading = patience === LONG_WAIT_MS && loads.get(language)?.state === 'loading'
            if (Date.now() - begun >= (isLoading ? LOADING_WAIT_MS : patience)) resolve('late')
        }, 1000)
    })
    const end = await Promise.race([work, isTooLong, until])
    clearInterval(timer)
    if (end === 'ready') return null
    if (end !== 'cancelled') remember(language, true)
    return end === 'failed' ? 'no-pack' : 'pack-late'
}
