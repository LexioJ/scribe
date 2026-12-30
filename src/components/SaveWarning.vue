<template>
    <NcNoteCard type="warning" role="alert">
        {{ t('scribe', 'The transcript could not be saved completely. Maybe the connection is lost, or your storage is full. What is missing only stands on this page: leave it open until it is saved.') }}
        <div class="save-warning__buttons">
            <NcButton variant="secondary" :disabled="isTrying" @click="tryAgain">{{ t('scribe', 'Try again') }}</NcButton>
            <NcButton variant="tertiary" @click="copy">{{ t('scribe', 'Copy text') }}</NcButton>
        </div>
    </NcNoteCard>
</template>

<script setup>
import { ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcNoteCard } from '@nextcloud/vue'
import { error } from '../utils/logger.js'
import { tell, tellError } from '../utils/tell.js'

/** @see useCallSession: the document stays open meanwhile */
const props = defineProps({
    saveAgain: { type: Function, required: true },
    getText: { type: Function, required: true },
})

const isTrying = ref(false)
async function tryAgain() {
    isTrying.value = true
    const isSaved = await props.saveAgain()
    isTrying.value = false
    if (isSaved) tell(t('scribe', 'Everything is saved now.'))
    else tellError(t('scribe', 'The text could not be saved.'))
}
async function copy() {
    try {
        await navigator.clipboard.writeText(props.getText())
        tell(t('scribe', 'Text copied'))
    } catch (err) {
        error('Copy failed', err)
        tellError(t('scribe', 'The text could not be copied.'))
    }
}
</script>

<style scoped>
.save-warning__buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 8px;
}
</style>
