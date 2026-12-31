<template>
    <!-- Drawn from the blocks and never from HTML, whatever a model has written -->
    <div ref="root" class="preview">
        <template v-for="(block, i) in blocks" :key="i">
            <component :is="`h${block.level + 1}`" v-if="block.type === 'heading'"><TidyRuns :runs="block.runs" :marks="marks[i]" :at="`${i}`" /></component>
            <div v-else-if="block.type === 'info' || block.type === 'warn'" class="preview__box" :class="`preview__box--${block.type}`">
                <component :is="block.type === 'warn' ? WarningIcon : InfoIcon" :size="20" :title="block.type === 'warn' ? t('scribe', 'Warning') : t('scribe', 'Hint')" />
                <p><TidyRuns :runs="block.runs" :marks="marks[i]" :at="`${i}`" /></p>
            </div>
            <ul v-else-if="block.type === 'bullets'"><li v-for="(item, n) in block.items" :key="n"><TidyRuns :runs="item" :marks="marks[`${i} ${n}`]" :at="`${i} ${n}`" /><TidyChecks :at="`${i} ${n}`" /></li></ul>
            <ol v-else-if="block.type === 'steps'" :start="block.start"><li v-for="(item, n) in block.items" :key="n"><TidyRuns :runs="item" :marks="marks[`${i} ${n}`]" :at="`${i} ${n}`" /><TidyChecks :at="`${i} ${n}`" /></li></ol>
            <ul v-else-if="block.type === 'tasks'" class="preview__tasks">
                <li v-for="(item, n) in block.items" :key="n"><BoxIcon :size="20" /><span><span class="hidden-visually">{{ t('scribe', 'Task:') }} </span><TidyRuns :runs="item" :marks="marks[`${i} ${n}`]" :at="`${i} ${n}`" /><TidyChecks :at="`${i} ${n}`" /></span></li>
            </ul>
            <div v-else-if="block.type === 'table'" class="preview__table">
                <table>
                    <thead><tr><th v-for="(cell, n) in block.rows[0]" :key="n" scope="col"><TidyRuns :runs="cell" :marks="marks[`${i} 0 ${n}`]" :at="`${i} 0 ${n}`" /></th></tr></thead>
                    <tbody><tr v-for="(row, m) in block.rows.slice(1)" :key="m"><td v-for="(cell, n) in row" :key="n"><TidyRuns :runs="cell" :marks="marks[`${i} ${m + 1} ${n}`]" :at="`${i} ${m + 1} ${n}`" /></td></tr></tbody>
                </table>
            </div>
            <p v-else><TidyRuns :runs="block.runs" :marks="marks[i]" :at="`${i}`" /></p>
            <TidyChecks v-if="!block.items" :at="`${i}`" />
        </template>
    </div>
</template>

<script setup>
import { computed, h, nextTick, ref, useId } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import WarningIcon from 'vue-material-design-icons/AlertOutline.vue'
import BoxIcon from 'vue-material-design-icons/CheckboxBlankOutline.vue'
import InfoIcon from 'vue-material-design-icons/InformationOutline.vue'
import PleaseCheck from './PleaseCheck.vue'
import { markRuns } from '../utils/tidyText.js'

/** A tidied dictation about as it will look in the document. What nobody has dictated is marked, with what was said beside it. */
const props = defineProps({
    /** See utils/tidyText.js */
    blocks: { type: Array, required: true },
    /** What has to be checked, see checkTidied(): [{ written, said, instead, spots, isInvented, isChecked, isRemoved }] */
    places: { type: Array, default: () => [] },
})
const emit = defineEmits(['correct', 'leave', 'remove'])

const id = useId()
const plain = { escape: false, sanitize: false } // Vue escapes text itself
/** What is marked in each line: "3 1" is the second line of the fourth block, see listPieces() */
const marks = computed(() => {
    const found = {}
    for (const { spots, written, isChecked, isRemoved } of props.places) if (!isChecked && !isRemoved) for (const { at, start } of spots) (found[at] ??= []).push([start, start + written.length])
    return found
})
const removed = computed(() => {
    const found = {}
    for (const { spots, written, isRemoved } of props.places) if (isRemoved) for (const { at, start } of spots) (found[at] ??= []).push([start, start + written.length])
    return found
})
/** The hint stands below the line of its (first) mark, or below the whole table */
const checksAt = computed(() => {
    const found = {}
    props.places.forEach((place, number) => {
        const [{ at }] = place.spots
        const [block] = at.split(' ')
        ;(found[props.blocks[block].rows ? block : at] ??= []).push({ place, number })
    })
    return found
})
const reasonOf = ({ written, said, isChecked, isInvented }) => isChecked
    ? ''
    : isInvented ? t('scribe', 'The marked sentence could not be found in the dictation.')
    : said
        ? t('scribe', 'It says “{written}” here, but you said: “{said}”', { written, said }, undefined, plain)
        : t('scribe', '“{words}” could not be found in the dictation.', { words: written }, undefined, plain)

/** The button that was pressed is gone, and the one in its place has the focus */
const root = ref(null)
async function remove(place, number, isRemoved) {
    emit('remove', place, isRemoved)
    await nextTick()
    root.value?.querySelector(`[data-place="${number}"]`)?.focus()
}
const TidyChecks = ({ at }) => checksAt.value[at]?.map(({ place, number }) => place.isRemoved ? h('p', { key: `removed ${number}`, class: 'preview__removed' }, [
    `${t('scribe', 'Will not be saved.')} `,
    h(NcButton, { size: 'small', 'data-place': number, 'aria-label': `${t('scribe', 'Undo')}: ${place.written}`, onClick: () => remove(place, number, false) }, () => t('scribe', 'Undo')),
]) : h(PleaseCheck, {
    key: number,
    reason: reasonOf(place),
    textId: `${id}-${number}`,
    text: place.written,
    onLeave: () => emit('leave', place),
}, () => place.isInvented ? h(NcButton, { size: 'small', 'data-place': number, 'aria-describedby': `${id}-${number}`, onClick: () => remove(place, number, true) }, () => t('scribe', 'Remove')) : place.instead && h(NcButton, { size: 'small', onClick: () => emit('correct', place) }, () => t('scribe', 'Put in “{said}”', { said: place.instead }, undefined, plain))))
TidyChecks.props = ['at']

const TidyRuns = ({ runs, marks, at }) => markRuns(runs, marks, removed.value[at]).map(({ text, isBold, isMarked, isRemoved }) => {
    const inner = isRemoved ? h('del', text) : isMarked ? h('mark', text) : text
    return isBold ? h('strong', [inner]) : inner
})
TidyRuns.props = ['runs', 'marks', 'at']
</script>

<style scoped>
.preview {
    padding: 12px 16px;
    border: 1px solid var(--color-border-dark);
    border-radius: var(--border-radius-element, 8px);
    line-height: 1.6;
    overflow-wrap: anywhere;
}
.preview > * + * {
    margin-top: 12px;
}
.preview h3,
.preview h4 {
    margin-bottom: 0;
    font-size: 1.25em;
    font-weight: 600;
}
.preview h4 {
    font-size: 1.1em;
}
.preview p {
    margin-bottom: 0;
}
.preview ul,
.preview ol {
    padding-inline-start: 24px;
}
.preview ul {
    list-style: disc;
}
.preview .preview__tasks {
    padding-inline-start: 0;
    list-style: none;
}
.preview__tasks li,
.preview__box {
    display: flex;
    gap: 8px;
}
.preview__tasks li > :first-child {
    align-self: flex-start;
    margin-top: 2px;
}
.preview__tasks li > :last-child {
    flex: 1;
}
.preview__box {
    padding: 8px 12px;
    border-inline-start: 4px solid var(--color-element-info, var(--color-info));
    background: var(--color-background-dark);
}
.preview__box--warn {
    border-color: var(--color-element-warning, var(--color-warning));
}
.preview__table {
    overflow-x: auto;
}
.preview th,
.preview td {
    padding: 4px 12px;
    border: 1px solid var(--color-border-dark);
    text-align: start;
    white-space: normal;
}
.preview th {
    font-weight: 600;
}
.preview :deep(del) {
    color: var(--color-text-maxcontrast);
}
.preview :deep(.preview__removed) {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 2px 12px;
    margin-block: 2px 4px;
    padding: 3px 4px 3px 8px;
    border-inline-start: 3px solid var(--color-border-maxcontrast);
}
/* Amber as in the minutes, and not by the color alone. It comes from a function, and the styles of this file do not reach that by themselves. */
.preview :deep(mark) {
    padding-inline: 2px;
    border-bottom: 2px solid var(--color-element-warning, var(--color-warning));
    background: var(--color-background-dark);
    color: inherit;
}
</style>
