<template>
    <!-- Above everything else, and nothing moves for it. The focus stays on the line: nothing in here can be chosen. -->
    <div ref="box" popover="manual" class="agenda-look" @mousedown.prevent @click="$emit('press', $event)">
        <!-- Not a stop for Tab, which browsers make of whatever scrolls -->
        <ul ref="list" role="list" tabindex="-1" :aria-label="label">
            <li v-for="(item, i) in items" :key="i" :class="{ 'is-present': item === present, 'is-over': item === present && isOver }" :aria-current="item === present ? 'step' : undefined" :title="nameOf(item)">
                <span class="agenda-look__sign">
                    <OverIcon v-if="item === present && isOver" :size="16" aria-hidden="true" />
                    <NowIcon v-else-if="item === present" :size="16" aria-hidden="true" />
                    <DoneIcon v-else-if="isDone(item)" :size="16" aria-hidden="true" />
                </span>
                <span class="agenda-look__title">{{ nameOf(item) }}</span>{{ ' ' }}
                <small v-if="sayOf(item)">{{ sayOf(item) }}</small>
            </li>
        </ul>
    </div>
</template>

<script setup>
import { inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import NowIcon from 'vue-material-design-icons/ArrowRight.vue'
import DoneIcon from 'vue-material-design-icons/Check.vue'
import OverIcon from 'vue-material-design-icons/ClockAlertOutline.vue'
import { isSameItem } from '../composables/useAgendaDone.js'
import { placeAgenda } from '../talk/agendaPlace.js'
import { debug } from '../utils/logger.js'

/** The whole agenda over the page, only to look at, for everybody in the call. The present item lies exactly on the line. */
const props = defineProps({
    /** see readAgenda() */
    items: { type: Array, required: true },
    present: { type: Object, default: null },
    /** As the line says it, for example "6 of 10 min" */
    timeText: { type: String, default: '' },
    isOver: { type: Boolean, default: false },
    seconds: { type: Number, default: 0 },
    /** as it is called in the document */
    label: { type: String, required: true },
    /** the line */
    line: { type: Object, required: true },
})
defineEmits(['press'])

const nameOf = ({ number, title }) => number === null ? title : `${number}. ${title}`

/**
 * What the document says for certain. Without a mark, an item was finished or only left: the bot knows, and everybody in the
 * conversation may read its agenda. Without the bot nothing is said about it.
 */
const askBot = inject('scribeAskAgenda', null)
const finished = shallowRef([])
const isDone = (item) => item !== props.present && (/^(done|before|took)/.test(item.mark ?? '') || (item.at !== null && finished.value.some(other => isSameItem(item, other, props.seconds))))
async function ask() {
    try {
        const found = await askBot?.()
        if (found) finished.value = found.filter(({ isDone }) => isDone)
    } catch (err) {
        debug('Could not ask what is done', err)
    }
}
function sayOf(item) {
    if (item === props.present) return props.timeText
    if (isDone(item)) return t('scribe', 'done')
    // TRANSLATORS: Behind an item of the agenda nobody has talked about yet: how long it may take
    return item.at === null && item.planned ? t('scribe', '{planned} min', { planned: item.planned }) : ''
}

const box = ref(null)
const list = ref(null)
const EDGE = 8
/** So far it lies over the edge of the line, as a card above it */
const OVER = 6
const MOVE_MS = 350
/** Between two items the bot may name none for a moment. Then everything stays where it is. */
let hasPresent = props.present !== null
const placeOfPresent = () => {
    if (props.present) return props.items.indexOf(props.present)
    const last = Math.max(0, props.items.length - 1)
    if (hasPresent) return Math.min(at, last)
    // What is still to come, if not all of it is in sight
    const open = props.items.findIndex(item => item.at === null && !isDone(item))
    return Math.max(0, Math.min(open, last - 5))
}
let at = 0
let moved = 0 // how far somebody has scrolled, in lines
let frame = null
let shown = null // see place()
let lay = ''

function place() {
    if (!box.value) return
    const line = props.line.getBoundingClientRect()
    const page = document.documentElement
    const bar = props.line.closest('.app-sidebar')?.getBoundingClientRect()
    const tab = props.line.closest('.scribe-talk-tab')?.getBoundingClientRect()
    const height = line.height || 32
    const room = { top: Math.max(0, bar?.top ?? 0) + 2, bottom: Math.min(page.clientHeight, bar?.bottom || Infinity) - 2 }
    const { top, rows, scroll } = placeAgenda({
        at,
        count: props.items.length,
        hasPresent,
        above: Math.max(0, (line.top - room.top) / height),
        below: Math.max(0, (room.bottom - line.bottom) / height),
    })
    const left = Math.max(line.left - OVER, (tab?.left ?? 0) + 1, 1)
    Object.assign(box.value.style, {
        // The edge lies around the lines, so that they stand where the line does
        top: `${line.top + top * height - 1}px`,
        left: `${left}px`,
        width: `${line.right - left}px`,
        height: `${rows * height + 2}px`,
    })
    box.value.style.setProperty('--line', `${height}px`)
    list.value.scrollTop = (scroll + moved) * height
    shown = { height, scroll }
}
/** Calmly to another item, from wherever somebody has scrolled to */
function goTo(next) {
    cancelAnimationFrame(frame)
    readScroll()
    const from = { at, moved }
    const begin = performance.now()
    const isCalm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    const step = () => {
        const part = isCalm ? 1 : Math.min(1, (performance.now() - begin) / MOVE_MS)
        const left = (1 - part) ** 3
        at = next + (from.at - next) * left
        moved = from.moved * left
        place()
        frame = part < 1 ? requestAnimationFrame(step) : null
    }
    step()
}
function readScroll() {
    if (frame === null && list.value && shown) moved = list.value.scrollTop / shown.height - shown.scroll
}
/** In another window size, or if something above the line has come or gone */
function follow() {
    const { top, left, right, height } = props.line.getBoundingClientRect()
    const now = [top, left, right, height, window.innerWidth, window.innerHeight].join()
    if (now === lay || frame !== null) return
    lay = now
    readScroll()
    place()
}
/** With the keyboard, from the line. @returns {boolean} whether this key belongs to the list */
function press(key) {
    const { height } = shown
    const page = Math.max(1, Math.floor(list.value.clientHeight / height) - 1) * height
    const way = { ArrowDown: height, ArrowUp: -height, PageDown: page, PageUp: -page, Home: -Infinity, End: Infinity }[key]
    if (way === undefined) return false
    list.value.scrollTop = Math.max(0, Math.min(list.value.scrollTop + way, list.value.scrollHeight))
    return true
}
defineExpose({ press, contains: target => box.value?.contains(target) ?? false })

watch(() => props.seconds, follow, { flush: 'post' })
watch(() => JSON.stringify(props.items), async () => {
    ask()
    await nextTick()
    if (!box.value) return
    if (props.present) hasPresent = true
    const next = placeOfPresent()
    if (next === at && frame === null) {
        readScroll()
        place()
    } else goTo(next)
})
onMounted(() => {
    at = placeOfPresent()
    box.value.showPopover?.()
    follow()
    ask()
    window.addEventListener('resize', follow)
})
onBeforeUnmount(() => {
    cancelAnimationFrame(frame)
    window.removeEventListener('resize', follow)
})
</script>

<style scoped>
.agenda-look {
    position: fixed;
    inset: auto;
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    overflow: hidden;
    border: 1px solid var(--color-border-maxcontrast);
    border-radius: var(--border-radius-element, 8px);
    background: var(--color-main-background);
    color: var(--color-main-text);
    box-shadow: 0 2px 12px var(--color-box-shadow);
    font-size: var(--default-font-size, 15px);
    cursor: pointer;
}
.agenda-look ul {
    height: 100%;
    margin: 0;
    padding: 0;
    overflow: hidden auto;
    overscroll-behavior: contain;
    list-style: none;
    scrollbar-width: thin;
}
/* Every item is as high as the line, whatever its title */
.agenda-look li {
    display: flex;
    align-items: center;
    gap: 8px;
    box-sizing: border-box;
    height: var(--line);
    padding: 0 8px;
    white-space: nowrap;
}
.agenda-look__sign {
    display: flex;
    flex: none;
    width: 16px;
}
.agenda-look__title {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
}
.agenda-look small {
    flex: none;
    color: var(--color-text-maxcontrast);
    font-variant-numeric: tabular-nums;
}
.agenda-look .is-present {
    background: var(--color-primary-element-light);
    color: var(--color-primary-element-light-text);
    font-weight: bold;
}
.agenda-look .is-present small {
    color: inherit;
    font-weight: normal; /* its title needs the room */
}
.agenda-look .is-over {
    box-shadow: inset 3px 0 var(--color-element-warning, var(--color-warning));
}
.agenda-look .is-over:dir(rtl) {
    box-shadow: inset -3px 0 var(--color-element-warning, var(--color-warning));
}
</style>
