import axios from '@nextcloud/axios'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { computed, onScopeDispose, ref, watch } from 'vue'
import { findPresent } from '../talk/agendaTime.js'
import { cleanTitle, SAME_START_S } from '../utils/agendaDocument.js'
import { debug, warn } from '../utils/logger.js'
import { tellError, tellNews } from '../utils/tell.js'

const TIMEOUT_MS = 5000
/** The bot answers within a second or two, and the document follows. Afterwards nobody waits any longer. */
const ANSWER_MS = 15_000
/** The line has just changed: the second click of a double click, or a hand that trembles, would finish the next item as well */
const SETTLING_MS = 1000
/** Until an item is open again */
const AGAIN_MS = 1000
const LOOK_EVERY_MS = 60_000
/** The server tells a start in whole seconds. In doubt an item begins once more: that is off by a moment, an old start by minutes. */
const ROUNDED_S = 2

/** What the Agenda Bot knows, for everybody in the conversation. null if it does not listen there. Finished before this call: it stands nowhere in the transcript either. */
export async function askAgenda(token) {
    const { data } = await axios.get(generateUrl('/apps/scribe/api/talk/{token}/agenda', { token }), { timeout: TIMEOUT_MS })
    return data.isActive ? (data.items ?? []).filter(({ isOver }) => !isOver) : null
}

/** The one that runs, as the bot sees it: the one that was begun last */
const findRunning = (items) => items.filter(({ isDone, startedAgo }) => !isDone && startedAgo !== null).sort((a, b) => a.startedAgo - b.startedAgo)[0] ?? null

/**
 * Whether the line on the page means this item. The line may be some seconds old, people correct titles in the document, and numbers
 * change as soon as an item is moved or removed. So two of the three have to be the same.
 */
export function isSameItem(line, item, seconds) {
    const hasSameStart = line.at !== null && Math.abs(Math.max(0, seconds - item.startedAgo) - line.at) < SAME_START_S
    return [line.number === item.number, cleanTitle(item.title) === line.title, hasSameStart].filter(Boolean).length > 1
}

/**
 * Lead the agenda from the tab, with the same messages somebody would type in the chat: everybody sees them, and the Agenda Bot decides
 * who may. Never without the number, and that one is looked up right before: numbers change as soon as an item is moved, and with a
 * bare "done:" the second of two clicks would finish the next item.
 *
 * @param {object} options
 * @param {string} options.token
 * @param {() => Array<object>|null} options.getItems see readAgenda(). Only the bot marks the present one, never somebody who has typed an agenda.
 * @param {() => number} options.getSeconds since the transcript began
 * @param {(message: string, options: {isSilent: boolean}) => Promise<void>} options.sendMessage
 * @param {() => (() => void)|undefined} options.onClick what begins next begins in this second. Returns how to take that back.
 * @param {() => void} options.onDone the line shows something else now
 */
export function useAgendaDone({ token, getItems, getSeconds, sendMessage, onClick = () => {}, onDone = () => {} }) {
    const present = computed(() => findPresent(getItems()))
    /** Whether the bot listens here. Nobody else can tell its agenda from a typed one as long as no item is present. */
    const hasBot = ref(false)
    const isBusy = ref(false)
    let isSettling = false
    let isGone = false
    let wish = 0 // the latest one counts: the line may move while an older one still waits for the bot
    let waiting = null
    let settling = null
    let looking = null

    async function ask() {
        const items = await askAgenda(token)
        hasBot.value = items !== null
        return items
    }
    watch(() => Boolean(getItems()), (has) => {
        clearInterval(looking)
        if (!has) return
        const look = () => { if (!hasBot.value) ask().catch(err => debug('Could not ask for the Agenda Bot', err)) }
        look()
        // It may be switched on during the call
        looking = setInterval(look, LOOK_EVERY_MS)
    }, { immediate: true })

    function rest() {
        clearTimeout(waiting)
        isBusy.value = false
    }
    // Also if somebody else was faster. The title alone may only have been corrected.
    watch(() => present.value && `${present.value.number} ${present.value.at} ${present.value.mark}`, () => {
        isSettling = true
        clearTimeout(settling)
        settling = setTimeout(() => { isSettling = false }, SETTLING_MS)
        if (!isBusy.value) return
        rest()
        onDone()
    })
    onScopeDispose(() => {
        isGone = true
        for (const timer of [waiting, settling]) clearTimeout(timer)
        clearInterval(looking)
    })

    const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))
    /** One click at a time. Whoever chooses an item has read its name, so only the tick rests for a moment. work returns what to say if nothing has come of it, otherwise the line is waited for. */
    async function lead(work) {
        if (isBusy.value) return
        isBusy.value = true
        const own = ++wish
        const isOld = () => isGone || own !== wish
        const forget = onClick()
        let news = null
        try {
            news = await work(isOld)
        } catch (err) {
            warn('The agenda could not go on', err)
            // They have chosen something else since, and its second is the one that counts now
            if (own !== wish) return
            rest()
            forget?.()
            return tellError(err.news ?? t('scribe', 'This did not work. The agenda is as it was. Please try again.'))
        }
        // The line was faster than the answer
        if (!isBusy.value || isOld()) return
        const giveUp = (message) => {
            rest()
            forget?.()
            tellNews(message)
        }
        if (news) return giveUp(news)
        waiting = setTimeout(() => giveUp(t('scribe', 'The Agenda Bot has not answered yet. You can look into the chat, or try again.')), ANSWER_MS)
    }
    /** For the bot, not for people: a notification would only disturb them during the meeting */
    const command = (message) => sendMessage(message, { isSilent: true })
    const hasChanged = () => t('scribe', 'The agenda has just changed. Nothing was sent.')
    const isOff = () => t('scribe', 'The Agenda Bot does not listen in this conversation any more. Nothing was sent.')

    /** The present one is finished, and the bot goes on */
    const finish = () => present.value && !isSettling && lead(async () => {
        const line = present.value
        const items = await ask()
        if (!items) return isOff()
        const running = findRunning(items)
        if (!running || !line || !isSameItem(line, running, getSeconds())) return hasChanged()
        await command(`done: ${running.number}`)
    })

    /** To an item of ask(). The one that is left stays open, and a finished one has to be opened again first. */
    const goTo = ({ id, isDone }) => lead(async (isOld) => {
        const find = async () => {
            const items = await ask()
            return items && { item: items.find(item => item.id === id), running: findRunning(items) }
        }
        let now = await find()
        if (isOld()) return
        if (!now) return isOff()
        // Finished by somebody else since the list was opened: nobody has asked to open it again
        if (!now.item || now.running?.id === id || (now.item.isDone && !isDone)) return hasChanged()
        if (now.item.isDone) {
            const openedAt = Date.now()
            await command(`reopen: ${now.item.number}`)
            const until = Date.now() + ANSWER_MS
            do {
                if (Date.now() > until) return t('scribe', 'The Agenda Bot has not answered yet. You can look into the chat, or try again.')
                await sleep(AGAIN_MS)
                now = await find().catch(() => null)
                if (isOld()) return
            } while (!now?.item || now.item.isDone)
            // Somebody else has gone there as well: the bot would begin its time once more. Up to 1.7.1 it also leaves an opened item its
            // old start, so without another one it seems to run at once: then it has to begin anew, otherwise it has no topic.
            if (now.running?.id === id && now.running.startedAgo < (Date.now() - openedAt) / 1000 - ROUNDED_S) return
            // Two messages: if the second one fails, something has happened all the same
            return command(`next: ${now.item.number}`).catch((err) => {
                throw Object.assign(err, { news: t('scribe', '“{title}” is open again, but the agenda has not gone there. Please choose it once more.', { title: now.item.title }, undefined, { escape: false, sanitize: false }) })
            })
        }
        await command(`next: ${now.item.number}`)
    })

    return { present, hasBot, isBusy, ask, finish, goTo, findRunning }
}
