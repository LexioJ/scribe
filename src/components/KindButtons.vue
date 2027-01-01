<template>
    <div class="kinds">
        <div class="kinds__label">
            <p :id="id" :class="{ 'hidden-visually': $slots.label || topics?.latest || topics?.asked, 'kinds__away': form || changing }">{{ topics ? t('scribe', 'Write down:') : label }}</p>
            <!-- Something more important, where there is no room for both -->
            <slot name="label" />
            <template v-if="topics">
                <label v-if="form" class="kinds__topic" :for="`${id}-topic`">{{ t('scribe', 'New topic from {time}', { time: shortTime(form.at) }) }}</label>
                <!-- Out of sight below that name it keeps the height of the line -->
                <label v-else-if="changing" class="kinds__topic" :for="`${id}-topic`">{{ t('scribe', 'Change topic') }}</label>
                <p v-if="topics.asked" class="kinds__topic" :title="topics.asked">{{ t('scribe', '“{title}” is on its way …', { title: topics.asked }, undefined, { escape: false, sanitize: false }) }}</p>
                <!-- At 200 % the agenda stands there, which says nearly the same -->
                <button v-else-if="topics.latest && topics.change" v-show="!$slots.label" type="button" class="kinds__topic kinds__change" data-topic-change :class="{ 'kinds__away': form || changing }" :title="t('scribe', 'Change topic')" @click="topics.change">
                    <span>{{ t('scribe', 'Topic: {title}', { title: topics.latest }, undefined, { escape: false, sanitize: false }) }}</span>
                    <PencilIcon :size="14" />
                </button>
                <p v-else-if="topics.latest" class="kinds__topic" :class="{ 'kinds__away': form }" :title="topics.latest">{{ t('scribe', 'Topic: {title}', { title: topics.latest }, undefined, { escape: false, sanitize: false }) }}</p>
                <!-- People say first what comes next, and then press the key. The title makes room for them. -->
                <span v-if="topics.steps && !form && !changing" class="kinds__steps" :class="{ 'kinds__steps--short': topics.takeBack }" data-steps role="group" :aria-label="t('scribe', 'Topic: {title}', { title: topics.steps.title }, undefined, { escape: false, sanitize: false })">
                    <NcButton v-if="topics.steps.canMove !== false" variant="tertiary" data-step="earlier" :aria-label="topics.takeBack ? earlier : undefined" :aria-disabled="topics.steps.isLimit ? 'true' : undefined" :title="earlier" @click="topics.move(Direction.EARLIER)">
                        <template #icon><UpIcon :size="18" /></template>
                        <span v-if="!topics.takeBack" class="kinds__long">{{ earlier }}</span>
                    </NcButton>
                    <!-- In Talk its place is always there: without it, the second click on "earlier" would hit "later" -->
                    <NcButton v-if="topics.steps.canGoBack || (topics.takeBack && topics.steps.canMove !== false)" :class="{ 'kinds__away': !topics.steps.canGoBack }" variant="tertiary" data-step="later" :aria-label="later" :title="later" @click="topics.move(Direction.LATER)">
                        <template #icon><DownIcon :size="18" /></template>
                    </NcButton>
                    <NcButton v-if="topics.takeBack" variant="tertiary" data-step="remove" :aria-label="t('scribe', 'Remove topic')" :title="t('scribe', 'Remove topic')" @click="topics.takeBack()">
                        <template #icon><CloseIcon :size="18" /></template>
                    </NcButton>
                </span>
                <!-- It is no entry in the overview, so it does not stand among the four. It keeps its place while its form is open. -->
                <NcButton class="kinds__new" :class="{ 'kinds__away': form || changing }" :title="t('scribe', 'New topic')" data-topic variant="tertiary" :disabled="isDisabled" :aria-keyshortcuts="letterOf('topic')" @click="topics.open()">
                    <template #icon><PlusIcon :size="18" /></template>
                    <span class="kinds__long">{{ t('scribe', 'New topic') }}</span><kbd v-if="letterOf('topic')" class="kinds__letter" aria-hidden="true">{{ letterOf('topic').toUpperCase() }}</kbd>
                </NcButton>
            </template>
            <!-- Here, because the letters below are what makes people ask -->
            <button v-if="hasKeys" type="button" class="kinds__keys" data-keys :aria-label="t('scribe', 'Keyboard shortcuts')" :title="t('scribe', 'Keyboard shortcuts')" :aria-keyshortcuts="keys.isOff || keys.isInTalk ? undefined : '?'" @click="keys.show()">
                <KeyboardIcon :size="18" />
            </button>
        </div>
        <!-- In pairs, so that none stands alone in a second line. Out of sight they keep their place, so that nothing moves. -->
        <div class="kinds__place">
        <TopicForm v-if="form" :id="`${id}-topic`" :form="form" @save="topics.save" @cancel="topics.cancel" />
        <TopicChange v-else-if="changing" :id="`${id}-topic`" :form="changing" @save="topics.save" @cancel="topics.cancel" @remove="topics.remove" />
        <div class="kinds__buttons" :class="{ 'kinds__away': form || changing }" role="group" :aria-labelledby="id">
            <div v-for="pair in [KINDS.slice(0, 2), KINDS.slice(2)]" :key="pair[0]">
                <NcButton v-for="kind in pair" :key="kind" :data-capture="kind" :disabled="isDisabled" :aria-keyshortcuts="letterOf(kind)" @click="$emit('choose', kind)">
                    {{ kindName(kind) }}<kbd v-if="letterOf(kind)" class="kinds__letter" aria-hidden="true">{{ letterOf(kind).toUpperCase() }}</kbd>
                </NcButton>
            </div>
        </div>
        </div>
    </div>
</template>

<script setup>
import { computed, inject, useId } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import KeyboardIcon from 'vue-material-design-icons/KeyboardOutline.vue'
import DownIcon from 'vue-material-design-icons/ArrowDown.vue'
import UpIcon from 'vue-material-design-icons/ArrowUp.vue'
import CloseIcon from 'vue-material-design-icons/Close.vue'
import PencilIcon from 'vue-material-design-icons/PencilOutline.vue'
import PlusIcon from 'vue-material-design-icons/Plus.vue'
import TopicChange from './TopicChange.vue'
import TopicForm from './TopicForm.vue'
import { KINDS, kindName } from '../utils/noteKinds.js'
import { Direction } from '../utils/topicSteps.js'
import { shortTime } from '../utils/transcriptDocument.js'

/** One button for each kind of entry, during the call and after it: people look for the same ones */
defineProps({
    label: { type: String, required: true },
    /** There is no document yet */
    isDisabled: { type: Boolean, default: false },
})
defineEmits(['choose'])
const id = useId()
/** { letters, isOff, show }, see App, and in Talk { isInTalk, isActive } as well: there they only work during a transcript. null on a phone. */
const keys = inject('scribeKeys', null)
/**
 * { isActive, latest, form, steps, open, save, cancel, move }, see App. Not after the end: then the timeline is the place.
 * In Talk there are no messages with a way back and no timeline, so the topic can be changed here: { asked, changing, change, remove, takeBack } as well, see useCallTopics().
 */
const given = inject('scribeTopics', null)
const topics = computed(() => given?.isActive ? given : null)
const form = computed(() => topics.value?.form ?? null)
// While others have the document open it goes over a whole section
const earlier = computed(() => topics.value?.steps?.isPassage ? t('scribe', 'One passage earlier') : t('scribe', 'One sentence earlier'))
const later = computed(() => topics.value?.steps?.isPassage ? t('scribe', 'One passage later') : t('scribe', 'One sentence later'))
const changing = computed(() => topics.value?.changing ?? null)
const hasKeys = computed(() => keys !== null && keys.isActive !== false)
const letterOf = (kind) => hasKeys.value && !keys.isOff ? keys.letters[kind] ?? undefined : undefined
</script>

<style scoped>
.kinds {
    align-self: stretch;
}
.kinds__label {
    container-type: inline-size;
    position: relative;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-block-end: 8px;
}
.kinds p {
    margin: 0;
    color: var(--color-text-maxcontrast);
    font-size: .95em;
}
.kinds__topic {
    overflow: hidden;
    flex: 1 1 0;
    min-width: 0;
    text-overflow: ellipsis;
    white-space: nowrap;
}
.kinds .kinds__change.kinds__change {
    display: flex;
    align-items: center;
    gap: 4px;
    min-height: 0;
    height: 24px;
    margin: -2px 0;
    padding: 0 4px;
    border: 0;
    background: none;
    color: var(--color-text-maxcontrast);
    font-size: .95em;
    font-weight: normal;
    text-align: start;
}
.kinds .kinds__change.kinds__change:is(:hover, :focus, :active) {
    background: var(--color-background-hover);
    color: var(--color-main-text);
}
.kinds .kinds__change.kinds__change:focus-visible {
    outline: 2px solid var(--color-main-text);
}
.kinds__change > span:first-child {
    overflow: hidden;
    text-overflow: ellipsis;
}
.kinds__change > :last-child {
    flex: none;
}
/* Over the place of its button, which is out of sight, so that nothing gets another width */
label.kinds__topic {
    position: absolute;
    inset-inline-start: 0;
    max-width: calc(100% - 36px);
    margin: 0;
    padding: 0;
    font-size: .95em;
    font-weight: 600;
}
.kinds__steps {
    display: flex;
    flex: 0 1 auto;
    min-width: 28px;
    margin-inline-start: auto;
}
.kinds__steps :deep([data-step=earlier]) {
    flex: 0 1 auto;
    min-width: 28px;
}
.kinds__steps :deep([aria-disabled=true]) {
    opacity: .5;
}
/* No higher than the text beside it */
.kinds__label :deep(:is(.kinds__new, [data-step])) {
    --button-size: 28px;
    --button-padding-default: 8px;

    flex: none;
    min-height: 28px;
    height: 28px;
    margin: -4px 0;
}
.kinds__label :deep(.kinds__new) {
    margin-inline-start: auto;
}
.kinds__label .kinds__steps + :deep(.kinds__new) {
    margin-inline-start: 0;
}
/* In the panel beside the text there is no room for all of it. For this minute the topic, which they have just typed, and the name of
   the other button make room. Its right end stays where it is. */
@container (max-width: 520px) {
    .kinds__topic:has(+ .kinds__steps:not(.kinds__steps--short)),
    .kinds__steps + :deep(.kinds__new) .kinds__long {
        position: absolute;
        overflow: hidden;
        width: 1px;
        height: 1px;
        clip-path: inset(50%);
    }
    .kinds__label > .kinds__steps {
        margin-inline-start: 0;
    }
    .kinds__label .kinds__steps + :deep(.kinds__new) {
        margin-inline-start: auto;
    }
}
/* In a low window all of it stands in one line with the four buttons, see App. There are only the signs, and room for both arrows. */
@media (max-height: 500px) {
    .kinds__label {
        container-type: normal;
    }
    .kinds__steps {
        min-width: 56px;
        margin-inline-start: 0;
    }
    .kinds__label:has(.kinds__steps) .kinds__long {
        position: absolute;
        overflow: hidden;
        width: 1px;
        height: 1px;
        clip-path: inset(50%);
    }
}
.kinds__away {
    visibility: hidden;
}
.kinds__place {
    display: grid;
}
.kinds__place > * {
    grid-area: 1 / 1;
    min-width: 0;
}
.kinds__label > p {
    white-space: nowrap;
}
.kinds__buttons,
.kinds__buttons > div {
    display: flex;
    flex: 1 1 auto;
    gap: 4px;
}
.kinds__buttons {
    flex-wrap: wrap;
}
.kinds__buttons :deep(.button-vue) {
    --button-padding-default: 8px;

    flex: 1 1 0;
    min-width: max-content;
}
/* No higher than the line beside it, so that the page has the same height with and without it */
.kinds__label .kinds__keys {
    display: grid;
    flex: none;
    place-items: center;
    width: 28px;
    height: 24px;
    min-height: 0;
    margin: -2px 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-text-maxcontrast);
}
.kinds__label .kinds__keys:is(:hover, :focus, :active) {
    background: var(--color-background-hover);
    color: var(--color-main-text);
}
.kinds__label .kinds__keys:focus-visible {
    outline: 2px solid var(--color-main-text);
}
.kinds__letter {
    margin-inline-start: 6px;
    padding: 0 4px;
    border: 1px solid currentcolor;
    border-radius: 4px;
    background: none;
    box-shadow: none;
    color: inherit;
    font-family: inherit;
    font-size: 11px;
    font-weight: normal;
    line-height: 15px;
}
</style>
