<template>
    <!-- Whoever has switched it on once has it on in every meeting, and maybe only looks at the text -->
    <NcPopover v-model:shown="isShown" popup-role="dialog" no-auto-focus>
        <template #trigger="{ attrs = {} } = {}">
            <button v-bind="attrs" type="button" class="ai-sign" :aria-label="t('scribe', 'The AI is reading along')">
                <AiIcon :size="18" />
                <span class="ai-sign__long">{{ t('scribe', 'AI is reading along') }}</span>
                <span class="ai-sign__short">{{ t('scribe', 'AI') }}</span>
            </button>
        </template>
        <div class="ai-sign__more" role="dialog" :aria-label="t('scribe', 'The AI is reading along')">
            <p>{{ inCall ? t('scribe', 'The AI gets the text every few minutes and suggests decisions, tasks and notes. That also counts for later calls, until you switch it off.') : t('scribe', 'The AI gets the text every few minutes and suggests decisions, tasks and notes. That also counts for later recordings, until you switch it off.') }}</p>
            <NcButton variant="secondary" @click="$emit('off')">{{ t('scribe', 'Switch off') }}</NcButton>
        </div>
    </NcPopover>
</template>

<script setup>
import { ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcPopover } from '@nextcloud/vue'
import AiIcon from 'vue-material-design-icons/CreationOutline.vue'

defineProps({ inCall: { type: Boolean, default: false } })
defineEmits(['off'])

const isShown = ref(false)
</script>

<style scoped>
/* Twice, because Nextcloud's rule for buttons is stronger, and its margin made the bar higher */
.ai-sign.ai-sign {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 34px;
    margin: 0;
    padding: 0 10px;
    border: 1px solid var(--color-border-maxcontrast);
    border-radius: var(--border-radius-element, 8px);
    background: var(--color-main-background);
    color: var(--color-main-text);
    font-weight: normal;
    white-space: nowrap;
}
.ai-sign:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: 2px;
}
.ai-sign__short {
    display: none;
}
.ai-sign__more {
    max-width: 320px;
    padding: 14px 16px;
}
.ai-sign__more p {
    margin: 0 0 10px;
}
/* On a phone the room belongs to the buttons, elsewhere to the warnings, see RecordingBar, which is the container */
@container (max-width: 760px) {
    .ai-sign__long {
        display: none;
    }
    .ai-sign__short {
        display: inline;
    }
}
</style>
