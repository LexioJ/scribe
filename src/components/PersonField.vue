<template>
    <div class="person-field">
        <span :id="`${id}-label`" class="person-field__label">{{ label }}</span>
        <div class="person-field__row">
            <NcPopover
                class="person-field__popover"
                popup-role="dialog"
                placement="bottom-start"
                shift-cross-axis
                :shown="isOpen"
                @after-show="focusForm"
                @update:shown="setOpen">
                <template #trigger>
                    <button ref="button" type="button" class="person-field__button" @keydown="openWith" :aria-labelledby="`${id}-label ${id}-name`" :aria-disabled="isReadonly">
                        <PersonAvatar v-if="modelValue" :name="modelValue" :user-id="userId" :size="24" />
                        <span :id="`${id}-name`" :class="{ 'person-field__empty': !modelValue }">{{ modelValue || t('scribe', 'Choose a person') }}</span>
                        <DownIcon :size="18" />
                    </button>
                </template>
                <PersonForm class="person-field__form" :label="label" :initial-name="modelValue" :typed="typed" :people="choices" @submit="choose" @cancel="choose(modelValue)" />
            </NcPopover>
            <NcButton v-if="modelValue && !isReadonly" variant="tertiary" :aria-label="t('scribe', 'Remove {name}', { name: modelValue }, undefined, { escape: false, sanitize: false })" :title="t('scribe', 'Remove {name}', { name: modelValue }, undefined, { escape: false, sanitize: false })" @click="choose('')">
                <template #icon><CloseIcon :size="18" /></template>
            </NcButton>
        </div>
    </div>
</template>

<script setup>
import { computed, nextTick, ref, useId } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcPopover } from '@nextcloud/vue'
import DownIcon from 'vue-material-design-icons/ChevronDown.vue'
import CloseIcon from 'vue-material-design-icons/Close.vue'
import PersonAvatar from './PersonAvatar.vue'
import PersonForm from './PersonForm.vue'
import { personKey } from '../utils/transcriptDocument.js'

/** Somebody in the call, from the contacts, or any other name. Empty: nobody */
const props = defineProps({
    label: { type: String, required: true },
    modelValue: { type: String, required: true },
    /** Everybody in the call, see listPeople() in talkCall.js */
    people: { type: Array, default: () => [] },
    isReadonly: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue'])

const id = useId()
const isOpen = ref(false)
const button = ref(null)

/** Each person once, whatever number of devices they use */
const choices = computed(() => [...new Map(props.people.map(({ name, user }) => {
    const person = { name, userId: user?.id ?? null }
    return [personKey(person), { key: personKey(person), ...person }]
})).values()])
const userId = computed(() => choices.value.find(({ name }) => name === props.modelValue)?.userId ?? null)

/** Whoever gets here with the keyboard just goes on typing */
const typed = ref('')
function openWith(event) {
    if (event.key.length !== 1 || event.key === ' ' || event.ctrlKey || event.metaKey || event.altKey || props.isReadonly) return
    event.preventDefault()
    // Talk switches the microphone with "m" and raises the hand with "r"
    event.stopPropagation()
    // The form needs a moment, and until then all letters come here
    typed.value = isOpen.value ? typed.value + event.key : event.key
    isOpen.value = true
}
function setOpen(isShown) {
    isOpen.value = isShown && !props.isReadonly
    if (!isOpen.value) typed.value = ''
}

/** The form is mounted before it is visible, and only then can it take the focus */
function focusForm() {
    const input = document.querySelector('.person-field__form input')
    input?.select()
    if (typed.value) input?.setSelectionRange(input.value.length, input.value.length)
}

async function choose(name) {
    setOpen(false)
    emit('update:modelValue', name)
    await nextTick()
    button.value?.focus()
}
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
    margin-top: 2px;
}
.person-field__popover {
    flex: 1;
    min-width: 0;
}
.person-field__button {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    min-height: var(--default-clickable-area, 34px);
    margin: 0;
    padding: 4px 8px;
    border: 1px solid var(--color-border-maxcontrast);
    border-radius: var(--border-radius-element, 8px);
    background: var(--color-main-background);
    color: var(--color-main-text);
    font-weight: normal;
    text-align: start;
}
.person-field__button:hover,
.person-field__button:focus-visible {
    border-color: var(--color-main-text);
    outline: 2px solid var(--color-main-text);
}
.person-field__button > span:not([aria-hidden]) {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.person-field__empty {
    color: var(--color-text-maxcontrast);
}
.person-field__form {
    width: min(320px, 90vw);
}
</style>
