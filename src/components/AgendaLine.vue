<template>
    <div class="agenda-row">
    <!-- Not read out by itself: a screen reader would speak into the meeting. When the planned time is over, TalkApp says so once. -->
    <button
        ref="bar"
        type="button"
        class="agenda"
        :class="{ 'agenda--over': time?.isOver }"
        :title="timeText ? `${text} · ${timeText}` : text"
        :aria-expanded="isOpen"
        @pointerdown="pointer = $event.pointerType"
        @keydown.enter="event => event.repeat && event.preventDefault()"
        @click="toggle"
        @focusout="leave">
        <OverIcon v-if="time?.isOver" :size="18" aria-hidden="true" />
        <!-- Beside the buttons the title needs its room -->
        <AgendaIcon v-else-if="!lead" :size="18" aria-hidden="true" />
        <span class="agenda__text">{{ text }}</span>
        <span v-if="timeText" class="agenda__time"> · {{ timeText }}</span>
    </button>
    <!-- Right behind the line, so that whoever does not see it comes to the list next -->
    <AgendaLook v-if="isOpen && bar" ref="look" :items="listed" :present="present" :time-text="timeText" :is-over="time?.isOver" :seconds="seconds" :label="word ?? agendaTitle()" :line="bar" @press="toggle" />
    <template v-if="lead">
        <!-- It stays where it is and keeps the focus, whatever the line says. While it waits it only looks different. -->
        <button v-if="hasTick" ref="doneButton" type="button" class="agenda__done" :aria-label="doneText" :title="doneText" :aria-disabled="lead.isBusy ? 'true' : undefined" @keydown.enter="event => event.repeat && event.preventDefault()" @click="lead.finish">
            <NcLoadingIcon v-if="lead.isBusy" :size="18" />
            <DoneIcon v-else :size="18" aria-hidden="true" />
        </button>
        <AgendaList v-if="hasTick || lead.hasBot" ref="list" :lead="lead" :has-sign="!hasTick" @open="close" />
    </template>
    </div>
</template>

<script setup>
import { computed, inject, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcLoadingIcon } from '@nextcloud/vue'
import DoneIcon from 'vue-material-design-icons/Check.vue'
import OverIcon from 'vue-material-design-icons/ClockAlertOutline.vue'
import AgendaIcon from 'vue-material-design-icons/FormatListNumbered.vue'
import AgendaList from './AgendaList.vue'
import AgendaLook from './AgendaLook.vue'
import { findPresent, plannedFor, timeOf } from '../talk/agendaTime.js'
import { agendaTitle } from '../utils/noteKinds.js'

/** Where the meeting is and how its time stands, in a single line that never changes its height. The agenda itself stands far above the latest text. */
const props = defineProps({
    /** see readAgenda() */
    items: { type: Array, required: true },
    /** as it is called in the document */
    word: { type: String, default: null },
    /** since the transcript began */
    seconds: { type: Number, default: 0 },
})

const plain = { escape: false, sanitize: false }
/** The numbers are those of the document and of the bot */
const numbered = computed(() => props.items.filter(({ number }) => number !== null))
const present = computed(() => findPresent(props.items))
const open = computed(() => numbered.value.filter(({ at, mark }) => at === null && (mark === null || mark === 'notReached')))
const text = computed(() => {
    if (present.value) return t('scribe', '{number} of {count}: {title}', { number: present.value.number, count: Math.max(...numbered.value.map(({ number }) => number)), title: present.value.title }, undefined, plain)
    const { length: count } = open.value
    const agenda = props.word ?? agendaTitle()
    // TRANSLATORS: {agenda} is the word for it that stands in the transcript, for example "Agenda"
    if (!count) return t('scribe', '{agenda}: everything done', { agenda })
    // TRANSLATORS: {agenda} is the word for it that stands in the transcript, for example "Agenda"
    return count === 1 ? t('scribe', '{agenda}: 1 item left', { agenda }) : t('scribe', '{agenda}: {count} items left', { agenda, count })
})
/** See useAgendaDone(). null for whoever may not moderate */
const lead = inject('scribeAgendaLead', null)
// Not “Finish” alone: the transcript has a button with this name
const doneText = computed(() => open.value.length ? t('scribe', 'Finish this item and go on') : t('scribe', 'Finish this item'))

/** A click shows the whole agenda over the page, until the next one. Only to look at. */
const isOpen = ref(false)
const bar = ref(null)
const look = ref(null)
/** Also what somebody has added without a number, but nothing that was taken off */
const listed = computed(() => props.items.filter(({ mark }) => mark !== 'removed'))
/** The second click of a double click lands on the list that has just opened */
const DOUBLE_MS = 300
/** A mouse that only crosses the edge comes back */
const LEAVE_MS = 250
let openedAt = 0
let pointer = '' // what has pressed the line. Nothing: a key, or a screen reader.
let isWithMouse = false
let leaving = null
function toggle(event) {
    if (isOpen.value) return performance.now() - openedAt < DOUBLE_MS && event.detail > 0 ? undefined : close()
    if (!listed.value.length) return
    isWithMouse = pointer === 'mouse' && event.detail > 0
    pointer = ''
    openedAt = performance.now()
    isOpen.value = true
}
function close() {
    clearTimeout(leaving)
    leaving = null
    isOpen.value = false
}
/** With Tab. Not if somebody has only gone to another window. */
function leave({ relatedTarget }) {
    if (relatedTarget) close()
}
const isOurs = (target) => bar.value?.contains(target) || look.value?.contains(target)
function onPointerdown({ target }) {
    if (!isOurs(target)) close()
}
/** Whoever has opened it with the keyboard may have the mouse anywhere */
function onPointermove({ target, pointerType, buttons }) {
    if (!isWithMouse || pointerType !== 'mouse' || buttons) return
    if (isOurs(target)) {
        clearTimeout(leaving)
        leaving = null
    } else leaving ??= setTimeout(close, LEAVE_MS)
}
/** Out of the window */
function onPointerout(event) {
    if (!event.relatedTarget) onPointermove({ target: null, pointerType: event.pointerType, buttons: event.buttons })
}
function onKeydown(event) {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (event.key === 'Escape') close()
    else if (document.activeElement !== bar.value || !look.value?.press(event.key)) return
    event.preventDefault()
    event.stopPropagation()
}
const LISTENERS = { pointerdown: onPointerdown, pointermove: onPointermove, pointerout: onPointerout, keydown: onKeydown }
function listen(does) {
    for (const [name, listener] of Object.entries(LISTENERS)) document[does ? 'addEventListener' : 'removeEventListener'](name, listener, true)
}
watch(isOpen, listen)
watch(() => listed.value.length, (count) => { if (!count) close() })
onBeforeUnmount(() => {
    clearTimeout(leaving)
    listen(false)
})

const list = ref(null)
const doneButton = ref(null)
/** Between two items there may be none for a moment. Without a mouse, whoever goes on with the same button must not lose it then. */
const BETWEEN_MS = 5000
const hasTick = ref(present.value !== null)
let going = null
watch([present, () => open.value.length], ([now, left]) => {
    clearTimeout(going)
    if (now) hasTick.value = true
    else if (hasTick.value && !left) go()
    else if (hasTick.value) going = setTimeout(go, BETWEEN_MS)
})
/** After the last item there is nothing left to finish */
function go() {
    const hasFocus = doneButton.value !== null && document.activeElement === doneButton.value
    hasTick.value = false
    if (hasFocus) nextTick(() => list.value?.focus())
}
onBeforeUnmount(() => clearTimeout(going))
const time = computed(() => present.value && timeOf(present.value, props.seconds))
const timeText = computed(() => {
    const planned = present.value ? time.value?.planned : plannedFor(open.value)
    if (!planned) return ''
    // TRANSLATORS: How long people have talked about an item of the agenda, and how long they wanted to: "6 of 10 min"
    if (present.value && time.value.minutes !== null) return t('scribe', '{minutes} of {planned} min', { minutes: time.value.minutes, planned })
    return t('scribe', '{planned} min planned', { planned })
})
</script>

<style scoped>
.agenda-row {
    display: flex;
    flex: none;
    gap: 2px;
    height: 32px;
    margin: 0 8px 8px;
}
.agenda__done.agenda__done {
    display: grid;
    flex: none;
    place-items: center;
    width: 30px;
    height: 100%;
    min-height: 0;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: var(--border-radius-element, 8px);
    background: var(--color-background-hover);
    color: var(--color-main-text);
}
.agenda__done:is(:hover, :active) {
    background: var(--color-background-dark);
}
.agenda__done:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
}
/* Twice, because Nextcloud gives every plain button a margin and a height of its own */
.agenda.agenda {
    display: flex;
    flex: 1 1 auto; /* as wide as the row, so the tick stays in its place whatever the title is */
    align-items: center;
    gap: 6px;
    min-width: 0;
    height: 100%;
    min-height: 0;
    margin: 0;
    padding: 0 8px;
    border: 0;
    border-radius: var(--border-radius-element, 8px);
    background: var(--color-background-hover);
    color: var(--color-main-text);
    font-weight: normal;
    text-align: start;
}
.agenda > :first-child:not(.agenda__text) {
    flex: none;
}
.agenda__text {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
/* What is too long loses the end of its title, never the time */
.agenda__time {
    flex: none;
    margin-inline-start: -6px;
    font-variant-numeric: tabular-nums;
    white-space: pre;
}
/* Calm, and not only by its color: the clock and the numbers say it as well. Nothing here changes its size. */
.agenda--over {
    box-shadow: inset 3px 0 var(--color-element-warning, var(--color-warning));
}
.agenda--over:dir(rtl) {
    box-shadow: inset -3px 0 var(--color-element-warning, var(--color-warning));
}
.agenda--over > :first-child {
    color: var(--color-element-warning, var(--color-warning));
}
.agenda:is(:hover, :active) {
    background: var(--color-background-dark);
}
.agenda:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
}
/* The list lies over the line, which still has the focus */
.agenda:focus-visible + .agenda-look {
    outline: 2px solid var(--color-main-text);
}
</style>
