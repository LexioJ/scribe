<template>
    <NcDialog v-if="show" :name="t('scribe', 'Does everyone know?')" no-close @closing="$emit('cancel')">
        <p v-if="purpose === Purpose.CAPTIONS">{{ t('scribe', 'Please confirm that everyone present knows that Scribe is listening and agrees to it. Nothing is saved unless you choose “Keep text”.') }}</p>
        <p v-else>{{ t('scribe', 'Please confirm that everyone present knows about the recording and agrees to it.') }}</p>
        <p v-if="keepsSound">{{ t('scribe', 'After the recording, the speech service of your administration writes a more accurate text from the sound. Then Scribe deletes its copy.') }}</p>
        <template #actions>
            <NcButton variant="tertiary" @click="$emit('cancel')">{{ t('scribe', 'Cancel') }}</NcButton>
            <NcButton variant="primary" @click="$emit('confirm')">{{ t('scribe', 'Everyone agrees, start') }}</NcButton>
        </template>
    </NcDialog>
</template>

<script setup>
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcDialog } from '@nextcloud/vue'
import { Purpose } from '../utils/purposes.js'

defineProps({
    show: { type: Boolean, default: false },
    /** What the recording is for */
    purpose: { type: String, default: null },
    /** Sound is kept until the more accurate text is written */
    keepsSound: { type: Boolean, default: false },
})
defineEmits(['confirm', 'cancel'])
</script>
