<template>
    <header class="bar">
        <p class="bar__status" role="status">
            <NcLoadingIcon v-if="isWaiting" :size="20" />
            <span v-else class="bar__dot" :class="{ 'bar__dot--live': state === 'recording' }" aria-hidden="true" />
            <!-- For whoever does not hear, in its place. A screen reader would say it all the time. -->
            <span :class="{ 'hidden-visually': hearingText }">{{ statusText }}</span>
            <span v-if="hearingText" aria-hidden="true">{{ hearingText }}</span>
        </p>
        <span v-if="state === 'recording' || state === 'paused'" class="bar__time">{{ time }}</span>
        <MicMeter v-if="meter && (state === 'recording' || state === 'paused')" :meter="meter" />
        <div v-if="state === 'recording' || state === 'paused'" class="bar__actions">
            <NcButton v-if="state === 'recording'" variant="secondary" @click="$emit('pause')">
                <template #icon><PauseIcon :size="20" /></template>
                {{ t('scribe', 'Pause') }}
            </NcButton>
            <NcButton v-else variant="primary" @click="$emit('resume')">
                <template #icon><PlayIcon :size="20" /></template>
                {{ t('scribe', 'Continue') }}
            </NcButton>
            <NcButton variant="error" @click="$emit('stop')">
                <template #icon><StopIcon :size="20" /></template>
                {{ t('scribe', 'Finish') }}
            </NcButton>
        </div>
        <NcNoteCard v-if="isServerAway" type="warning" class="bar__hint">
            {{ t('scribe', 'The server does not answer at the moment. The sound waits in this browser and is written down as soon as the server is back.') }}
        </NcNoteCard>
        <NcNoteCard v-else-if="isTooQuiet" type="warning" class="bar__hint">
            {{ t('scribe', 'I can hardly hear you. Move closer to the microphone or check which one is selected.') }}
        </NcNoteCard>
        <NcNoteCard v-else-if="hasOnlyText" type="warning" class="bar__hint">
            {{ t('scribe', 'The document does not open.') }} {{ t('scribe', 'The text is collected here and saved at the end. Reload the page only after that.') }}
        </NcNoteCard>
    </header>
</template>

<script setup>
import { computed } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcLoadingIcon, NcNoteCard } from '@nextcloud/vue'
import PauseIcon from 'vue-material-design-icons/Pause.vue'
import PlayIcon from 'vue-material-design-icons/Play.vue'
import StopIcon from 'vue-material-design-icons/Stop.vue'
import MicMeter from './MicMeter.vue'

const props = defineProps({
    state: { type: String, required: true },
    step: { type: String, default: 'idle' },
    time: { type: String, default: '' },
    isTooQuiet: { type: Boolean, default: false },
    /** See useMicMeter(), null if there is no microphone */
    meter: { type: Object, default: null },
    /** 'soon' | 'quiet' | null, see useHearing() */
    hearing: { type: String, default: null },
    isServerAway: { type: Boolean, default: false },
    /** The document did not open */
    hasOnlyText: { type: Boolean, default: false },
})
defineEmits(['pause', 'resume', 'stop'])

const hearingText = computed(() => props.state === 'recording' && props.hearing
    ? { quiet: t('scribe', 'It is quiet right now'), soon: t('scribe', 'The text is coming …') }[props.hearing]
    : '')
const isWaiting = computed(() => props.state === 'connecting' || props.state === 'finishing')

const statusText = computed(() => {
    if (props.state === 'recording') return t('scribe', 'Listening')
    if (props.state === 'paused') return t('scribe', 'Paused')
    if (props.state === 'finishing') return t('scribe', 'Writing down the last words …')
    return {
        'language-pack': t('scribe', 'Downloading the language pack. This happens only once.'),
        model: t('scribe', 'Loading speech recognition. The first time can take a minute.'),
        microphone: t('scribe', 'Please allow the microphone in your browser.'),
    }[props.step] ?? t('scribe', 'Getting ready …')
})
</script>

<style scoped>
.bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    /* leaves room for the navigation toggle */
    padding: 10px 20px 10px 56px;
    border-bottom: 1px solid var(--color-border);
}
.bar__status {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
    min-height: 44px;
    font-weight: 600;
}
.bar__dot {
    position: relative;
    flex: none;
    width: 14px;
    height: 14px;
    margin-inline: 4px; /* for the ring */
    border-radius: 50%;
    background: var(--color-text-maxcontrast);
}
/* --color-error is a pale background in current versions of Nextcloud, hardly to be seen */
.bar__dot--live {
    background: var(--color-element-error, #d91812);
}
.bar__dot--live::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: inherit;
    animation: pulse 1.6s ease-out infinite;
}
.bar__time {
    font-variant-numeric: tabular-nums;
    color: var(--color-text-maxcontrast);
}
.bar__actions {
    display: flex;
    gap: 8px;
    margin-inline-start: auto;
}
.bar__hint {
    flex-basis: 100%;
    margin: 0;
}
/* Enlarged pages: the text needs the room */
@media (max-height: 500px) {
    .bar {
        padding-block: 2px;
    }
}
@keyframes pulse {
    from { transform: scale(1); opacity: .6; }
    70%, to { transform: scale(2.3); opacity: 0; }
}
/* A ring that stands still */
@media (prefers-reduced-motion: reduce) {
    .bar__dot--live::after { animation: none; transform: scale(1.6); opacity: .3; }
}
</style>
