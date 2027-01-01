<template>
    <NcDialog :name="t('scribe', 'Delete this transcript?')" size="small" @closing="$emit('answer', null)">
        <p>{{ text }}</p>
        <!-- Never ticked by itself: it cannot be recorded again -->
        <NcCheckboxRadioSwitch v-model="withSound" class="delete__sound" :description="t('scribe', 'Otherwise it stays in Files.')">
            {{ label }}
        </NcCheckboxRadioSwitch>
        <template #actions>
            <NcButton ref="cancelButton" variant="tertiary" @click="$emit('answer', null)">{{ t('scribe', 'Cancel') }}</NcButton>
            <NcButton variant="primary" @click="$emit('answer', { withSound })">{{ t('scribe', 'Delete') }}</NcButton>
        </template>
    </NcDialog>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcCheckboxRadioSwitch, NcDialog } from '@nextcloud/vue'

/** The question before a transcript is deleted that has a sound recording of its own */
const props = defineProps({
    text: { type: String, required: true },
    /** Names of the files. A dictation that went on has several. */
    sounds: { type: Array, required: true },
})
/** answer: null if nothing shall be deleted, otherwise { withSound } */
defineEmits(['answer'])

const withSound = ref(false)
const cancelButton = ref(null)
// After the dialog has given the focus to its first field: the space bar must not tick anything unasked
onMounted(() => setTimeout(() => cancelButton.value?.$el.focus()))
const plain = { escape: false, sanitize: false }
const label = computed(() => props.sounds.length === 1
    ? t('scribe', 'Also delete the sound recording “{name}”', { name: props.sounds[0] }, undefined, plain)
    : t('scribe', 'Also delete the sound recordings: {names}', { names: props.sounds.join(', ') }, undefined, plain))
</script>

<style scoped>
.delete__sound {
    margin-top: 12px;
    overflow-wrap: anywhere;
}
</style>
