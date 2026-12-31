<template>
    <NcDialog
        :name="t('scribe', 'Tidy up the dictation')"
        size="large"
        :close-on-click-outside="false"
        @closing="close">
        <!-- With a name: otherwise a screen reader says everything that stands here in one go when the focus comes -->
        <div ref="content" class="tidy" role="group" :aria-label="t('scribe', 'Tidy up the dictation')" tabindex="-1">
            <p class="hidden-visually" role="status">{{ stepText }}</p>
            <template v-if="step === 'start'">
                <p>{{ t('scribe', 'The AI divides your dictation into paragraphs, with headings and lists where they fit, and leaves out filler words. You see the result before anything is saved. Your dictation stays as it is.') }}</p>
                <NcNoteCard type="info">
                    {{ t('scribe', 'The AI set up in {platform} reads the dictation for this. Your administration decides which AI that is and where it runs.', { platform: platformName() }, undefined, plain) }}
                </NcNoteCard>
            </template>

            <div v-else-if="step === 'working'" class="tidy__working">
                <NcLoadingIcon :size="32" />
                <p>{{ t('scribe', 'The AI is tidying up your dictation. This usually takes a minute or two.') }}</p>
                <NoConnection keeps-room />
            </div>

            <NcNoteCard v-else-if="step === 'failed'" type="warning">
                {{ t('scribe', 'The AI did not deliver a result. Your dictation stays as it is.') }}
            </NcNoteCard>

            <template v-else>
                <NcNoteCard type="info">
                    {{ t('scribe', 'AI can sometimes make mistakes and misread what was said, or background noise.') }}
                    {{ t('scribe', 'So please read the text before you save it. You can change it afterwards.') }}
                </NcNoteCard>
                <!-- Above the text: below it, two of five had to scroll and nearly missed it -->
                <section v-if="missing.length" class="tidy__missing">
                    <h3 :id="`${id}-missing`">{{ t('scribe', 'Not in the text:') }}</h3>
                    <ul :aria-labelledby="`${id}-missing`">
                        <li v-for="(part, i) in missing" :key="i">{{ part.kind === 'subject' ? `${t('scribe', 'What it is about:')} ` : '' }}{{ quotes[0] }}{{ part.before && `${part.before} ` }}<strong>{{ part.text }}</strong>{{ part.after && ` ${part.after}` }}{{ quotes[1] }}</li>
                        <li v-if="more >= MANY">{{ t('scribe', 'And more: {count} places in all. The AI has shortened your dictation a lot.', { count: missing.length + more }) }}</li>
                    </ul>
                    <p>{{ t('scribe', 'If you do not need it, everything is fine. Otherwise you can add it after saving.') }}</p>
                </section>
                <!-- Its place stays, otherwise the text would move away from under the mouse with the last one -->
                <p v-if="places.length" class="tidy__open" :class="{ 'tidy__open--done': !openPlaces }">{{ t('scribe', 'Marked in the text, please check: {count}', { count: openPlaces }) }}</p>
                <TidyPreview :blocks="blocks" :places="places" @correct="correct" @leave="settle" @remove="remove" />
                <NcNoteCard v-if="saveFailed" type="error" role="alert">
                    {{ t('scribe', 'The text could not be saved. Check whether you may write to the folder and whether your storage is full.') }}
                </NcNoteCard>
            </template>
        </div>

        <template #actions>
            <NcButton v-if="step === 'start'" variant="primary" @click="ask">
                <template #icon><TidyIcon :size="20" /></template>
                {{ t('scribe', 'Tidy up') }}
            </NcButton>
            <NcButton v-else-if="step === 'working'" @click="close">{{ t('scribe', 'Cancel') }}</NcButton>
            <NcButton v-else-if="step === 'failed'" variant="primary" @click="ask">{{ t('scribe', 'Try again') }}</NcButton>
            <template v-else>
                <NcButton variant="tertiary" :disabled="isSaving" @click="ask">{{ t('scribe', 'Let the AI try again') }}</NcButton>
                <NcButton variant="primary" :disabled="isSaving" @click="save">{{ t('scribe', 'Save as a new file') }}</NcButton>
            </template>
        </template>
    </NcDialog>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcDialog, NcLoadingIcon, NcNoteCard } from '@nextcloud/vue'
import TidyIcon from 'vue-material-design-icons/CreationOutline.vue'
import TidyPreview from './TidyPreview.vue'
import NoConnection from './NoConnection.vue'
import { runTextTask } from '../composables/useAiTask.js'
import { cutToBytes } from '../utils/cutToBytes.js'
import { findDraft, forgetDraft, keepDraft } from '../utils/keptDrafts.js'
import { error } from '../utils/logger.js'
import { splitText } from '../utils/minutes.js'
import { platformName } from '../utils/platform.js'
import { checkTidied, correctTidied } from '../utils/tidyCheck.js'
import { buildTidyPrompt, dropRemoved, isTranslated, MAX_DICTATION, readDictation, readTidied, writeMarkdown } from '../utils/tidyText.js'

/** Tidies up a finished dictation. The result becomes a file of its own, only after somebody has seen it. */
const props = defineProps({
    file: { type: Object, required: true },
    title: { type: String, required: true },
    /** Plain text of the dictation */
    text: { type: String, required: true },
    /** (title, content) => Promise of the new file */
    create: { type: Function, required: true },
})
const emit = defineEmits(['close', 'saved'])

/** So many places are missing besides those that are shown: then the AI has left out a lot */
const MANY = 3
const id = useId()
const plain = { escape: false, sanitize: false }
/** Those of the language, around a text with a bold part in it */
const quotes = t('scribe', '“{text}”', {}, undefined, plain).split('{text}')
const dictation = readDictation(props.text, props.title)
/** What the AI has written stays in the memory of the page as long as the dictation is the same: people close the dialog to look something up */
const key = `tidy ${props.file.fileId}`
const kept = findDraft(key, props.text)

/** start | working | failed | review */
const step = ref(kept ? 'review' : 'start')
const blocks = shallowRef(kept?.blocks ?? [])
/** Numbers and words nobody has dictated, see checkTidied(), and whether somebody has checked them */
const places = shallowRef(kept?.places ?? [])
const missing = shallowRef(kept?.missing ?? [])
const more = ref(kept?.more ?? 0)
const openPlaces = computed(() => places.value.filter(({ isChecked, isRemoved }) => !isChecked && !isRemoved).length)
const keep = () => keepDraft(key, props.text, { blocks: blocks.value, places: places.value, missing: missing.value, more: more.value })

/** What was said takes the place of what the AI has written. Its hint stays as "Checked", so that nothing moves. If it is not certain any more, only the button goes. */
function correct(place) {
    const i = places.value.indexOf(place)
    const corrected = correctTidied(blocks.value, places.value, place, dictation.body)
    blocks.value = corrected.blocks
    places.value = corrected.places
    if (corrected.places[i].instead) settle(corrected.places[i])
    else keep()
}
function settle(place) {
    places.value = places.value.map(other => other === place ? { ...place, isChecked: true } : other)
    keep()
}
/** Or takes it back */
function remove(place, isRemoved) {
    places.value = places.value.map(other => other === place ? { ...place, isRemoved } : other)
    keep()
}
const isSaving = ref(false)
const saveFailed = ref(false)
let controller = null

const content = ref(null)
const stepText = ref('')
watch(step, async (now) => {
    stepText.value = {
        working: t('scribe', 'The AI is tidying up your dictation. This usually takes a minute or two.'),
        failed: t('scribe', 'The AI did not deliver a result. Your dictation stays as it is.'),
        review: t('scribe', 'The text is ready. Please read it before you save it.'),
    }[now] ?? ''
    await nextTick()
    // The button somebody has pressed is gone
    content.value?.focus({ preventScroll: true })
})

async function ask() {
    controller = new AbortController()
    const { signal } = controller
    saveFailed.value = false
    step.value = 'working'
    try {
        const parts = splitText(dictation.body, MAX_DICTATION)
        const answers = await Promise.all(parts.map(part => runTextTask(buildTidyPrompt(part), { signal })))
        const tidied = readTidied(answers.join('\n\n'), dictation.body)
        if (!tidied.length) throw new Error('No text in the answer')
        if (isTranslated(tidied, dictation.body)) throw new Error('The answer is in another language')
        blocks.value = tidied
        const checks = checkTidied(tidied, dictation.body)
        places.value = checks.places
        missing.value = checks.missing
        more.value = checks.more
        keep()
        step.value = 'review'
    } catch (err) {
        if (signal.aborted) return
        controller.abort() // stop the other parts
        error('Could not tidy up a dictation', err)
        step.value = 'failed'
    }
}

async function save() {
    isSaving.value = true
    saveFailed.value = false
    try {
        // A second time, "(tidied) (tidied)" says nothing
        const [before, after] = t('scribe', '{title} (tidied)', {}, undefined, plain).split('{title}')
        const name = props.title.endsWith(after) ? props.title.slice(0, -after.length) : props.title
        const title = `${before}${cutToBytes(name, 180)}${after}`
        const file = await props.create(title, writeMarkdown(dropRemoved(blocks.value, places.value)))
        forgetDraft(key)
        emit('saved', file)
    } catch (err) {
        error('Could not save a tidied dictation', err)
        saveFailed.value = true
    } finally {
        isSaving.value = false
    }
}

function close() {
    controller?.abort()
    emit('close')
}
// Whoever leaves does not want the answer any more, and the task has to be deleted
onBeforeUnmount(() => controller?.abort())
</script>

<style scoped>
.tidy {
    display: flex;
    flex-direction: column;
    gap: 16px;
    min-height: 160px;
    padding: 4px 4px 16px;
}
.tidy:focus {
    outline: none;
}
/* Only with the keyboard: every step begins here, and whoever has no mouse has to see where they are */
.tidy:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
    border-radius: var(--border-radius-element, 8px);
}
.tidy p {
    margin: 0;
}
.tidy__open--done {
    visibility: hidden;
}
.tidy__working {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 12px;
    padding-block: 24px;
}
.tidy__missing {
    padding: 8px 12px;
    border-inline-start: 3px solid var(--color-element-warning, var(--color-warning));
    background: var(--color-background-dark);
}
.tidy__missing h3 {
    margin: 0;
    font-size: inherit;
    font-weight: 600;
}
.tidy__missing ul {
    margin-block: 4px;
    padding-inline-start: 20px;
    list-style: disc;
}
</style>
