<template>
    <div class="topic-here">
        <!-- It lies above the text and moves with it, and nothing else moves because of it -->
        <button
            v-if="spot && canBegin && !chosen"
            ref="button"
            type="button"
            class="topic-here__button"
            :style="{ left: `${spot.left}px`, top: `${spot.top}px`, visibility: spot.isMeasured ? undefined : 'hidden' }"
            @mousedown.prevent
            @click="open">
            <PlusIcon :size="16" />
            {{ t('scribe', 'New topic') }}
        </button>
        <!-- Beside the heading of a topic stands the same as below the timeline, as long as that is not in sight. Tab leads from the heading to it, and back. -->
        <div
            v-if="spot && canBegin && chosen"
            ref="tools"
            role="group"
            class="topic-here__tools"
            :aria-label="t('scribe', 'Topic “{title}”', { title: chosen.own }, undefined, plain)"
            :style="{ left: `${spot.left}px`, top: `${spot.top}px`, visibility: spot.isMeasured ? undefined : 'hidden' }"
            @mousedown.prevent
            @keydown.esc.stop.prevent="backToText"
            @mouseleave="() => timeline.showsActions && giveWay({ isLeft: true })"
            @focusout="leaveTools">
            <button type="button" @click="rename">{{ t('scribe', 'Rename') }}</button>
            <button type="button" @click="remove">{{ t('scribe', 'Remove') }}</button>
            <template v-if="timeline.canMove">
                <button v-for="(label, direction) in stepLabels(timeline.reach.isPassage)" :key="direction" type="button" :data-step="direction" :aria-disabled="String(!timeline.reach[direction])" :title="stepHint(timeline.reach, direction)" @click="step(direction)">{{ label }}</button>
            </template>
            <HearButton class="topic-here__hear" :from="chosen.start" :to="chosen.end" :says-none="false" is-short />
        </div>
        <span class="hidden-visually" role="status">{{ spoken }}</span>
        <div v-if="form && canBegin" :key="form.key" class="topic-here__anchor" :style="form.style">
            <!-- The focus goes to the cursor, see focusText, and not to wherever it was before -->
            <NcPopover :shown="true" :triggers="[]" popup-role="dialog" placement="bottom-start" shift-cross-axis :set-return-focus="false" @update:shown="isShown => isShown || close()">
                <template #trigger><span /></template>
                <form class="topic-here__form" @submit.prevent="save" @keydown.esc.stop.prevent="close" @focusin="focusField">
                    <label :for="fieldId">{{ form.place ? labelOf(form.place) : t('scribe', 'Name of the topic') }}</label>
                    <p v-if="form.place?.isPassage" :id="`${fieldId} why`" class="topic-here__why">{{ whyPassage() }}</p>
                    <TopicField :id="fieldId" ref="field" v-model="title" :choices="form.choices" :is-readonly="isSaving" is-beside />
                    <div>
                        <NcButton type="submit" variant="primary" :disabled="!title.trim()">{{ isSaving ? t('scribe', 'Saving …') : t('scribe', 'Save') }}</NcButton>
                        <NcButton variant="tertiary" @click="close">{{ t('scribe', 'Cancel') }}</NcButton>
                    </div>
                </form>
            </NcPopover>
        </div>
    </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcPopover } from '@nextcloud/vue'
import PlusIcon from 'vue-material-design-icons/Plus.vue'
import HearButton from './HearButton.vue'
import TopicField from './TopicField.vue'
import { besideLine } from '../utils/besideLine.js'
import { focusOn, isWithMouse } from '../utils/focus.js'
import { scrollerOf } from '../utils/keepPlace.js'
import { tellError, tellNews } from '../utils/tell.js'
import { labelOf, stepHint, stepLabels, tellAdded, whyNoTopic, whyPassage, whyTaken } from '../utils/topicMoveWords.js'
import { NO_CHOICES, proposalOf } from '../utils/topics.js'
import { SHARED } from '../utils/topicSteps.js'

/**
 * A topic begins exactly where somebody has put the cursor in the text, or where what they have marked begins: a small button beside that
 * line, and a form right there. Without a mouse the letter for a new topic does the same, after Esc has led out of the text.
 * In the heading of a topic there is what can be done with it, the same as below the timeline, which does it. Only where that is closed or
 * out of sight: twice was too much (user, 2027-01-01).
 */
const props = defineProps({
    /** Element around the text editor */
    document: { type: Object, required: true },
    /** … and around that, which scrolls it. The button lies in there. */
    holder: { type: Object, default: null },
    /** False for whoever may only read, or while a better text is on its way */
    canBegin: { type: Boolean, default: false },
    /** () => the place of the cursor, see findTopicPlace(), or null */
    getPlace: { type: Function, required: true },
    /** (place) => { top, bottom, left } of its first letter in the window, or null */
    getRect: { type: Function, required: true },
    /** Those that stand in the text, see listTopics() */
    getTopics: { type: Function, required: true },
    /** (pos) => the agenda, see readChoices() */
    getChoices: { type: Function, default: () => NO_CHOICES },
    /** () => the topic in whose heading the cursor stands, or null */
    getTopic: { type: Function, default: () => null },
    /** TranscriptOverview: what can be done with a topic, and which one is chosen. Null: there is none */
    timeline: { type: Object, default: null },
    /** The cursor goes into its heading, which stands somewhere else now */
    toTopic: { type: Function, default: () => {} },
    /** … or to what was said, where a heading was */
    toSpoken: { type: Function, default: () => {} },
    /** (place, title), see addTopicAt() in useSession */
    addTopic: { type: Function, required: true },
    /** Back to the cursor */
    focusText: { type: Function, required: true },
})
/** place: whether the cursor stands somewhere in the text where a topic could begin */
const emit = defineEmits(['place'])

const plain = { escape: false, sanitize: false } // Vue escapes text itself
const button = ref(null)
const tools = ref(null)
/** { left, top, isMeasured } in the measures of the holder */
const spot = shallowRef(null)
const form = shallowRef(null)
const title = ref('')
const field = ref(null)
const fieldId = useId()
const isSaving = ref(false)
let count = 0
/** The same one as in the timeline. It is only chosen there as long as the cursor stands in its heading. */
const chosen = computed(() => props.timeline?.isFromText ? props.timeline.chosenTopic ?? null : null)
/** For a screen reader: the buttons come without the focus */
const spoken = ref('')

const isFreePlace = place => place !== null && !(place.isBegin && props.getTopics().some(({ section }) => section === place.section.pos))
function findPlace() {
    const place = props.canBegin ? props.getPlace() : null
    // With others in the document it can only begin where one begins already: then the button says so, see open()
    return isFreePlace(place) || place?.isPassage ? place : null
}
function chooseTopic() {
    const topic = props.canBegin && props.timeline?.canEditTopics ? props.getTopic() : null
    if (topic || props.timeline?.isFromText) props.timeline.chooseInText(topic, way)
    return chosen.value && { pos: chosen.value.pos, at: 0 }
}

const REST_MS = 300
let timer = null
let pointer = null
let isPressed = false
function hide() {
    clearTimeout(timer)
    spot.value = null
}
function showSoon() {
    clearTimeout(timer)
    timer = setTimeout(show, REST_MS)
}
/** @param {object} options isAgain: it has only moved, and the mouse is on one of its buttons */
async function show({ isAgain = false } = {}) {
    const isThere = isAgain || props.document.contains(document.activeElement)
    const place = isThere && !form.value ? findPlace() ?? chooseTopic() : null
    emit('place', place !== null)
    const rect = place && props.getRect(place.cursor ?? place)
    if (place && !chosen.value) leaveTopic()
    spoken.value = chosen.value && !isWithMouse() ? t('scribe', 'Press Tab to rename, move or remove this topic.') : ''
    // Only now the timeline knows whether its own buttons are in sight
    if (chosen.value) await nextTick()
    if (!rect || !props.holder) return hide()
    if (chosen.value && props.timeline.showsActions && giveWay()) return
    // How wide it is depends on the language
    if (!isAgain || !spot.value) spot.value = { left: 0, top: 0, isMeasured: false }
    await nextTick()
    const box = tools.value ?? button.value
    if (!box || !spot.value) return
    const own = props.holder.getBoundingClientRect()
    const rects = list => [...list].filter(({ width }) => width > 0)
    const selection = window.getSelection()
    const paragraph = rect.element ?? null
    const textOf = (element) => {
        if (!element) return []
        const all = document.createRange()
        all.selectNodeContents(element)
        return rects(all.getClientRects?.() ?? [])
    }
    const { left, top } = besideLine({
        line: { left: rect.left, right: rect.left + 1, top: rect.top, bottom: rect.bottom },
        texts: textOf(paragraph),
        around: chosen.value && paragraph ? [paragraph.previousElementSibling, paragraph.nextElementSibling].flatMap(textOf) : null,
        marked: selection?.rangeCount && !selection.isCollapsed ? rects(selection.getRangeAt(0).getClientRects?.() ?? []) : [],
        column: { left: own.left, right: own.left + props.holder.clientWidth, top: Math.max(own.top, 0), bottom: Math.min(own.bottom, window.innerHeight) },
        size: { width: box.offsetWidth, height: box.offsetHeight },
        pointer: isWithMouse() && !isAgain ? pointer : null,
    })
    spot.value = { left: left - own.left + props.holder.scrollLeft, top: top - own.top + props.holder.scrollTop, isMeasured: true }
}
function leaveTopic() {
    spoken.value = ''
    if (props.timeline?.isFromText) props.timeline.chooseInText(null)
}

/** They move the cursor and write nothing */
const MOVING = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']
const isOwn = ({ target }) => target.closest?.('.topic-here, .topic-here__form')
const isInText = ({ target }) => props.document.contains(target)
function onDown(event) {
    if (isOwn(event)) return
    isPressed = isInText(event)
    hide()
}
function onUp(event) {
    pointer = { x: event.clientX, y: event.clientY }
    // Whoever marks words may let go beside the text
    if (isPressed) showSoon()
    isPressed = false
}
function onKeydown(event) {
    if (!isInText(event) || ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return
    if (event.key === 'Tab' && !event.shiftKey && chosen.value && (tools.value || props.timeline.showsActions) && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault()
        event.stopPropagation()
        return focusTools()
    }
    hide()
    if (event.key === 'Escape') leaveTopic()
}
const onKeyup = (event) => { if (isInText(event) && MOVING.includes(event.key)) showSoon() }
function onInput(event) {
    if (!isInText(event)) return
    hide()
    leaveTopic()
}
const LISTENERS = [['pointerdown', onDown], ['pointerup', onUp], ['keydown', onKeydown], ['keyup', onKeyup], ['input', onInput]]
onMounted(() => {
    LISTENERS.forEach(([event, work]) => document.addEventListener(event, work, true))
    window.addEventListener('resize', hide)
})
onBeforeUnmount(() => {
    clearTimeout(timer)
    LISTENERS.forEach(([event, work]) => document.removeEventListener(event, work, true))
    window.removeEventListener('resize', hide)
    emit('place', false)
})
// Somebody has opened or closed the timeline, or it has come into sight
watch(() => props.timeline?.showsActions, (are) => {
    if (!chosen.value || form.value) return
    are ? giveWay() : show({ isAgain: true })
})
// Other names have another width
watch(() => props.timeline?.reach?.isPassage, () => { if (tools.value && spot.value?.isMeasured) show({ isAgain: true }) })
watch(() => props.canBegin, (can) => {
    if (can) return
    hide()
    leaveTopic()
    form.value = null
    emit('place', false)
})

/**
 * Those of the timeline are in sight now. Whoever is on one of these with the keys goes on with the same one there. Under the mouse they
 * stay until it is gone: a step moves the page, and the next click would hit the text.
 * @returns {boolean} whether they are gone
 */
function giveWay({ isLeft = false } = {}) {
    if (!isLeft && isWithMouse() && tools.value?.matches(':hover')) return false
    const at = [...tools.value?.querySelectorAll('button') ?? []].indexOf(document.activeElement)
    hide()
    if (at >= 0) props.timeline.focusActions(at)
    return true
}
/** With the keys: where the buttons are, or back to the heading */
function focusTools() {
    if (chosen.value && props.timeline.focusActions()) return true
    tools.value?.querySelector('button')?.focus({ focusVisible: true })
    return Boolean(tools.value)
}
function backToText() {
    hide()
    leaveTopic()
    props.focusText()
}
/** Tab has led on, or the mouse somewhere else. Back in the heading everything stays. */
function leaveTools({ relatedTarget }) {
    if (!spot.value || !relatedTarget || tools.value?.contains(relatedTarget) || props.document.contains(relatedTarget) || relatedTarget.closest('.topic-here__form')) return
    hide()
    leaveTopic()
}
function rename() {
    const topic = chosen.value
    const rect = topic && props.getRect({ pos: topic.pos, at: 0 })
    if (!rect) return
    hide()
    openForm(rect, { topic, title: topic.own })
}
function remove() {
    hide()
    const isDone = props.timeline.removeChosen()
    if (isDone) props.toSpoken()
    props.focusText()
}
/** From the buttons of the timeline back into the text, or on */
const way = {
    back: backToText,
    resume() {
        props.focusText()
        showSoon()
    },
    moved: props.toTopic,
    removed() {
        props.toSpoken()
        props.focusText()
    },
    /** To what follows the text on the page */
    goOn() {
        hide()
        leaveTopic()
        const next = [...document.querySelectorAll('button:enabled, a[href], input:enabled, select:enabled, textarea:enabled, [tabindex="0"]')].find(element => element.tabIndex >= 0
            && props.document.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING && !props.document.contains(element) && (element.checkVisibility?.({ visibilityProperty: true }) ?? true))
        next ? focusOn(next) : props.focusText()
    },
}
let isStepping = false
/** The heading goes, and the page with it: so the buttons stay under the mouse, and the next click is the next sentence */
async function step(direction) {
    if (isStepping || !chosen.value) return
    isStepping = true
    const before = props.getRect({ pos: chosen.value.pos, at: 0 })?.top
    await props.timeline.stepTopic(direction).finally(() => { isStepping = false })
    await nextTick()
    if (!chosen.value) return hide()
    props.toTopic(chosen.value)
    const now = props.getRect({ pos: chosen.value.pos, at: 0 })
    let left = now ? now.top - before : 0
    for (let scroller = now?.element && scrollerOf(now.element); scroller && Math.abs(left) > 1; scroller = scrollerOf(scroller)) {
        const from = scroller.scrollTop
        scroller.scrollTop += left
        left -= scroller.scrollTop - from
    }
    await show({ isAgain: true })
}

function open() {
    // After Esc, the letter for a new topic leads to what can be done with this one
    if (props.canBegin && !findPlace() && chooseTopic()) {
        show({ isAgain: true }).then(focusTools)
        return true
    }
    const place = findPlace()
    const rect = place && props.getRect(place.cursor ?? place)
    if (!rect) return false
    hide()
    if (!isFreePlace(place)) {
        tellNews(whyTaken(place.section.start, place.isPassage))
        return true
    }
    const choices = props.getChoices(place.pos)
    return openForm(rect, { place, choices, title: proposalOf(choices) })
}
function openForm(rect, { place = null, topic = null, choices = NO_CHOICES, title: first }) {
    title.value = first
    isOpening = true
    form.value = { key: ++count, place, topic, choices, style: { left: `${rect.left}px`, top: `${rect.top}px`, width: '1px', height: `${rect.bottom - rect.top}px` } }
    return true
}
/** The form is mounted before it is visible, and only then can it take the focus, see SectionPerson */
let isOpening = false
function focusField() {
    if (!isOpening) return
    isOpening = false
    setTimeout(() => {
        field.value?.focus()
        if (form.value?.topic) field.value?.select()
    })
}
function close() {
    if (form.value && !isSaving.value) leaveForm()
}
/** As long as the form is there it keeps the focus, and takes it back from the text */
async function leaveForm() {
    const isOfTopic = Boolean(form.value?.topic)
    form.value = null
    await nextTick()
    setTimeout(() => {
        props.focusText()
        if (isOfTopic) showSoon()
    })
}
async function save() {
    if (isSaving.value || !title.value.trim()) return
    const { place, topic } = form.value
    const wanted = title.value.trim()
    if (topic) return props.timeline.renameChosen(wanted) && leaveForm()
    isSaving.value = true
    // If others have the document open as well, this takes a second: what they are typing has to be known
    const added = await props.addTopic(place, wanted).finally(() => { isSaving.value = false })
    // What was typed stays
    if (typeof added === 'string') {
        // The form says where it begins now, before it is saved
        const now = added === SHARED && props.getPlace()
        if (now && !isFreePlace(now)) return tellError(whyTaken(now.section.start, now.isPassage))
        if (now) form.value = { ...form.value, place: now }
        return tellError(whyNoTopic(added))
    }
    leaveForm()
    tellAdded(wanted, added)
}

defineExpose({ open, isInUse: () => form.value !== null })
</script>

<style scoped>
.topic-here__button.topic-here__button,
.topic-here__tools {
    position: absolute;
    z-index: 3;
    display: flex;
    align-items: center;
    gap: 4px;
    width: max-content;
    min-height: 26px;
    margin: 0;
    padding: 0 8px;
    border: 1px solid var(--color-border-dark);
    border-radius: var(--border-radius-element, 8px);
    background: var(--color-main-background);
    box-shadow: 0 1px 4px var(--color-box-shadow);
    color: var(--color-main-text);
    font-size: 13px;
    line-height: 20px;
}
.topic-here__tools {
    flex-wrap: wrap;
    gap: 0;
    max-width: calc(100% - 8px);
    padding: 0;
}
.topic-here__tools > button {
    min-height: 24px;
    margin: 0;
    padding: 0 7px;
    border: 0;
    border-radius: var(--border-radius-small, 4px);
    background: transparent;
    color: inherit;
    font-size: inherit;
    font-weight: normal;
    line-height: inherit;
}
.topic-here__tools > button:is(:hover, :focus-visible) {
    background: var(--color-background-hover);
}
.topic-here__tools > button[aria-disabled="true"] {
    opacity: .5;
    background: transparent;
    cursor: default;
}
.topic-here__hear.topic-here__hear {
    --default-clickable-area: 24px;
    --button-size: 24px;

    width: auto;
    min-height: 24px;
    font-size: 13px;
}
.topic-here__button.topic-here__button:is(:hover, :focus-visible) {
    background: var(--color-background-hover);
}
.topic-here__anchor {
    position: fixed;
    pointer-events: none;
}
.topic-here__anchor > :deep(.v-popper) {
    display: block;
    width: 100%;
    height: 100%;
}
.topic-here__form {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: min(380px, 90vw);
    padding: 12px;
}
.topic-here__form label {
    font-weight: 600;
    overflow-wrap: anywhere;
}
.topic-here__why {
    margin: 0;
    color: var(--color-text-maxcontrast);
    font-size: 13px;
}
.topic-here__form > :deep(input) {
    width: 100%;
    margin: 0;
}
.topic-here__form > div:not([popover]) {
    display: flex;
    gap: 8px;
}
</style>
