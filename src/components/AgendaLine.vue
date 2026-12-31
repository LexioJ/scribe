<template>
    <!-- Not read out by itself: a screen reader would speak into the meeting. When the planned time is over, TalkApp says so once. -->
    <button type="button" class="agenda" :class="{ 'agenda--over': time?.isOver }" :title="timeText ? `${text} · ${timeText}` : text" @click="$emit('open')">
        <OverIcon v-if="time?.isOver" :size="18" aria-hidden="true" />
        <AgendaIcon v-else :size="18" aria-hidden="true" />
        <span class="agenda__text">{{ text }}</span>
        <span v-if="timeText" class="agenda__time"> · {{ timeText }}</span>
    </button>
</template>

<script setup>
import { computed } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import OverIcon from 'vue-material-design-icons/ClockAlertOutline.vue'
import AgendaIcon from 'vue-material-design-icons/FormatListNumbered.vue'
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
defineEmits(['open'])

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
/* Twice, because Nextcloud gives every plain button a margin and a height of its own */
.agenda.agenda {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
    height: 32px;
    min-height: 0;
    margin: 0 8px 8px;
    padding: 0 8px;
    border: 0;
    border-radius: var(--border-radius-element, 8px);
    background: var(--color-background-hover);
    color: var(--color-main-text);
    font-weight: normal;
    text-align: start;
}
.agenda > :first-child {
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
</style>
