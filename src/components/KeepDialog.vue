<template>
    <NcDialog :name="t('scribe', 'Keep the text?')" @closing="$emit('cancel')">
        <p>{{ t('scribe', 'Nothing has been saved so far. If you do not keep the text, it is gone for good.') }}</p>
        <template #actions>
            <NcButton variant="tertiary" @click="$emit('discard')">{{ t('scribe', 'Discard text') }}</NcButton>
            <NcButton ref="keepButton" variant="primary" @click="$emit('keep')">{{ t('scribe', 'Keep text') }}</NcButton>
        </template>
    </NcDialog>
</template>

<script setup>
import { onMounted, ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcDialog } from '@nextcloud/vue'

/** Closing it is no answer: the recording goes on, and nothing is saved or thrown away */
defineEmits(['keep', 'discard', 'cancel'])

const keepButton = ref(null)
// After the dialog has given the focus to its first button: Enter must never throw something away
onMounted(() => setTimeout(() => keepButton.value?.$el.focus()))
</script>
