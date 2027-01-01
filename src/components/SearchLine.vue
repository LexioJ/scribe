<template>
    <form ref="line" class="search" role="search" :aria-label="t('scribe', 'Search in the text')" @submit.prevent="step(1)" @keydown.esc.stop="closeWithKey" @mousedown="keepFocus">
        <span class="search__field">
            <SearchIcon :size="20" />
            <input
                ref="field"
                v-model="words"
                type="text"
                autocomplete="off"
                spellcheck="false"
                enterkeyhint="search"
                maxlength="200"
                :aria-label="t('scribe', 'Search in the text')"
                :placeholder="t('scribe', 'Search in the text')"
                @input="search"
                @compositionend="bringLater"
                @keydown.enter="onEnter">
            <!-- Read aloud after each step instead, together with the sentence -->
            <span v-if="isAsked" class="search__count" aria-hidden="true">{{ countText }}</span>
        </span>
        <span class="search__buttons">
            <NcButton variant="tertiary" :disabled="!hits.length" :aria-label="t('scribe', 'Previous place')" :title="t('scribe', 'Previous place (Shift + Enter)')" @click="step(-1)">
                <template #icon><UpIcon :size="20" /></template>
            </NcButton>
            <NcButton variant="tertiary" :disabled="!hits.length" :aria-label="t('scribe', 'Next place')" :title="t('scribe', 'Next place (Enter)')" @click="step(1)">
                <template #icon><DownIcon :size="20" /></template>
            </NcButton>
            <NcButton variant="tertiary" :aria-label="t('scribe', 'Close the search')" :title="t('scribe', 'Close the search (Esc)')" @click="close">
                <template #icon><CloseIcon :size="20" /></template>
            </NcButton>
        </span>
        <!-- Only where there is room -->
        <span class="search__place" aria-hidden="true">{{ isAsked ? where : '' }}</span>
    </form>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import UpIcon from 'vue-material-design-icons/ChevronUp.vue'
import DownIcon from 'vue-material-design-icons/ChevronDown.vue'
import SearchIcon from 'vue-material-design-icons/Magnify.vue'
import CloseIcon from 'vue-material-design-icons/Close.vue'
import { announce } from '../utils/announce.js'
import { coverOf } from '../utils/bringUp.js'
import { findAgain, findHits, readPlace, toRange } from '../utils/findInText.js'
import { scrollerOf } from '../utils/keepPlace.js'
import { paintFound } from '../utils/showPassage.js'
import { formatTimestamp } from '../utils/transcriptDocument.js'

/** The text changes with every letter somebody types, also somebody else */
const REFRESH_MS = 300
/** Nobody wants to hear the count of every letter they type */
const QUIET_MS = 700
/** So much stays free above and below a hit */
const ROOM_PX = 60
const DOUBLE_MS = 600
/** Player and field below each other */
const LINE_PX = 100

const props = defineProps({
    /** What the text lies in */
    content: { type: Object, required: true },
    /** () => the text itself, null while it is away for a moment */
    getText: { type: Function, required: true },
    startsWith: { type: String, default: '' },
})
/**
 * go: to {start, isStep}, start null if nobody says it there. Not a step: only typed on.
 * close: with the Range of the hit, or null
 */
const emit = defineEmits(['go', 'close'])

const line = ref(null)
const field = ref(null)
const words = ref('')
const hits = shallowRef([])
const current = ref(-1)
const place = shallowRef(null)
const isAsked = computed(() => words.value.trim() !== '')
const countText = computed(() => hits.value.length ? t('scribe', '{number} of {count}', { number: current.value + 1, count: hits.value.length }) : t('scribe', 'Not found'))
const where = computed(() => place.value ? [place.value.name, place.value.start !== null && formatTimestamp(place.value.start)].filter(Boolean).join(', ') : '')

function look(text, next) {
    hits.value = isAsked.value ? findHits(text, words.value) : []
    current.value = hits.value.length ? next(hits.value) : -1
    show(text)
}
function show(text = props.getText()) {
    const hit = hits.value[current.value]
    place.value = hit && text ? readPlace(text, hit) : null
    paintFound(hits.value.map(({ pieces }) => pieces), hit ? toRange(hit) : null)
}

let toTell = null
function search(event) {
    clearTimeout(toTell)
    const text = props.getText()
    if (!text) return
    look(text, () => 0)
    if (!isAsked.value) return
    // Somebody puts a sign together: the field must not be moved in the page meanwhile
    if (!event?.isComposing) bringLater()
    toTell = setTimeout(() => {
        tell()
        go(false)
    }, QUIET_MS)
}
/** After the last hit comes the first one again */
function step(by) {
    clearTimeout(toTell)
    if (!hits.value.length) {
        if (isAsked.value) tell()
        return
    }
    // The text may have changed just now
    refresh()
    const { length } = hits.value
    if (!length) return tell()
    current.value = (current.value + by + length) % length
    show()
    bringIntoView()
    tell()
    go(true)
}
function onEnter(event) {
    // Enter also ends the choice of a character
    if (event.isComposing || !event.shiftKey) return
    event.preventDefault()
    step(-1)
}
const go = isStep => hits.value.length && emit('go', { start: place.value?.start ?? null, isStep })
function tell() {
    const sentence = place.value?.sentence
    const found = [countText.value, where.value].filter(Boolean).join(', ')
    announce(sentence ? `${found}: ${sentence}` : found)
}

/** With every letter the browser brings the field into sight, right after it has told of the letter. On an enlarged page that took the hit away again. */
let toBring = null
function bringLater() {
    cancelAnimationFrame(toBring)
    toBring = requestAnimationFrame(bringIntoView)
}

/** Whatever scrolls depends on the size of the window, and there may be several of them */
function bringIntoView() {
    const hit = hits.value[current.value]
    if (!hit || !line.value) return
    const range = toRange(hit)
    for (let scroller = scrollerOf(hit.paragraph); scroller; scroller = scrollerOf(scroller)) {
        if (scroller.scrollHeight <= scroller.clientHeight + 1) continue
        const box = scroller.getBoundingClientRect()
        // At its edge stands the player, and this field as well, now or as soon as its place has scrolled away
        const above = scroller.contains(line.value) ? Math.max(coverOf(scroller), LINE_PX) : coverOf(scroller)
        const { top, bottom } = range.getBoundingClientRect()
        const high = Math.max(0, box.top, above && Math.max(0, box.top) + above)
        const low = Math.min(window.innerHeight, box.bottom)
        if (top >= high && bottom <= low - ROOM_PX) continue
        scroller.scrollTop += top - Math.max(0, box.top) - above - Math.max(ROOM_PX, (low - box.top) * .25)
    }
}

/** Nothing moves and nothing is read aloud if somebody changes the text. Only the count, and the marks. */
function refresh() {
    const text = props.getText()
    if (!text || !isAsked.value) return
    const hit = hits.value[current.value]
    look(text, now => hit ? findAgain(now, hit, current.value) : 0)
}
let timer = null
const observer = new MutationObserver(() => {
    timer ??= setTimeout(() => {
        timer = null
        refresh()
    }, REFRESH_MS)
})

function close() {
    refresh()
    const hit = hits.value[current.value]
    emit('close', hit ? toRange(hit) : null)
}
/**
 * The second click of a double click hits whatever has come below the mouse meanwhile, also beside this field. It presses nothing and
 * does not take the cursor away: the first letters would be keys of the page, and "o" opens a form.
 */
function dropSecond(event) {
    if (event.detail < 2) return
    event.preventDefault()
    event.stopPropagation()
}
const SECOND = ['mousedown', 'click']
const stopDropping = () => SECOND.forEach(name => window.removeEventListener(name, dropSecond, true))
let dropping = null
function dropForAMoment() {
    for (const name of SECOND) window.addEventListener(name, dropSecond, true)
    dropping = setTimeout(stopDropping, DOUBLE_MS)
}
/** Between the buttons there is nothing to click */
function keepFocus(event) {
    if (!event.target.closest('input, button')) event.preventDefault()
}
function closeWithKey(event) {
    if (!event.isComposing) close()
}

/** Also from the list of transcripts, and once more from the button */
function start(what = '') {
    if (what) {
        words.value = what
        search()
    }
    field.value.focus({ preventScroll: true })
    field.value.select()
}
defineExpose({ start, hasFocus: () => Boolean(line.value?.contains(document.activeElement)), focus: () => field.value?.focus({ preventScroll: true }) })

onMounted(() => {
    dropForAMoment()
    observer.observe(props.content, { childList: true, characterData: true, subtree: true })
    start(props.startsWith)
})
onBeforeUnmount(() => {
    clearTimeout(dropping)
    cancelAnimationFrame(toBring)
    stopDropping()
    observer.disconnect()
    clearTimeout(timer)
    clearTimeout(toTell)
    paintFound([], null)
})
</script>

<style scoped>
.search {
    container-type: inline-size;
    display: flex;
    flex: 1 1 0;
    align-items: center;
    gap: 8px;
    min-width: 0;
}
.search__field {
    position: relative;
    display: flex;
    flex: 0 1 420px;
    align-items: center;
    min-width: 0;
}
.search__field > :first-child {
    position: absolute;
    inset-inline-start: 8px;
    color: var(--color-text-maxcontrast);
    pointer-events: none;
}
.search__field input {
    flex: 1;
    min-width: 0;
    margin: 0;
    padding-inline: 34px 8px;
}
/* Beside the words and not over them */
.search__field:has(.search__count) input {
    padding-inline-end: 84px;
}
.search__count {
    position: absolute;
    inset-inline-end: 10px;
    color: var(--color-text-maxcontrast);
    font-variant-numeric: tabular-nums;
    pointer-events: none;
}
.search__place {
    display: none;
    flex: 0 1 auto;
    overflow: hidden;
    color: var(--color-text-maxcontrast);
    text-overflow: ellipsis;
    white-space: nowrap;
}
@container (min-width: 640px) {
    .search__place:not(:empty) {
        display: block;
    }
}
.search__buttons {
    display: flex;
    flex: none;
}
/* Otherwise nobody hears of a click on a grey one, and the cursor is gone from the field all the same */
.search__buttons :deep(button:disabled) {
    pointer-events: none;
}
</style>
