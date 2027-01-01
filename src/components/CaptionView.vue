<template>
    <section class="captions" :class="{ 'captions--light': isLight }" :aria-label="t('scribe', 'Captions')">
        <div ref="textBox" class="captions__text" :style="{ fontSize: `${size}px` }" role="region" :aria-label="t('scribe', 'What was said')" tabindex="0">
            <div ref="content">
                <!-- A screen reader reads every piece once, when it is finished. With the running text it began anew with every word. -->
                <div role="log" aria-live="polite">
                    <template v-for="piece in pieces.slice(0, -1)" :key="piece.key"><p class="captions__old"><template v-for="(part, i) in piece.parts" :key="i"><span :data-passage="part.passage" :class="{ 'captions__found': isAway && part.passage === found, 'captions__begins': part.isBegin }">{{ part.text }}</span>{{ ' ' }}</template></p></template>
                </div>
                <p><template v-if="liveText"><template v-for="(part, i) in pieces.at(-1).parts" :key="i"><span :class="{ 'captions__begins': part.isBegin }">{{ part.text }}</span>{{ ' ' }}</template></template><template v-else-if="!spoken.length">{{ t('scribe', 'The text appears here as soon as someone speaks.') }}</template></p>
            </div>
        </div>
        <!-- At the top, so that they keep their place when the line below comes and goes. Without them nobody would find the keys. -->
        <div class="captions__steps" :class="{ 'captions__steps--away': !canLookBack }">
            <button type="button" :aria-label="t('scribe', 'One passage back')" :title="hintFor(t('scribe', 'One passage back'), '←')" :aria-keyshortcuts="hasKeys ? 'ArrowLeft' : undefined" @click="step(-1)"><UpIcon :size="24" /></button>
            <button type="button" :aria-label="t('scribe', 'One passage on')" :title="hintFor(t('scribe', 'One passage on'), '→')" :aria-keyshortcuts="hasKeys ? 'ArrowRight' : undefined" @click="step(1)"><NextIcon :size="24" /></button>
        </div>
        <!-- Whoever looks something up still sees that somebody goes on speaking, maybe to them -->
        <div v-if="isAway" class="captions__now">
            <p aria-hidden="true"><span>{{ newest }}</span></p>
            <button type="button" @click="goToEnd"><DownIcon :size="20" /> {{ t('scribe', 'Go to the latest text') }}</button>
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
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import DownIcon from 'vue-material-design-icons/ArrowDown.vue'
import NextIcon from 'vue-material-design-icons/ChevronDown.vue'
import UpIcon from 'vue-material-design-icons/ChevronUp.vue'
import CheckIcon from 'vue-material-design-icons/Check.vue'
import { createPassages, splitWords } from '../utils/passages.js'
import { useFollowEnd } from '../composables/useFollowEnd.js'
import { isShortcut, isWithoutKeyboard } from '../utils/shortcuts.js'
import { keepCaptionLook, LARGEST, readCaptionLook, SMALLEST } from '../utils/captionLook.js'

const props = defineProps({
    segments: { type: Array, required: true },
    liveText: { type: String, default: '' },
    /** The same as it came: what it shows is a moment late with full stops */
    newText: { type: String, default: null },
    /** The running text begins one, whatever stands at the end of the finished text */
    isNewSentence: { type: Boolean, default: false },
    /** The ID of whoever the running text belongs to */
    speaker: { type: String, default: null },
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
const content = ref(null)
/** All of it: people look up what somebody said some minutes ago. A full stop often comes late, that is no line of its own. */
const spoken = computed(() => props.segments.filter(({ text }) => /[\p{L}\p{N}]/u.test(text)))
const keyOf = ({ startTime, text }) => startTime + text
const update = createPassages()
const begins = shallowRef([])
watch([spoken, () => props.newText ?? props.liveText, () => props.speaker], ([now, text]) => { begins.value = update(now, text, { speaker: props.speaker, isNewSentence: props.isNewSentence }) }, { immediate: true })
/** Each finished piece and the running text, cut where a passage begins. [{ key, parts: [{ text, passage, isBegin }] }] */
const pieces = computed(() => {
    let at = 0
    return [...spoken.value, { text: props.liveText, isRunning: true }].map((segment) => {
        const words = splitWords(segment.text)
        // In front of a new passage the full stop stands at once
        if (segment.isRunning && props.newText) splitWords(props.newText).forEach((word, i, all) => { if (all.length === words.length && begins.value.includes(at + i + 1)) words[i] = word })
        const cuts = [0, ...begins.value.map((i) => i - at).filter((i) => i > 0 && i < words.length), words.length]
        const parts = cuts.slice(0, -1).map((from, k) => ({
            text: words.slice(from, cuts[k + 1]).join(' '),
            passage: begins.value.filter((i) => i <= at + from).length,
            isBegin: begins.value.includes(at + from),
        }))
        at += words.length
        return { key: segment.isRunning ? '' : keyOf(segment), parts }
    })
})
/** With the sentence before: a new one begins with two words, and nobody knows what they are about */
const newest = computed(() => [spoken.value.at(-1)?.text, props.liveText].filter(Boolean).join(' '))

const { isAway, jumpToEnd } = useFollowEnd({ getScroller: () => textBox.value, content, isActive: ref(true) })
/**
 * From passage to passage: with the arrow keys alone it took over a hundred presses to get back two minutes, and with the wheel
 * people had to guess how far.
 */
const hasKeys = inject('scribeHasKeys', true)
const hintFor = (label, key) => hasKeys && !isWithoutKeyboard() ? `${label} (${key})` : label
/** The passage they have got to. It is as bright as the newest one, so that nobody has to look for it. */
const found = ref(null)
watch(isAway, (is) => { if (!is) found.value = null })
const canLookBack = ref(false)
/** Also when only the window or the letters of the browser change, for example in a pause */
const sizes = new ResizeObserver(() => { canLookBack.value = textBox.value.scrollHeight > textBox.value.clientHeight + 1 })
onMounted(() => [textBox, content].forEach(({ value }) => sizes.observe(value)))
onBeforeUnmount(() => sizes.disconnect())
/** So much of the passage before stays in sight, and counts as being there */
const ABOVE_PX = 8
function step(direction) {
    if (!canLookBack.value) return
    const box = textBox.value
    const top = box.getBoundingClientRect().top + ABOVE_PX
    // Several pieces may belong to one passage: where its first one stands
    const passages = [...content.value.querySelectorAll('[data-passage]')]
        .map((element) => ({ passage: Number(element.dataset.passage), from: element.getBoundingClientRect().top - top }))
        .filter(({ passage }, i, all) => passage !== all[i - 1]?.passage)
    const next = direction < 0 ? passages.findLast(({ from }) => from < -1) ?? passages[0] : passages.find(({ from }) => from > 1)
    // Behind the last one that fits it is the end, and then it goes along again
    if (!next || box.scrollTop + next.from > box.scrollHeight - box.clientHeight) return jumpToEnd()
    found.value = next.passage
    box.scrollTop += next.from
}
/** Not up and down: these move the text by a little, as everywhere */
function onKey(event) {
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key]
    if (!direction || !hasKeys || event.shiftKey || !isShortcut(event)) return
    event.preventDefault()
    step(direction)
}
onMounted(() => document.addEventListener('keydown', onKey))
onBeforeUnmount(() => document.removeEventListener('keydown', onKey))

/** The button goes, and whoever has no mouse goes on in the text */
async function goToEnd() {
    jumpToEnd()
    await nextTick()
    textBox.value.focus({ preventScroll: true })
    // It has the place of the button now
    jumpToEnd()
}
</script>

<style scoped>
/* Own colours on purpose: maximum contrast, independent of the theme */
.captions {
    --back: #101417;
    --front: #fff;
    --soft: #b4c0c7;
    position: relative;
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
    padding: clamp(12px, 4vh, 32px) 76px clamp(12px, 4vh, 32px) 32px;
    line-height: 1.35;
    font-weight: 600;
}
/* The newest line does not stick to the edge */
.captions__text > div {
    padding-block-end: .4em;
}
/* In one line, see inLine */
.captions__text [role="log"],
.captions__text p {
    display: inline;
    margin: 0;
}
.captions__text .captions__begins::before {
    display: block;
    height: .4em;
    content: '';
}
.captions__text .captions__old {
    color: var(--soft);
}
.captions__text .captions__found {
    color: var(--front);
}
.captions__steps {
    position: absolute;
    inset-block-start: 12px;
    inset-inline-end: 20px;
    display: flex;
    flex-direction: column;
    gap: 8px;
}
.captions__steps--away {
    visibility: hidden;
}
.captions .captions__steps button {
    display: grid;
    place-items: center;
    width: 44px;
    padding: 0;
}
.captions__now {
    display: flex;
    align-items: center;
    gap: 12px;
    padding: 6px 20px;
    border-top: 1px solid var(--soft);
}
/* The last two lines, as high as the button beside them: what is new stands at the end */
.captions__now p {
    display: flex;
    flex: 1;
    flex-direction: column;
    justify-content: flex-end;
    height: 2lh;
    min-width: 0;
    margin: 0;
    overflow: hidden;
    font-size: 24px;
    font-weight: 600;
    line-height: 1.3;
}
.captions__now button {
    display: flex;
    flex: none;
    align-items: center;
    gap: 6px;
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
.captions__steps button,
.captions__now button,
.captions__tools button {
    margin: 0;
    padding: 8px 16px;
    min-height: 44px;
    border: 2px solid var(--soft);
    border-radius: var(--border-radius-element, 8px);
    background: var(--back);
    color: var(--front);
}
.captions__steps button:hover,
.captions__now button:hover,
.captions__tools button:hover:not(:disabled) {
    border-color: var(--front);
}
.captions__steps button:focus-visible,
.captions__now button:focus-visible,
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
    .captions__now,
    .captions__tools {
        padding-block: 4px;
    }
    .captions__now p {
        font-size: 18px;
        line-height: 1.25;
    }
}
</style>
