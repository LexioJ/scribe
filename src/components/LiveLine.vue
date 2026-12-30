<template>
    <p ref="box" class="live" :class="{ 'live--empty': !text && !isFirst }">
        <strong v-if="speaker && text" :style="{ '--person': speaker.color }">{{ speaker.name }}</strong>
        <span>{{ text || (isFirst ? t('scribe', 'The text appears here a few seconds after somebody has spoken.') : '') }}</span>
    </p>
</template>

<script setup>
import { ref, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'

const props = defineProps({
    text: { type: String, default: '' },
    speaker: { type: Object, default: null },
    /** Nobody has said anything yet. A server needs up to 20 seconds for its first words, and people wonder whether it works. */
    isFirst: { type: Boolean, default: false },
})

// People may talk for a minute before the text moves into the document
const box = ref(null)
watch(() => props.text, () => { box.value.scrollTop = box.value.scrollHeight }, { flush: 'post' })
</script>

<style scoped>
/* What was just said and is not part of the document yet */
.live {
    width: calc(100% - 32px);
    max-width: 720px;
    max-height: 9.5em;
    margin: 0 auto 16px;
    overflow-y: auto;
    padding: 12px 16px;
    border-radius: var(--border-radius-container, 12px);
    border-inline-start: 4px solid var(--color-primary-element);
    background: var(--color-background-dark);
    font-size: 1.1em;
    line-height: 1.5;
}
.live--empty {
    visibility: hidden;
}
.live strong {
    display: block;
    font-size: .85em;
}
/* On an enlarged page some of the text above has to stay in sight */
@media (max-height: 600px) {
    .live {
        max-height: 5.5em;
        margin-bottom: 8px;
        padding-block: 6px;
    }
}
</style>
