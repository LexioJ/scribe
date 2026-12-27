<template>
    <select :value="modelValue" @change="change">
        <option v-for="{ value, label } in options" :key="value" :value="value">{{ label }}</option>
    </select>
</template>

<script setup>
import { computed, nextTick } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { EVERYBODY, MODERATORS, NOBODY } from '../talk/announcement.js'

/** Who works on the notes of a call as well */
const props = defineProps({
    modelValue: { type: String, required: true },
    /** Both people moderate such a conversation */
    isOneToOne: { type: Boolean, default: false },
    /** Without the question in front of it, nobody knows what "Only me" is about */
    explainsItself: { type: Boolean, default: false },
})
const emit = defineEmits(['update:modelValue'])

const options = computed(() => [
    { value: NOBODY, label: props.explainsItself ? t('scribe', 'Work on it: only me') : t('scribe', 'Only me') },
    ...(props.isOneToOne ? [] : [{ value: MODERATORS, label: props.explainsItself ? t('scribe', 'With moderators') : t('scribe', 'Moderators') }]),
    { value: EVERYBODY, label: props.explainsItself ? t('scribe', 'With everyone') : t('scribe', 'Everyone') },
])

async function change({ target }) {
    emit('update:modelValue', target.value)
    // Maybe it could not be changed
    await nextTick()
    target.value = props.modelValue
}
</script>
