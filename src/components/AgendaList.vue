<template>
    <button ref="button" type="button" class="agenda-list__button" :aria-label="label" :title="label" :aria-expanded="isOpen" aria-haspopup="true" :aria-disabled="lead.isBusy ? 'true' : undefined" @click="toggle">
        <NcLoadingIcon v-if="isLoading || (hasSign && lead.isBusy)" :size="18" />
        <DownIcon v-else :size="18" aria-hidden="true" />
    </button>
    <!-- A form, so that no key gets from here to Talk, where M is the microphone, see talkKeys.js. Above everything else, and nothing moves for it. -->
    <form v-if="isOpen" ref="popup" popover="manual" class="agenda-list" :aria-label="label" @submit.prevent @keydown="press" @focusout="leave">
        <ul>
            <li v-for="item in items" :key="item.id">
                <button type="button" :class="{ 'is-present': item === running }" :aria-current="item === running ? 'step' : undefined" @click="choose(item)">
                    <DoneIcon v-if="item.isDone" class="agenda-list__sign" :size="16" aria-hidden="true" />
                    <NowIcon v-else-if="item === running" class="agenda-list__sign" :size="16" aria-hidden="true" />
                    <span v-else class="agenda-list__sign" />
                    <span class="agenda-list__title">{{ item.number }}. {{ item.title }}</span>{{ ' ' }}
                    <small v-if="item === running || item.isDone">{{ item === running ? t('scribe', 'now') : t('scribe', 'done') }}</small>
                </button>
            </li>
        </ul>
        <small class="agenda-list__hint">{{ t('scribe', 'Click an item to go there. One that is done is opened again.') }}</small>
    </form>
</template>

<script setup>
import { nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcLoadingIcon } from '@nextcloud/vue'
import NowIcon from 'vue-material-design-icons/ArrowRight.vue'
import DoneIcon from 'vue-material-design-icons/Check.vue'
import DownIcon from 'vue-material-design-icons/ChevronDown.vue'
import { tellError, tellNews } from '../utils/tell.js'

/** All items of the agenda, to go to one of them or back to one that is done. The bot is asked when it opens, and nothing changes in it afterwards. */
const props = defineProps({
    /** See useAgendaDone() */
    lead: { type: Object, required: true },
    /** Nothing else in the line shows that it waits for the bot */
    hasSign: { type: Boolean, default: false },
})
/** Only one list at a time lies over the page */
const emit = defineEmits(['open'])
defineExpose({ focus: () => button.value?.focus({ preventScroll: true }) })

const label = t('scribe', 'All agenda items')
const button = ref(null)
const popup = ref(null)
const isOpen = ref(false)
const isLoading = ref(false)
const items = shallowRef([])
const running = shallowRef(null)
const READ_MS = 300
let openedAt = 0

async function toggle() {
    if (isOpen.value) return close()
    if (isLoading.value || props.lead.isBusy) return
    isLoading.value = true
    try {
        const found = await props.lead.ask()
        // Somebody has gone elsewhere meanwhile
        if (!button.value) return
        if (!found?.length) return tellNews(t('scribe', 'There is no agenda at the moment.'))
        items.value = found
        running.value = props.lead.findRunning(found)
    } catch {
        return tellError(t('scribe', 'The agenda could not be loaded. Please try again.'))
    } finally {
        isLoading.value = false
    }
    openedAt = performance.now()
    isOpen.value = true
    emit('open')
    await nextTick()
    popup.value?.showPopover?.()
    place()
    const all = listButtons()
    const first = all[items.value.indexOf(running.value)] ?? all[items.value.findIndex(({ isDone }) => !isDone)] ?? all[0]
    first?.focus({ preventScroll: true })
    show(first)
}
const listButtons = () => [...popup.value?.querySelectorAll('button') ?? []]
/** Only the list: scrollIntoView() would move the page as well */
function show(element) {
    const list = popup.value?.querySelector('ul')
    if (element && list) list.scrollTop = Math.min(Math.max(list.scrollTop, element.offsetTop + element.offsetHeight - list.clientHeight), element.offsetTop)
}
function close() {
    if (!isOpen.value) return
    isOpen.value = false
    button.value?.focus({ preventScroll: true })
}
function choose(item) {
    // The second click of a double click on the button below, or Enter pressed twice: nobody has read anything yet
    if (performance.now() - openedAt < READ_MS) return
    close()
    if (item !== running.value) props.lead.goTo(item)
}
function press(event) {
    const all = listButtons()
    const at = all.indexOf(document.activeElement)
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: all.length - 1 }[event.key]
    if (event.key === 'Enter') return event.repeat && event.preventDefault()
    if (event.key === 'Escape') close()
    else if (event.key === 'Tab') return close()
    else if (next === undefined) return
    else {
        const wanted = all[Math.max(0, Math.min(next, all.length - 1))]
        wanted.focus({ preventScroll: true })
        show(wanted)
    }
    event.preventDefault()
    event.stopPropagation()
}
/** A click elsewhere on the page. Not if somebody has only gone to another window. */
function leave({ relatedTarget }) {
    if (relatedTarget && !popup.value?.contains(relatedTarget) && relatedTarget !== button.value) isOpen.value = false
}
function onPointerdown({ target }) {
    if (isOpen.value && !popup.value?.contains(target) && !button.value?.contains(target)) isOpen.value = false
}

const WIDTH = 300
const HEIGHT = 340
const EDGE = 8
const GAP = 4
function place() {
    if (!popup.value || !button.value) return
    const row = button.value.parentElement.getBoundingClientRect()
    const width = Math.min(Math.max(row.width, WIDTH), document.documentElement.clientWidth - 2 * EDGE)
    const below = window.innerHeight - row.bottom - GAP - EDGE
    const above = row.top - GAP - EDGE
    const isBelow = below >= Math.min(HEIGHT, 180) || below >= above
    Object.assign(popup.value.style, {
        width: `${width}px`,
        left: `${Math.max(EDGE, Math.min(row.right - width, document.documentElement.clientWidth - EDGE - width))}px`,
        top: isBelow ? `${row.bottom + GAP}px` : 'auto',
        bottom: isBelow ? 'auto' : `${window.innerHeight - row.top + GAP}px`,
        maxHeight: `${Math.min(HEIGHT, isBelow ? below : above)}px`,
    })
}
onMounted(() => {
    window.addEventListener('resize', place)
    document.addEventListener('pointerdown', onPointerdown, true)
})
onBeforeUnmount(() => {
    window.removeEventListener('resize', place)
    document.removeEventListener('pointerdown', onPointerdown, true)
})
</script>

<style scoped>
/* Twice, because Nextcloud gives every plain button a margin and a height of its own */
.agenda-list__button.agenda-list__button {
    display: grid;
    flex: none;
    place-items: center;
    width: 26px;
    height: 100%;
    min-height: 0;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: var(--border-radius-element, 8px);
    background: var(--color-background-hover);
    color: var(--color-main-text);
}
.agenda-list__button.agenda-list__button:is(:hover, :active) {
    background: var(--color-background-dark);
}
.agenda-list__button.agenda-list__button:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
}
.agenda-list {
    position: fixed;
    inset: auto;
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    margin: 0;
    padding: 4px;
    overflow: hidden;
    border: 1px solid var(--color-border-maxcontrast);
    border-radius: var(--border-radius-element, 8px);
    background: var(--color-main-background);
    color: var(--color-main-text);
    box-shadow: 0 2px 8px var(--color-box-shadow);
}
.agenda-list ul {
    position: relative; /* for the place of an item */
    flex: 0 1 auto;
    min-height: 0;
    overflow-y: auto;
}
.agenda-list li button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: 32px;
    margin: 0;
    padding: 3px 6px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--color-main-text);
    font-weight: normal;
    text-align: start;
}
.agenda-list li button:is(:hover, :active) {
    background: var(--color-background-hover);
    color: var(--color-main-text);
}
.agenda-list li button:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
    box-shadow: none;
}
.agenda-list li button.is-present {
    background: var(--color-primary-element-light);
    color: var(--color-primary-element-light-text);
}
.agenda-list__sign {
    flex: none;
    width: 16px;
}
.agenda-list__title {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
}
.agenda-list small {
    flex: none;
    color: var(--color-text-maxcontrast);
}
.agenda-list .is-present small {
    color: inherit;
}
.agenda-list__hint {
    padding: 4px 6px 0;
}
@media (max-height: 500px) {
    .agenda-list__hint {
        display: none;
    }
}
</style>
