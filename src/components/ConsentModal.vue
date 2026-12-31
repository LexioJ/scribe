<template>
    <!-- In a hall nobody can ask everyone. All test persons pressed “Everyone agrees” there, and it was not true. -->
    <NcDialog v-if="show && purpose === Purpose.CAPTIONS" :name="t('scribe', 'Have you told them?')" size="normal" no-close @closing="$emit('cancel')">
        <!-- Wide enough that its buttons are not cut off, and that at 200 % all of it is in sight, above all what is confirmed -->
        <p class="consent">{{ t('scribe', 'Scribe listens and shows you what is said as text. It does not store the sound, and the text only if you choose “Keep text”.') }}</p>
        <p class="consent">{{ t('scribe', 'Tell whoever is speaking before you start: at a lecture the speaker or the host, in a small group everyone. For example: “I am hard of hearing, read along, and may keep the text. Is that all right?”') }}</p>
        <p>{{ t('scribe', 'Please confirm that they know about it and agree.') }}</p>
        <template #actions>
            <div class="consent__buttons">
                <NcButton variant="tertiary" @click="$emit('cancel')">{{ t('scribe', 'Cancel') }}</NcButton>
                <NcButton variant="primary" @click="$emit('confirm')">{{ t('scribe', 'They agree, start') }}</NcButton>
            </div>
        </template>
    </NcDialog>
    <NcDialog v-else-if="show" :name="t('scribe', 'Does everyone know?')" no-close @closing="$emit('cancel')">
        <p>{{ t('scribe', 'Please confirm that everyone present knows about the recording and agrees to it.') }}</p>
        <p v-if="keepsSound">{{ t('scribe', 'After the recording, the speech service of your administration writes a more accurate text from the sound. Then Scribe deletes its copy.') }}</p>
        <template #actions>
            <div class="consent__buttons">
                <NcButton variant="tertiary" @click="$emit('cancel')">{{ t('scribe', 'Cancel') }}</NcButton>
                <NcButton variant="primary" @click="$emit('confirm')">{{ t('scribe', 'Everyone agrees, start') }}</NcButton>
            </div>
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

<style scoped>
.consent {
    margin-block-end: 8px;
}
/* On a phone one below the other, otherwise the end of the long one is cut off */
.consent__buttons {
    display: flex;
    flex-wrap: wrap;
    justify-content: flex-end;
    gap: 8px;
}
</style>
