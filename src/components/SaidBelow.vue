<template>
    <div class="said">
        <!-- As high as it was, also when nothing has to be checked any more: otherwise the next line moves up, and the click hits the wrong one -->
        <div class="said__text" :style="{ minHeight: room ? `${room}px` : undefined }">
            <slot />
            <p v-if="passages.length">
                <span :id="textId">
                    <span v-for="({ name, at, text }, i) in passages" :key="i" class="said__passage" :class="{ 'is-line': isList }">
                        {{ i && !isList ? ' – ' : '' }}<template v-if="name"><strong>{{ name }}</strong>, {{ shortTime(at) }}: </template><span class="said__quote">{{ t('scribe', '“{quote}”', { quote: text }, undefined, plain) }}</span>
                    </span>
                </span>
                {{ ' ' }}<button type="button" class="said__more" :aria-expanded="isOpen" @click="toggle">{{ t('scribe', 'More of the conversation') }}<ChevronIcon :size="16" /></button>
            </p>
        </div>
        <!-- Not a part of the description of the field: a screen reader would read all of it for every line -->
        <div v-if="isOpen && passages.length" ref="context" class="said__around" role="region" :aria-label="t('scribe', 'What was said before and after')">
            <p v-for="(speech, i) in around(passages)" :key="i">
                <template v-if="speech">
                    <template v-if="speech.name"><strong>{{ speech.name }}</strong>, {{ shortTime(speech.at) }}: </template><component :is="isQuote ? 'mark' : 'span'" v-for="({ text, isQuote }, n) in speech.parts" :key="n">{{ text }}</component>
                </template>
                <template v-else>…</template>
            </p>
        </div>
    </div>
</template>

<script setup>
import { nextTick, ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import ChevronIcon from 'vue-material-design-icons/ChevronDown.vue'
import { shortTime } from '../utils/transcriptDocument.js'

/** What was said about something the AI has written, below its field. The slot is for what has to be checked. */
defineProps({
    /** See createEvidence() */
    passages: { type: Array, required: true },
    /** (passages) => what was said before and after, see createEvidence() */
    around: { type: Function, required: true },
    /** For aria-describedby of the field */
    textId: { type: String, required: true },
    /** Each passage in a line of its own: they have nothing to do with each other */
    isList: { type: Boolean, default: false },
    /** At least so high, in pixels */
    room: { type: Number, default: 0 },
})

const plain = { escape: false, sanitize: false }
const isOpen = ref(false)
const context = ref(null)

/** Below the last line in sight, nobody would notice that something has opened */
async function toggle() {
    isOpen.value = !isOpen.value
    await nextTick()
    context.value?.scrollIntoView?.({ block: 'nearest' })
}
</script>

<style scoped>
.said {
    padding-inline: 4px 40px;
    font-size: var(--font-size-small, 13px);
}
/* flow-root: its height includes the margins of what stands in it, see keepRoom() in DraftLines */
.said__text {
    display: flow-root;
}
.said__text > p {
    margin: 0;
    color: var(--color-text-maxcontrast);
}
.said__passage.is-line {
    display: block;
}
/* Grey like the name and the time, it was hard to read, and it is what everybody compares */
.said__quote {
    color: var(--color-main-text);
}
.said__more {
    display: inline-flex;
    align-items: center;
    min-height: 0;
    margin: 0;
    padding: 0;
    border: 0;
    border-radius: 2px;
    background: none;
    color: inherit;
    font: inherit;
    text-decoration: underline;
    white-space: nowrap;
    cursor: pointer;
}
.said__more:hover {
    background: none;
    color: var(--color-main-text);
}
.said__more[aria-expanded=true] :deep(svg) {
    transform: rotate(180deg);
}
.said__more:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: 1px;
}
/* As high as it is: in a box of its own that scrolls, people lost their place */
.said__around {
    margin-block: 6px 4px;
    padding: 6px 12px;
    border-inline-start: 3px solid var(--color-border-maxcontrast);
    background: var(--color-background-hover);
}
.said__around p {
    margin: 0 0 6px;
}
.said__around mark {
    background: none;
    color: inherit;
    font-weight: 600;
    text-decoration: underline;
    text-decoration-color: var(--color-primary-element);
    text-underline-offset: 3px;
}
</style>
