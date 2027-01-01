<template>
    <NcDialog :name="title" size="normal" @closing="$emit('close')">
        <p class="unsent__hint">{{ t('scribe', 'This text only lies on this device. You can read and copy it, and change it as soon as it is stored.') }}</p>
        <!-- With the keyboard, only something with the focus can be scrolled -->
        <div class="unsent__text" role="region" tabindex="0" :aria-label="t('scribe', 'Text of the transcript')">{{ text }}</div>
        <template #actions>
            <NcButton variant="primary" @click="copy">{{ t('scribe', 'Copy text') }}</NcButton>
        </template>
    </NcDialog>
</template>

<script setup>
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcDialog } from '@nextcloud/vue'
import { tell, tellError } from '../utils/tell.js'

const props = defineProps({
    title: { type: String, required: true },
    text: { type: String, required: true },
})
defineEmits(['close'])

async function copy() {
    try {
        await navigator.clipboard.writeText(props.text)
        tell(t('scribe', 'Text copied'))
    } catch {
        tellError(t('scribe', 'The text could not be copied.'))
    }
}
</script>

<style scoped>
.unsent__hint {
    margin-bottom: 12px;
    color: var(--color-text-maxcontrast);
}
.unsent__text {
    max-height: 60vh;
    overflow: auto;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
}
.unsent__text:focus-visible {
    outline: 2px solid var(--color-main-text);
}
</style>
