<template>
    <input
        :id="id"
        ref="input"
        :value="modelValue"
        type="text"
        maxlength="200"
        autocomplete="off"
        :readonly="isReadonly"
        v-bind="{ ...$attrs, ...list }"
        @input="follow"
        @focus="enter"
        @click="click"
        @blur="isOpen = false"
        @keydown="press"
        @keyup.esc="letGo">
    <!-- Above everything else on the page, and nothing moves for it. The cursor stays in the field. -->
    <div v-if="isShown" ref="popup" popover="manual" class="topic-field" @mousedown.prevent>
        <div :id="`${id}-list`" ref="box" class="topic-field__list" role="listbox" tabindex="-1" :aria-label="t('scribe', 'Agenda')">
            <div
                v-for="(item, i) in shown"
                :id="`${id}-item-${i}`"
                :key="items.indexOf(item)"
                class="topic-field__item"
                role="option"
                :aria-selected="item === active"
                @click="choose(item)">
                <span class="topic-field__title">{{ item.number }} {{ item.title }}</span>{{ ' ' }}
                <small v-if="item.isTopic">{{ t('scribe', 'is a topic already') }}</small>
            </div>
        </div>
        <small class="topic-field__hint" aria-hidden="true">{{ hint }}</small>
    </div>
    <span v-if="items.length" :id="`${id}-hint`" class="hidden-visually">{{ hint }}</span>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { isWithMouse } from '../utils/focus.js'
import { isComposing } from '../utils/keys.js'
import { placeAround } from '../utils/placeList.js'
import { NO_CHOICES, proposalOf } from '../utils/topics.js'

/**
 * The title of a topic, with the items of the agenda below it. What stands in the field is what is saved: the arrows put an item there,
 * and nothing that was typed ever becomes one by itself, because titles of one's own are normal here. So "Budget" stays "Budget" also if
 * there is a "Budget 2027". Without an agenda it is a plain field.
 */
defineOptions({ inheritAttrs: false })
const props = defineProps({
    /** Its name stands outside, as a label */
    id: { type: String, required: true },
    modelValue: { type: String, required: true },
    /** See readChoices() */
    choices: { type: Object, default: () => NO_CHOICES },
    /** Nobody has touched it so far: what stands there is the proposal */
    isProposed: { type: Boolean, default: true },
    isReadonly: { type: Boolean, default: false },
    /** Where the list stands, see findPlaceAround() */
    isBeside: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue', 'update:isProposed'])
defineExpose({ focus: () => input.value.focus(), select: () => input.value.select() })

const hint = t('scribe', 'From the agenda. You can also type a title of your own.')
const input = ref(null)
const popup = ref(null)
const box = ref(null)
const isOpen = ref(false)
const items = computed(() => props.choices?.items ?? [])
/** What somebody has typed. An item that was chosen is none, so the whole list is there again. */
const typed = ref(props.modelValue === proposalOf(props.choices ?? NO_CHOICES) ? '' : props.modelValue)
const active = shallowRef(typed.value ? null : items.value[props.choices?.next] ?? null)
const shown = computed(() => {
    const words = typed.value.trim().toLowerCase()
    return items.value.filter(({ number, title }) => `${number} ${title}`.toLowerCase().includes(words))
})
const isShown = computed(() => isOpen.value && !props.isReadonly && shown.value.length > 0)
const list = computed(() => items.value.length
    ? {
        role: 'combobox',
        'aria-autocomplete': 'list',
        'aria-expanded': isShown.value,
        'aria-controls': isShown.value ? `${props.id}-list` : undefined,
        'aria-activedescendant': isShown.value && active.value ? `${props.id}-item-${shown.value.indexOf(active.value)}` : undefined,
        'aria-describedby': `${props.id}-hint`,
    }
    : {})

/** Enter was held down, or pressed twice, on the button that has opened this form: nobody has read the proposal by then */
const READ_MS = 300
let openedAt = 0
let isEntering = false // with the mouse: the click that follows would take the marking away
function enter() {
    if (!items.value.length || props.isReadonly) return
    openedAt = performance.now()
    isEntering = isWithMouse()
    isOpen.value = true
    if (!typed.value) input.value.select()
}
function click() {
    if (!items.value.length || props.isReadonly) return
    isOpen.value = true
    if (isEntering && !typed.value) input.value.select()
    isEntering = false
}
let hasActed = !props.isProposed
let own = props.modelValue // what stands there because of this field
function put(title) {
    hasActed = true
    own = title
    emit('update:modelValue', title)
    emit('update:isProposed', false)
}
/** The same form stands in several places, and somebody has gone on with it in another one */
watch(() => props.modelValue, (title) => {
    if (title === own) return
    own = title
    hasActed = true
    // Maybe it was chosen there, but what was typed must not be replaced by the next letter
    active.value = null
    typed.value = title
})
function follow({ target }) {
    isOpen.value = true
    active.value = null
    typed.value = target.value
    put(target.value)
}
function choose(item) {
    isOpen.value = false
    active.value = item
    typed.value = ''
    put(item.title)
}
function move(step) {
    hasActed = true
    if (!isOpen.value) { isOpen.value = true; return }
    const all = shown.value
    if (!all.length) return
    const at = all.indexOf(active.value)
    const next = at < 0 && step < 0 ? all.length - 1 : at + step
    // In front of the first one stands what was typed
    if (next < 0 && !typed.value) return
    if (next >= all.length) return
    active.value = all[next] ?? null
    put(active.value?.title ?? typed.value)
    // The next letter replaces it, as with the proposal
    if (active.value) requestAnimationFrame(() => { if (document.activeElement === input.value && active.value) input.value.select() })
}
/** Enter is left to the form around it: it saves what stands there */
function press(event) {
    if (!items.value.length || props.isReadonly || isComposing(event)) return
    const { key } = event
    if (key === 'Enter' && (event.repeat || event.timeStamp - openedAt < READ_MS)) event.preventDefault()
    else if ((key === 'ArrowDown' || key === 'ArrowUp') && !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey) {
        event.preventDefault()
        move(key === 'ArrowDown' ? 1 : -1)
        // The list has come by itself: whoever has done nothing with it means the form. They thought it was gone, and the next letter went astray.
    } else if (key === 'Escape' && isShown.value && hasActed) {
        event.preventDefault()
        event.stopPropagation()
        isOpen.value = false
        hasClosedList = true
    } else hasClosedList = false
}
let hasClosedList = false
/** NcPopover around the form would close when the same key goes up */
function letGo(event) {
    if (hasClosedList) event.stopPropagation()
    hasClosedList = false
}

function place() {
    if (!popup.value) return
    const measure = () => box.value.scrollHeight + popup.value.offsetHeight - box.value.offsetHeight
    const need = measure()
    placeAround(popup.value, input.value, { isBeside: props.isBeside, need })
    // With this width the lines may break
    if (measure() !== need) placeAround(popup.value, input.value, { isBeside: props.isBeside, need: measure() })
}
function showActive() {
    const item = active.value && document.getElementById(`${props.id}-item-${shown.value.indexOf(active.value)}`)
    // Only the list: scrollIntoView() would move the page as well
    if (item && box.value) box.value.scrollTop = Math.min(Math.max(box.value.scrollTop, item.offsetTop + item.offsetHeight - box.value.clientHeight), item.offsetTop)
}
watch(isShown, (is) => {
    if (!is) return
    popup.value.showPopover?.()
    place()
    showActive()
}, { flush: 'post' })
watch(active, showActive, { flush: 'post' })

const follows = [[window, 'resize'], [window, 'scroll'], ...(window.visualViewport ? [[window.visualViewport, 'resize']] : [])]
const onScroll = ({ target }) => { if (target !== box.value) place() }
onMounted(() => follows.forEach(([from, name]) => from.addEventListener(name, onScroll, true)))
onBeforeUnmount(() => follows.forEach(([from, name]) => from.removeEventListener(name, onScroll, true)))
</script>

<style scoped>
.topic-field {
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
    font-size: var(--default-font-size, 15px);
    line-height: 1.4;
    text-align: start;
}
.topic-field__list {
    position: relative; /* for the place of an item */
    flex: 0 1 auto;
    min-height: 0;
    overflow-y: auto;
}
.topic-field__item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 32px;
    padding: 3px 6px;
    border-radius: 4px;
    cursor: pointer;
}
.topic-field__item:hover {
    background: var(--color-background-hover);
}
/* It is saved with the next key, so nobody shall overlook it */
.topic-field__item[aria-selected=true] {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
    background: var(--color-primary-element-light);
    color: var(--color-primary-element-light-text);
}
.topic-field__item > * {
    cursor: inherit;
}
.topic-field__title {
    min-width: 0;
    overflow-wrap: anywhere;
}
.topic-field__item small {
    flex: none;
    max-width: 50%;
    color: var(--color-text-maxcontrast);
}
.topic-field__item[aria-selected=true] small {
    color: inherit;
}
.topic-field__hint {
    flex: none;
    padding: 4px 6px 0;
    color: var(--color-text-maxcontrast);
}
@media (max-height: 500px) {
    .topic-field__hint {
        display: none;
    }
}
</style>
