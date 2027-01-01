<template>
    <div class="person-field">
        <label :for="`${id}-input`" class="person-field__label">{{ label }}</label>
        <div class="person-field__row">
            <PersonAvatar v-if="modelValue && text === modelValue" class="person-field__avatar" :name="modelValue" :user-id="account ?? onlyAccount" :size="24" />
            <input
                :id="`${id}-input`"
                ref="input"
                v-model="text"
                type="text"
                role="combobox"
                maxlength="100"
                autocomplete="off"
                aria-autocomplete="list"
                :aria-expanded="isOpen"
                :aria-controls="isOpen ? `${id}-list` : undefined"
                :aria-activedescendant="active ? idOf(active) : undefined"
                :aria-describedby="`${id}-hint`"
                :placeholder="t('scribe', 'Choose a person')"
                :readonly="isReadonly"
                @focus="open"
                @click="openWithClick"
                @blur="leave"
                @input="follow"
                @keydown="press">
            <!-- Only for the mouse: with the keyboard it would stand between the person and the date. There, the field is simply emptied. -->
            <button v-if="modelValue && !isReadonly" type="button" class="person-field__remove" tabindex="-1" :aria-label="removeLabel" :title="removeLabel" @mousedown.prevent @click="remove">
                <CloseIcon :size="18" />
            </button>
            <DownIcon class="person-field__down" :size="18" />
        </div>
        <span :id="`${id}-hint`" class="hidden-visually">{{ hint }}</span>
        <!-- Above everything else on the page, and nothing moves for it. The cursor stays in the field. -->
        <div v-if="isOpen" ref="popup" popover="manual" class="person-field__popup" @mousedown.prevent>
            <div :id="`${id}-list`" ref="list" class="person-field__list" role="listbox" tabindex="-1" :aria-label="label">
                <div v-for="group in groups" :key="group.label ?? 'top'" :role="group.label ? 'group' : 'presentation'" :aria-label="group.label">
                    <div v-if="group.label" class="person-field__group" aria-hidden="true">{{ group.label }}</div>
                    <div
                        v-for="option in group.options"
                        :id="idOf(option)"
                        :key="option.id"
                        class="person-field__option"
                        role="option"
                        :aria-selected="option === active"
                        @click="choose(option)">
                        <PersonAvatar v-if="!option.isPlain" :name="option.name" :user-id="option.userId" :url="option.avatar" :size="24" />
                        <span class="person-field__name">{{ option.label ?? option.name }}</span>
                        <small v-if="option.detail">{{ option.detail }}</small>
                    </div>
                </div>
            </div>
            <small class="person-field__hint" aria-hidden="true">{{ hint }}</small>
        </div>
    </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import DownIcon from 'vue-material-design-icons/ChevronDown.vue'
import CloseIcon from 'vue-material-design-icons/Close.vue'
import PersonAvatar from './PersonAvatar.vue'
import { usePeopleSearch } from '../composables/usePeopleSearch.js'
import { findAccount } from '../utils/accounts.js'
import { findContacts } from '../utils/contacts.js'
import { isComposing } from '../utils/keys.js'
import { placeList } from '../utils/placeList.js'
import { platformName } from '../utils/platform.js'
import { personKey } from '../utils/transcriptDocument.js'

/**
 * Somebody in the call, from the contacts, or any other name. Empty: nobody.
 *
 * The list opens with the focus, and whoever is highlighted is taken with Tab, Enter, or by going elsewhere. So nobody is highlighted
 * before somebody has typed or used the arrows: Tab through the form changes nothing.
 */
const props = defineProps({
    label: { type: String, required: true },
    modelValue: { type: String, required: true },
    /** The account of whoever stands there, null: only a name, or nobody knows which of two */
    account: { type: String, default: null },
    /** Everybody in the call, see listPeople() in talkCall.js */
    people: { type: Array, default: () => [] },
    isReadonly: { type: Boolean, default: false },
})
/** typing: the name as it stands in the field, before anybody has taken it; null: nobody is typing */
const emit = defineEmits(['update:modelValue', 'update:account', 'typing'])
defineExpose({
    focus: options => input.value.focus(options),
    /** Somebody was typing here when the form had to be made anew */
    goOn() {
        isTyped.value = true
        input.value.focus({ preventScroll: true })
        input.value.setSelectionRange(text.value.length, text.value.length)
        follow()
    },
})

const plain = { escape: false, sanitize: false }
const id = useId()
const input = ref(null)
const popup = ref(null)
const list = ref(null)
const hint = t('scribe', 'Any name, or someone from {platform}', { platform: platformName() }, undefined, plain)
const removeLabel = computed(() => t('scribe', 'Remove {name}', { name: props.modelValue }, undefined, plain))

const text = ref(props.modelValue)
const isOpen = ref(false)
/** Somebody has typed something that is not taken yet */
const isTyped = ref(false)
const activeId = ref(null)

/** Each person once, whatever number of devices they use */
const choices = computed(() => {
    const all = [...new Map(props.people.map(({ name, user }) => {
        const person = { name, userId: user?.id ?? null }
        return [personKey(person), { key: personKey(person), ...person }]
    })).values()]
    // Two people with the very same name: only this tells them apart
    return all.map(person => all.some(other => other.name === person.name && other.key !== person.key)
        ? { ...person, isNamesake: true, detail: person.userId ?? t('scribe', 'without an account') }
        : person)
})
const onlyAccount = computed(() => findAccount(props.modelValue, props.people).userId)

const { query, me, matches, present, found, contacts, find, searchFor } = usePeopleSearch({ people: () => choices.value, search: findContacts })
// The keys of contacts without an account are only numbers, and the next answer gives them to somebody else
const nameOf = ({ key, name }) => `${key} ${name}`
const toOption = (person) => ({ ...person, id: nameOf(person) })
/** What stands in the field, as it is. Always the first one, so that it can be seen: whoever writes "Anna" may not mean Anna Berger. */
const asTyped = computed(() => {
    if (!isTyped.value) return null
    const name = text.value.trim()
    if (name) return { id: 'typed', name, label: t('scribe', '“{quote}”', { quote: name }, undefined, plain), isPlain: true }
    return props.modelValue ? { id: 'typed', name: '', label: t('scribe', 'Nobody'), isPlain: true } : null
})
const groups = computed(() => {
    const isOther = ({ key }) => key !== me?.key
    return [
        // Most people look for themselves
        { options: [asTyped.value, me && matches(me) && toOption(me)].filter(Boolean) },
        { label: t('scribe', 'In this conversation'), options: present.value.filter(isOther).map(toOption) },
        { label: t('scribe', 'Contacts'), options: found.value.filter(isOther).map(toOption) },
    ].filter(({ options }) => options.length)
})
const options = computed(() => groups.value.flatMap(({ options }) => options))
/** Never somebody else than before because of an answer of the server. If they are gone, it is what was typed. */
const active = computed(() => !isOpen.value || !activeId.value ? null : options.value.find(({ id }) => id === activeId.value) ?? asTyped.value)
const idOf = (option) => `${id}-option-${options.value.indexOf(option)}`

/** "wolf" means Jonas Wolf, "er" does not mean Anna Berger */
function findMeant(words) {
    const typed = words.trim().toLowerCase()
    if (!typed) return null
    // Which of two with the same name is meant, only people can say
    const people = options.value.filter(option => option !== asTyped.value && !option.isNamesake)
    return people.find(({ name }) => name.toLowerCase() === typed) ?? people.find(({ name }) => ` ${name.toLowerCase()}`.includes(` ${typed}`))
}

/**
 * The server has found somebody a moment later: a key that comes at once cannot mean them, nobody has seen it yet. That goes by the
 * person and not by the last change: with one more letter in between, somebody unseen was taken.
 */
const REACT_MS = 400
const seenSince = new Map() // when they have appeared in the list, or were highlighted without a key
const isSeen = ({ id }, at) => at - (seenSince.get(id) ?? -Infinity) >= REACT_MS
watch([contacts, choices], (now, before) => {
    const known = new Set(before.flat().map(nameOf))
    for (const id of now.flat().map(nameOf)) if (!known.has(id)) seenSince.set(id, performance.now())
}, { flush: 'sync' })
const isChosen = ref(false) // with the arrows
watch(found, () => {
    if (active.value !== asTyped.value || !asTyped.value || isChosen.value) return
    const meant = findMeant(text.value)
    if (!meant) return
    activeId.value = meant.id
    seenSince.set(meant.id, performance.now())
})

let isQuiet = false // the focus comes back to the field, and nobody wants to choose
function open() {
    if (isOpen.value || props.isReadonly || isQuiet) return
    if (!isTyped.value) {
        query.value = ''
        activeId.value = null
        input.value.select()
    }
    isOpen.value = true
    find()
}
function openWithClick() {
    open()
    // Otherwise the next letter stands in the middle of the name
    if (!isTyped.value && isOpen.value) input.value.select()
}
function close() {
    isOpen.value = isChosen.value = false
    activeId.value = null
}
function follow() {
    isTyped.value = true
    isChosen.value = false
    open()
    searchFor(text.value)
    activeId.value = (findMeant(text.value) ?? asTyped.value)?.id ?? null
}

function choose({ name, userId = null }) {
    close()
    isTyped.value = isChosen.value = false
    text.value = name
    // Whoever goes through the form and changes nothing keeps the account
    if (name !== props.modelValue || userId !== null) emit('update:account', userId)
    if (name !== props.modelValue) emit('update:modelValue', name)
}
/** Whoever is highlighted. With a closed list it is what stands there. @param {number} at when the key was pressed */
function take(at = performance.now()) {
    if (active.value) choose(isChosen.value || isSeen(active.value, at) ? active.value : asTyped.value)
    else if (isTyped.value) choose({ name: text.value.trim() })
    else close()
}
/** Not if somebody has only gone to another window: then the field still is what has the focus on this page */
function leave() {
    if (document.activeElement !== input.value) take()
}

function move(step) {
    if (!isOpen.value) return open()
    const place = options.value.indexOf(active.value)
    const next = place < 0 ? (step > 0 ? 0 : options.value.length - 1) : place + step
    activeId.value = (options.value[next] ?? active.value)?.id ?? null
    isChosen.value = true
}

/** Tab and Enter are not stopped: the browser goes on to the next field, and the form around it saves */
function press(event) {
    if (isComposing(event) || props.isReadonly) return
    const { key } = event
    if (key === 'Tab' || (key === 'Enter' && !event.repeat)) take(event.timeStamp)
    else if (key === 'ArrowDown' || key === 'ArrowUp') {
        event.preventDefault()
        move(key === 'ArrowDown' ? 1 : -1)
    } else if (key === 'Escape' && isOpen.value) {
        event.preventDefault()
        event.stopPropagation()
        close()
    }
}

function remove() {
    choose({ name: '' })
    isQuiet = true
    input.value.focus()
    isQuiet = false
}

// The form may go while somebody is typing, for example because the call ends
const pending = computed(() => isChosen.value && active.value ? active.value.name : isTyped.value ? text.value.trim() : null)
watch(pending, name => emit('typing', name))

// The kind of an entry has changed, or somebody has chosen another sentence
watch(() => props.modelValue, (name) => { if (!isTyped.value) text.value = name })

const place = () => { if (popup.value) placeList(popup.value, input.value) }
watch(isOpen, (is) => {
    if (!is) return
    popup.value.showPopover?.()
    place()
}, { flush: 'post' })
watch(active, () => {
    const option = active.value && document.getElementById(idOf(active.value))
    // Only the list: scrollIntoView() would move the page as well
    if (option) list.value.scrollTop = Math.min(Math.max(list.value.scrollTop, option.offsetTop + option.offsetHeight - list.value.clientHeight), option.offsetTop)
}, { flush: 'post' })

const follows = [[window, 'resize'], [window, 'scroll'], ...(window.visualViewport ? [[window.visualViewport, 'resize']] : [])]
const onScroll = ({ target }) => { if (target !== list.value) place() }
onMounted(() => follows.forEach(([from, name]) => from.addEventListener(name, onScroll, true)))
onBeforeUnmount(() => follows.forEach(([from, name]) => from.removeEventListener(name, onScroll, true)))
</script>

<style scoped>
.person-field {
    margin-bottom: 8px;
}
.person-field__label {
    color: var(--color-text-maxcontrast);
    font-size: .9em;
}
.person-field__row {
    display: flex;
    align-items: center;
    gap: 4px;
    height: var(--default-clickable-area, 34px);
    margin-top: 2px;
    padding-inline: 6px;
    border: 1px solid var(--color-border-maxcontrast);
    border-radius: var(--border-radius-element, 8px);
    background: var(--color-main-background);
}
.person-field__row:hover,
.person-field__row:focus-within {
    border-color: var(--color-main-text);
    outline: 1px solid var(--color-main-text);
}
/* The frame is around all of it */
.person-field__row input,
.person-field__row input:is(:hover, :focus, :active) {
    flex: 1;
    min-width: 0;
    height: 100%;
    min-height: 0;
    margin: 0;
    padding: 0 2px;
    border: 0 !important;
    outline: none;
    box-shadow: none !important;
    background: none;
    color: var(--color-main-text);
    text-overflow: ellipsis;
}
.person-field__remove,
.person-field__remove:is(:hover, :focus, :active) {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: center;
    width: 24px;
    height: 24px;
    min-height: 0;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    color: var(--color-main-text);
}
.person-field__remove:hover {
    background: var(--color-background-hover);
}
/* A click on it means the field */
.person-field__down {
    flex: none;
    pointer-events: none;
}
.person-field__popup {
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
.person-field__list {
    position: relative; /* for the place of an option */
    flex: 1;
    min-height: 0;
    overflow-y: auto;
}
.person-field__group {
    padding: 6px 6px 2px;
    color: var(--color-text-maxcontrast);
    font-size: .9em;
    font-weight: 600;
}
.person-field__option {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 32px;
    padding: 3px 6px;
    border-radius: 4px;
    cursor: pointer;
}
.person-field__option:hover {
    background: var(--color-background-hover);
}
/* It is taken with the next key, so nobody shall overlook it */
.person-field__option[aria-selected=true] {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
    background: var(--color-primary-element-light);
    color: var(--color-primary-element-light-text);
}
.person-field__option > * {
    cursor: inherit;
}
.person-field__name {
    min-width: 0;
    overflow-wrap: anywhere;
}
.person-field__option small {
    min-width: 0;
    overflow: hidden;
    color: var(--color-text-maxcontrast);
    text-overflow: ellipsis;
    white-space: nowrap;
}
.person-field__hint {
    padding: 4px 6px 0;
    color: var(--color-text-maxcontrast);
}
@media (max-height: 500px) {
    .person-field__hint {
        display: none;
    }
}
</style>
