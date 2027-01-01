import { computed, nextTick, onBeforeUnmount, provide, reactive, ref, shallowRef, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { announce } from '../utils/announce.js'
import { tellError } from '../utils/tell.js'
import { tellStep, whyNoStep } from '../utils/topicMoveWords.js'
import { NO_CHOICES, proposalOf } from '../utils/topics.js'
import { Direction, LIMIT } from '../utils/topicSteps.js'

const plain = { escape: false, sanitize: false }
/** As long as that the last topic can be moved or taken back with one click. Afterwards its title leads to the form. */
const STEPS_MS = 60_000
const LOOK_MS = 1000

/**
 * New topics in the tab in Talk, for KindButtons: the form, and what can be done with the last one.
 *
 * As in the app, but without messages: they would lie over the call. What they offer there stands beside the title here. It also
 * comes when the Agenda Bot has begun a topic and nobody has pressed anything, so it never comes under the mouse or the focus.
 *
 * @param {object} options
 * @param {ReturnType<import('./useCallSession.js').useCallSession>} options.session
 * @param {import('vue').Ref<boolean>} options.isActive whether something can be written right now
 * @param {() => HTMLElement} options.getTab
 * @param {(title: string) => void} options.showTopic where it stands in the text
 */
export function useCallTopics({ session, isActive, getTab, showTopic = () => {} }) {
    /** { title, choices, isProposed, own, takesFocus, backTo, at }, see TopicField */
    const form = ref(null)
    /** { title, own, takesFocus, backTo } for the one that stands there. own: its title until now */
    const changing = ref(null)
    const steps = ref(null) // { title, canGoBack, isLimit, canMove, isPassage: others have the document open, see passSection() }
    const waiting = shallowRef(null) // steps that would come under the mouse
    let until = 0

    const find = (what) => [...getTab().querySelectorAll(what)].find(element => element.checkVisibility?.({ visibilityProperty: true }) ?? true)
    /** Somebody is about to press something in this line, or is at it */
    const isInUse = () => Boolean(find('.kinds__label')?.matches(':hover') || find('.kinds__label')?.contains(document.activeElement))

    const isPassage = () => session.isOpenElsewhere?.() ?? false
    function offer(next) {
        waiting.value = null
        steps.value = next && { ...next, isPassage: isPassage() }
        until = Date.now() + STEPS_MS
    }
    const timer = setInterval(() => {
        if (waiting.value && !isInUse()) offer(waiting.value)
        else if (steps.value && Date.now() >= until && !isInUse()) steps.value = null
        else if (steps.value && steps.value.isPassage !== isPassage()) steps.value = { ...steps.value, isPassage: !steps.value.isPassage }
    }, LOOK_MS)
    onBeforeUnmount(() => clearInterval(timer))

    watch(() => session.begun?.value, (begun) => {
        if (!begun) return offer(null)
        const next = { title: begun.title, canGoBack: false, isLimit: false, canMove: begun.canMove }
        // By hand it was this person, and the form has just gone
        if (begun.isByBot && isInUse()) {
            steps.value = null
            waiting.value = next
        } else offer(next)
    })
    // Somebody has changed or removed it in the text, or begun another one there
    watch(() => session.topic?.value, (latest) => {
        const { title } = steps.value ?? waiting.value ?? {}
        if (title && !latest?.endsWith(title)) offer(null)
    })

    /** @param {HTMLElement|null} backTo for whoever has opened it with a key. null: back to its button */
    function open(backTo = null) {
        if (form.value || hasChanged()) return goOn()
        changing.value = null
        const own = session.beginTopic()
        // Read once: nothing changes under the mouse while the form is open
        const choices = session.getTopicChoices?.() ?? NO_CHOICES
        form.value = { title: proposalOf(choices), choices, isProposed: true, own, at: own.at, takesFocus: true, backTo }
    }
    /** What Scribe has proposed itself is nothing anybody could lose */
    const hasTyped = () => Boolean(form.value?.title.trim()) && !form.value.isProposed
    const hasChanged = () => changing.value !== null && changing.value.title.trim() !== changing.value.own
    const goOn = () => find('.topic input, .change input')?.focus({ preventScroll: true })

    async function close(what) {
        const { backTo } = form.value ?? changing.value ?? {}
        form.value = changing.value = null
        await nextTick()
        const next = backTo ?? find(what) ?? find('[data-topic]') ?? getTab()
        next.focus({ preventScroll: true })
    }
    function cancel() {
        if (form.value) session.cancelTopic(form.value.own)
        return close(form.value ? '[data-topic]' : '[data-topic-change]')
    }
    const didNotWork = () => tellError(t('scribe', 'This did not work just now. Nothing was changed.'))

    function save() {
        if (changing.value) return rename()
        if (!form.value) return // the second click of a double click
        const title = form.value.title.trim()
        if (!title) return cancel()
        // While its connection is lost, Text takes no changes. What was typed stays.
        if (!session.addTopic(form.value.own, title)) return didNotWork()
        announce(session.askedTopic?.value
            ? t('scribe', '“{title}” is on its way …', { title }, undefined, plain)
            : t('scribe', 'Topic “{title}” is in the transcript.', { title }, undefined, plain))
        return close('[data-topic]')
    }
    function change() {
        // Below an H3 only its own title is changed
        const title = session.getTopicTitle?.() ?? session.topic.value
        if (!title) return
        offer(null)
        changing.value = { title, own: title, takesFocus: true, backTo: null }
    }
    function rename() {
        const title = changing.value.title.trim()
        if (title && hasChanged() && !session.changeTopic(title, changing.value.own)) return didNotWork()
        return close('[data-topic-change]')
    }
    function remove() {
        if (!session.changeTopic(null, changing.value.own)) return didNotWork()
        announce(t('scribe', 'The topic is removed. What was said stays.'))
        return close('[data-topic]')
    }
    async function takeBack() {
        const isDone = session.takeTopicBack()
        offer(null)
        if (!isDone) return didNotWork()
        announce(t('scribe', 'The topic is removed. What was said stays.'))
        await nextTick()
        find('[data-topic]')?.focus({ preventScroll: true })
    }

    let isMoving = false
    async function move(direction) {
        if (!steps.value || isMoving) return
        const { title, canGoBack } = steps.value
        isMoving = true
        const step = await session.moveTopic(title, direction).finally(() => { isMoving = false })
        if (steps.value?.title !== title) return
        if (typeof step === 'string') {
            offer({ ...steps.value, canGoBack, isLimit: step === LIMIT && direction === Direction.EARLIER })
            return tellError(whyNoStep(step))
        }
        offer({ ...steps.value, canGoBack: step.canGoBack, isLimit: false })
        // The button back goes with the last step, and with it the focus
        if (!step.canGoBack && document.activeElement?.matches('[data-step="later"]')) nextTick(() => find('[data-step="earlier"]')?.focus({ preventScroll: true }))
        announce(tellStep(title, step))
        showTopic(title)
    }

    // The call ends while somebody is typing: nobody can press Enter any more
    watch(() => session.state.value, (state, before) => {
        if (before !== 'recording') return
        if (hasTyped()) session.keepTopic(form.value.own, form.value.title)
        form.value = changing.value = null
        offer(null)
    }, { flush: 'sync' })

    provide('scribeTopics', reactive({
        isActive, form, changing, steps,
        latest: computed(() => session.topic?.value ?? null),
        asked: computed(() => session.askedTopic?.value ?? null),
        open: () => open(), save, cancel, move, change, remove, takeBack,
    }))

    return {
        open,
        /** Something is typed in its form. Whoever presses another letter goes on there. */
        isTyping: () => hasTyped() || changing.value !== null,
        goOn,
        /** Nothing is typed there, and somebody wants something else */
        leave() {
            if (form.value) session.cancelTopic(form.value.own)
            form.value = changing.value = null
        },
    }
}
