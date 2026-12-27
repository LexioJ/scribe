<template>
    <!-- For the eye. A screen reader must not speak into the microphone; the warning below the bar comes if nothing is heard. -->
    <span class="meter" :class="`meter--${verdict ?? 'none'}`" :title="hint">
        <MicrophoneIcon :size="18" aria-hidden="true" />
        <span class="meter__track" aria-hidden="true">
            <span class="meter__bar" :style="{ transform: `scaleX(${meter.loudness.value.toFixed(3)})` }" />
        </span>
        <!-- All words lie in the same place, so nothing beside them moves -->
        <span class="meter__words">
            <span v-for="(word, key) in words" :key="key" class="meter__word" :class="{ 'meter__word--shown': key === verdict }">{{ word }}</span>
        </span>
    </span>
</template>

<script setup>
import { computed } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import MicrophoneIcon from 'vue-material-design-icons/MicrophoneOutline.vue'

const props = defineProps({
    /** See useMicMeter(). It changes 20 times a second, so only this small part of the page follows it. */
    meter: { type: Object, required: true },
})

const words = {
    quiet: t('scribe', 'Too quiet'),
    good: t('scribe', 'Good volume'),
    loud: t('scribe', 'Too loud'),
}
const verdict = computed(() => props.meter.verdict.value)
const hint = computed(() => ({
    quiet: t('scribe', 'Move closer to the microphone or speak a little louder.'),
    loud: t('scribe', 'Move away from the microphone a little or speak more quietly.'),
}[verdict.value]))
</script>

<style scoped>
.meter {
    --meter: var(--color-text-maxcontrast);
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--color-text-maxcontrast);
}
.meter--good { --meter: var(--color-element-success, var(--color-success)); }
.meter--quiet { --meter: var(--color-element-warning, var(--color-warning)); }
.meter--loud { --meter: var(--color-element-error, var(--color-error)); }
.meter__track {
    display: block;
    width: 96px;
    height: 8px;
    overflow: hidden;
    border-radius: 4px;
    background: var(--color-background-darker);
}
.meter__bar {
    display: block;
    height: 100%;
    background: var(--meter);
    transform-origin: left;
    transition: transform 60ms linear;
}
[dir='rtl'] .meter__bar { transform-origin: right; }
.meter__words { display: grid; }
.meter__word {
    grid-area: 1 / 1;
    visibility: hidden;
    white-space: nowrap;
}
.meter__word--shown { visibility: visible; }
/* Enlarged pages: the buttons beside it have to stay in the same line. The color says it as well. */
@media (max-height: 500px), (max-width: 700px) {
    .meter__track { width: 48px; }
    .meter__words { display: none; }
}
.meter--quiet .meter__word,
.meter--loud .meter__word {
    color: var(--color-main-text);
    font-weight: 600;
}
</style>
