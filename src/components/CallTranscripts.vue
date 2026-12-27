<template>
    <section class="calls" :aria-labelledby="id">
        <h3 :id="id">{{ heading }}</h3>
        <CallTranscript
            v-for="(transcript, i) in transcripts"
            :key="transcript.id"
            ref="calls"
            class="calls__call"
            :transcript="transcript"
            :share="share"
            :is-open="opensFirst && i === 0">
            <slot :transcript="transcript" />
        </CallTranscript>
        <NcButton v-if="hasMore" ref="button" variant="tertiary" @click="$emit('more')">{{ t('scribe', 'Show older ones') }}</NcButton>
    </section>
</template>

<script setup>
import { nextTick, ref, useId, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import CallTranscript from './CallTranscript.vue'

const props = defineProps({
    heading: { type: String, required: true },
    transcripts: { type: Array, required: true },
    hasMore: { type: Boolean, default: false },
    opensFirst: { type: Boolean, default: false },
    /** See CallTranscript */
    share: { type: Function, required: true },
})
defineEmits(['more'])
const id = useId()

// The button goes once all are shown. Then go on with the first of those that have come.
const button = ref(null)
const calls = ref([])
watch(() => props.transcripts, async (now, before) => {
    if (props.hasMore || button.value?.$el !== document.activeElement) return
    const first = now.find(({ id: call }) => !before.some(other => other.id === call))
    await nextTick()
    calls.value[now.indexOf(first)]?.focus()
})
</script>

<style scoped>
.calls {
    padding: 12px 8px;
}
.calls h3 {
    margin: 0 0 8px;
    font-size: 1.1em;
}
.calls__call {
    padding: 8px 0;
}
.calls__call + .calls__call {
    border-top: 1px solid var(--color-border);
}
</style>
