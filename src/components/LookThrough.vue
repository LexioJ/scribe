<template>
    <section ref="root" class="look" tabindex="-1" :aria-label="t('scribe', 'Look through the text with the AI')">
        <h4 v-if="hasTitle">{{ t('scribe', 'Suggestions of the AI') }}</h4>
        <template v-if="isReading">
            <p role="status">{{ progressText }}</p>
            <div class="look__bar" role="progressbar" :aria-label="t('scribe', 'Progress of the AI')" :aria-valuenow="run.done" aria-valuemin="0" :aria-valuemax="run.total">
                <div :style="{ width: `${run.done / run.total * 100}%` }" />
            </div>
            <!-- When it is ready, nobody knows for certain: it depends on what else the AI has to do -->
            <p>{{ timeText }} {{ inTalk ? t('scribe', 'Until then you can go on with something else, also in another conversation. Only keep this page open.') : t('scribe', 'Until then you can go on with something else in Scribe. Only keep this page open.') }}</p>
            <NcButton variant="tertiary" @click="cancel">{{ t('scribe', 'Cancel') }}</NcButton>
            <!-- Below the button, so that it stays where it is -->
            <NoConnection />
        </template>
        <template v-else>
            <p role="status">{{ text }}<template v-if="isShared && !run">{{ ' ' }}{{ t('scribe', 'Those who work on it see them too.') }}</template></p>
            <!-- They stand above everything the AI has suggested, and in a long overview nobody sees them from here -->
            <template v-if="state === 'done' && hintCount">
                <p>{{ hintCount === 1 ? t('scribe', 'Something else was said later about one entry in the overview.') : t('scribe', 'Something else was said later about {count} entries in the overview.', { count: hintCount }) }}</p>
                <NcButton class="look__hints" variant="secondary" @click="$emit('show-hint', $event)">{{ hintCount === 1 ? t('scribe', 'Show the entry') : t('scribe', 'Show the next one') }}</NcButton>
            </template>
            <p v-if="isTextComing">{{ t('scribe', 'This works as soon as the more accurate text is there.') }}</p>
            <NcButton variant="secondary" :disabled="isTextComing" @click="start">
                <template #icon><SuggestionIcon :size="20" /></template>
                {{ label }}
            </NcButton>
        </template>
    </section>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import SuggestionIcon from 'vue-material-design-icons/CreationOutline.vue'
import NoConnection from './NoConnection.vue'
import { minutesLeft } from '../composables/useLookThrough.js'
import { focusOn } from '../utils/focus.js'
import { platformName } from '../utils/platform.js'

/**
 * After the end of a recording: the AI reads the whole text once, for whoever has written down nothing meanwhile. What it finds stands
 * in OpenSuggestions, right above. Only there if the administrators have set up an AI.
 */
const props = defineProps({
    /** See useLookThrough(). null: nobody has asked for it */
    run: { type: Object, default: null },
    /** No suggestions stand above it, which have this title already */
    hasTitle: { type: Boolean, default: false },
    /** About how many entries something else was said later, and nobody has decided yet what becomes of them */
    hintCount: { type: Number, default: 0 },
    /** The more accurate text is on its way and takes the place of this one */
    isTextComing: { type: Boolean, default: false },
    /** After a call */
    inTalk: { type: Boolean, default: false },
    /** Others work on the notes as well, and see what the AI suggests */
    isShared: { type: Boolean, default: false },
})
/** shown: the focus was here, and now the suggestions are there; show-hint: lead to the next of these entries, with the click */
const emit = defineEmits(['start', 'cancel', 'shown', 'show-hint'])

const plain = { escape: false, sanitize: false }
const root = ref(null)
const state = computed(() => props.run?.state ?? null)
const isReading = computed(() => ['reading', 'ready'].includes(state.value))

const now = ref(Date.now())
const timer = setInterval(() => { now.value = Date.now() }, 5000)
onBeforeUnmount(() => clearInterval(timer))
watch(() => props.run?.done, () => { now.value = Date.now() })

const progressText = computed(() => {
    const { done, total } = props.run
    const parts = Math.max(1, total - 1)
    return done >= parts && total > 1 ? t('scribe', 'The AI is putting together what it has found.')
        : parts === 1 ? t('scribe', 'The AI is reading the text.')
            : t('scribe', 'The AI is reading the text: {done} of {parts} parts are done.', { done, parts })
})
const timeText = computed(() => {
    const minutes = minutesLeft(props.run, now.value)
    return minutes === null ? t('scribe', 'It takes longer than usual, the AI may have other work.')
        : minutes === 1 ? t('scribe', 'It should take about one more minute.')
            : t('scribe', 'It should take about {minutes} more minutes.', { minutes })
})

const text = computed(() => {
    const { done, total, missing, count, hints } = props.run ?? {}
    switch (state.value) {
    case 'interrupted': return t('scribe', 'The reading was interrupted. {done} of {parts} parts are done already.', { done, parts: Math.max(1, total - 1) })
    case 'failed': return t('scribe', 'The AI did not answer.')
    case 'done':
        if (missing) return missing === 1 ? t('scribe', 'There was no answer about one part of the text.') : t('scribe', 'There was no answer about {count} parts of the text.', { count: missing })
        return count === 0 && !hints ? t('scribe', 'The AI has found nothing new.') : ''
    default: return t('scribe', 'Did something get missed? The AI set up in {platform} gets the whole text once and suggests what to write down. This takes some minutes. Only what you accept gets into the transcript.', { platform: platformName() }, undefined, plain)
    }
})
const label = computed(() => state.value === 'interrupted' ? t('scribe', 'Go on reading')
    : state.value === 'failed' || props.run?.missing ? t('scribe', 'Try again')
        : state.value === 'done' ? t('scribe', 'Look through the text again') : t('scribe', 'Look through the text'))

/** The second click of a double click hits what stands there now */
const DOUBLE_MS = 700
let pressedAt = 0
/** The button is gone afterwards. Not to "Cancel": whoever keeps Enter pressed would end it at once. */
async function press(what) {
    if (Date.now() - pressedAt < DOUBLE_MS) return
    pressedAt = Date.now()
    emit(what)
    await nextTick()
    focusOn(root.value)
}
const start = () => press('start')
const cancel = () => press('cancel')

watch(state, async (now, before) => {
    if (!['reading', 'ready'].includes(before) || ['reading', 'ready', null].includes(now) || !root.value?.contains(document.activeElement)) return
    const { count, missing } = props.run
    await nextTick()
    // "Cancel" is gone, and what has happened stands here
    if (now === 'done' && count && !missing) emit('shown')
    else focusOn(root.value)
})
</script>

<style scoped>
.look {
    align-self: stretch;
    margin-block: 12px 8px;
}
.look:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: 4px;
    border-radius: var(--border-radius-element, 8px);
}
.look h4 {
    margin: 0;
    font-size: 1em;
    font-weight: 600;
}
.look p {
    margin: 0 0 8px;
    overflow-wrap: anywhere;
    color: var(--color-text-maxcontrast);
}
.look p:empty {
    margin: 0;
}
.look__hints {
    margin-block-end: 12px;
}
.look__bar {
    height: 6px;
    margin-block: 4px 8px;
    overflow: hidden;
    border-radius: 3px;
    background: var(--color-background-darker);
}
.look__bar > div {
    height: 100%;
    background: var(--color-primary-element);
}
@media (forced-colors: active) {
    .look__bar {
        border: 1px solid;
    }
    .look__bar > div {
        background: Highlight;
    }
}
</style>
