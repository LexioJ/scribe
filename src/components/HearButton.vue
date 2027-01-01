<template>
    <NcButton v-if="playback?.hasTimes.value" class="hear" :variant="isShort ? 'tertiary' : 'secondary'" :aria-label="isShort ? label : undefined" :title="isShort ? label : undefined" :style="{ '--done': done }" @click="toggle">
        <template #icon><component :is="isOn ? StopIcon : PlayIcon" :size="20" /></template>
        <template v-if="!isShort" #default>{{ label }}</template>
    </NcButton>
    <!-- Three of three people have looked for it everywhere. Only here, where they need it. -->
    <p v-else-if="playback?.hasNone.value && saysNone" class="hear__none">{{ t('scribe', 'There is no audio recording of this transcript.') }}</p>
</template>

<script setup>
import { computed, inject, onBeforeUnmount, useId, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import PlayIcon from 'vue-material-design-icons/Play.vue'
import StopIcon from 'vue-material-design-icons/Stop.vue'

/** Whose voice is this? Plays one passage and stops at its end. It is not there without a sound, or if this user may not read it. */
const props = defineProps({
    from: { type: Number, required: true },
    to: { type: Number, required: true },
    /** Say so in its place if there is no recording */
    saysNone: { type: Boolean, default: true },
    /** Only its sign, where there is little room */
    isShort: { type: Boolean, default: false },
})

const playback = inject('scribePlayback', null)
const id = useId()
const isOn = computed(() => playback.isPart(id))
const done = computed(() => isOn.value ? `${Math.max(0, Math.min(100, (playback.position.value - props.from) / Math.max(1, props.to - props.from) * 100))}%` : '0%')
const label = computed(() => `${isOn.value ? t('scribe', 'Stop') : t('scribe', 'Listen')} · ${t('scribe', '{seconds} sec', { seconds: Math.max(1, Math.round(props.to - props.from)) })}`)
const play = () => playback.playPart({ id, from: props.from, to: props.to })
const toggle = () => isOn.value ? playback.stopPart(id) : play()

// The form is about another passage now, or closed
watch(() => [props.from, props.to], () => playback?.stopPart(id), { flush: 'sync' })
onBeforeUnmount(() => playback?.stopPart(id))
defineExpose({ play })
</script>

<style scoped>
.hear {
    position: relative;
    overflow: hidden;
    justify-self: start;
}
.hear::after {
    content: '';
    position: absolute;
    inset-block-end: 0;
    inset-inline-start: 0;
    width: var(--done);
    height: 3px;
    background: var(--color-primary-element);
}
.hear__none {
    margin: 0;
    color: var(--color-text-maxcontrast);
    font-size: 13px;
}
</style>
