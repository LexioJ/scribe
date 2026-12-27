<template>
    <section class="captions" :class="{ 'captions--light': isLight }" :aria-label="t('scribe', 'Captions')">
        <div ref="textBox" class="captions__text" :style="{ fontSize: `${size}px` }" aria-live="polite" tabindex="0">
            <p v-for="segment in recent" :key="segment.startTime + segment.text" class="captions__old">{{ segment.text }}</p>
            <p>{{ liveText || (recent.length ? '' : t('scribe', 'The text appears here as soon as someone speaks.')) }}</p>
        </div>
        <div class="captions__tools">
            <button type="button" :aria-label="t('scribe', 'Smaller text')" :disabled="size <= SMALLEST" @click="size -= 8">A−</button>
            <button type="button" :aria-label="t('scribe', 'Larger text')" :disabled="size >= LARGEST" @click="size += 8">A+</button>
            <button type="button" @click="isLight = !isLight">
                {{ isLight ? t('scribe', 'Dark background') : t('scribe', 'Light background') }}
            </button>
            <template v-if="!isKept">
                <span class="captions__state">{{ t('scribe', 'Not saved so far') }}</span>
                <button type="button" @click="keep">{{ t('scribe', 'Keep text') }}</button>
            </template>
            <!-- No button greyed out: whoever reads this wants to be sure -->
            <p v-else ref="keptText" class="captions__kept" tabindex="-1"><CheckIcon :size="20" /> {{ t('scribe', 'Everything is being saved') }}</p>
        </div>
    </section>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import CheckIcon from 'vue-material-design-icons/Check.vue'
import { keepCaptionLook, LARGEST, readCaptionLook, SMALLEST } from '../utils/captionLook.js'

const props = defineProps({
    segments: { type: Array, required: true },
    liveText: { type: String, default: '' },
    isKept: { type: Boolean, default: false },
})
const emit = defineEmits(['keep'])

/** The button goes, and with it the place on the page */
const keptText = ref(null)
let hasPressed = false
function keep() {
    hasPressed = true
    emit('keep')
}
watch(keptText, (element) => { if (element && hasPressed) element.focus({ preventScroll: true }) })

const look = readCaptionLook()
const size = ref(look.size)
const isLight = ref(look.isLight)
watch([size, isLight], () => keepCaptionLook({ size: size.value, isLight: isLight.value }))
const textBox = ref(null)
// A full stop often comes late, that is no line of its own
const recent = computed(() => props.segments.filter(({ text }) => /[\p{L}\p{N}]/u.test(text)).slice(-6))

watch([recent, () => props.liveText, size], async () => {
    await nextTick()
    if (textBox.value) textBox.value.scrollTop = textBox.value.scrollHeight
})
</script>

<style scoped>
/* Own colours on purpose: maximum contrast, independent of the theme */
.captions {
    --back: #101417;
    --front: #fff;
    --soft: #b4c0c7;
    display: flex;
    flex: 1;
    min-width: 0;
    /* Otherwise it grows with the text, and the newest line and the buttons leave a small or enlarged window */
    min-height: 0;
    flex-direction: column;
    background: var(--back);
    color: var(--front);
}
.captions--light {
    --back: #fff;
    --front: #111;
    --soft: #505a60;
}
.captions__text {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: clamp(12px, 4vh, 32px) 32px;
    line-height: 1.35;
    font-weight: 600;
}
.captions__text p {
    margin: 0 0 .4em;
}
.captions__text .captions__old {
    color: var(--soft);
}
.captions__state {
    margin-inline-start: auto;
    color: var(--soft);
}
.captions__kept {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 44px;
    margin: 0;
    margin-inline-start: auto;
    font-weight: 600;
}
.captions__tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    padding: 12px 20px;
    border-top: 1px solid var(--soft);
}
.captions__tools button {
    margin: 0;
    padding: 8px 16px;
    min-height: 44px;
    border: 2px solid var(--soft);
    border-radius: var(--border-radius-element, 8px);
    background: var(--back);
    color: var(--front);
}
.captions__tools button:hover:not(:disabled) {
    border-color: var(--front);
}
.captions__tools button:focus-visible,
.captions__kept:focus-visible,
.captions__text:focus-visible {
    outline: 3px solid #e9b800;
    outline-offset: 2px;
}
/* Enlarged pages: every line of text counts */
@media (max-height: 500px) {
    .captions__text {
        padding-block: 8px;
    }
    .captions__tools {
        padding-block: 4px;
    }
}
</style>
