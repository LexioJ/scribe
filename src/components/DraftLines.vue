<template>
    <div ref="root" class="draft" role="group" :aria-labelledby="`${id}-label`" @focusin="reveal" @pointerdown="isPointing = true" @keydown="onKey">
        <p :id="`${id}-label`" class="draft__label">{{ label }}</p>
        <ul class="draft__lines">
            <li v-for="{ row, passages, warning, objection, fix, isMissing, isNoDecision, isOpen, isMarked, isChecked } in entries" :key="row.key" :data-key="row.key" :data-marked="isMarked || undefined">
                <!-- Where it stood, and high enough that the second click of a double click hits nothing -->
                <p v-if="row.isRemoved" class="draft__removed">
                    <span :id="`${id}-${row.key}`">{{ row.isMoved ? t('scribe', 'Moved to “{section}”: {note}', { section: moveTo, note: asMoved(row.text) }, undefined, plain) : t('scribe', 'Removed: {note}', { note: row.text }, undefined, plain) }}</span>
                    <NcButton variant="tertiary" :aria-describedby="`${id}-${row.key}`" @click="bringBack(row)">{{ t('scribe', 'Undo') }}</NcButton>
                    <NcButton v-if="moveTo && !row.isMoved && !isMissing" variant="tertiary" :aria-describedby="`${id}-${row.key}`" @click="move(row)">{{ t('scribe', 'Move to “{section}”', { section: moveTo }, undefined, plain) }}</NcButton>
                </p>
                <template v-else>
                    <div class="draft__line">
                        <!-- The copy of the text makes the field as high as it has to be -->
                        <div class="draft__field" :data-text="`${row.text} `">
                            <textarea
                                :value="row.text"
                                rows="1"
                                :placeholder="row === rows.at(-1) ? t('scribe', 'Another line') : undefined"
                                :aria-label="nameOf(row)"
                                :aria-describedby="[isMarked || isChecked ? `${id}-${row.key}-check` : '', passages.length ? `${id}-${row.key}` : ''].join(' ').trim() || undefined"
                                @input="write(row, $event.target)"
                                @keydown.backspace="join(row, $event)"
                                @keydown.up="leave(row, -1, $event)"
                                @keydown.down="leave(row, 1, $event)" />
                        </div>
                        <NcButton
                            v-if="row.text"
                            variant="tertiary"
                            :aria-label="t('scribe', 'Remove: {note}', { note: row.text }, undefined, plain)"
                            :title="t('scribe', 'Remove')"
                            @click="remove(row)">
                            <template #icon><CloseIcon :size="18" /></template>
                        </NcButton>
                    </div>
                    <SaidBelow :passages="passages" :around="around" :text-id="`${id}-${row.key}`" :room="row.room">
                        <PleaseCheck
                            v-if="isMarked || isChecked"
                            :text-id="`${id}-${row.key}-check`"
                            :reason="isMarked ? [warning, objection].filter(Boolean).join(' ') : ''"
                            :text="row.text"
                            @leave="confirm(row)">
                            <NcButton v-if="fix" size="small" :aria-describedby="`${id}-${row.key}-check`" @click="putIn(row, fix.line)">{{ t('scribe', 'Put in “{said}”', { said: fix.said }, undefined, plain) }}</NcButton>
                            <NcButton v-else-if="isMissing || isNoDecision" size="small" :aria-describedby="`${id}-${row.key}-check`" @click="remove(row)">{{ t('scribe', 'Remove') }}</NcButton>
                            <NcButton v-else-if="isOpen && moveTo" size="small" :aria-describedby="`${id}-${row.key}-check`" @click="move(row)">{{ t('scribe', 'Move to “{section}”', { section: moveTo }, undefined, plain) }}</NcButton>
                        </PleaseCheck>
                    </SaidBelow>
                </template>
            </li>
        </ul>
    </div>
</template>

<script setup>
import { computed, nextTick, ref, useId, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import CloseIcon from 'vue-material-design-icons/Close.vue'
import PleaseCheck from './PleaseCheck.vue'
import SaidBelow from './SaidBelow.vue'
import { likeness, resembles } from '../utils/draftCheck.js'
import { pairUp } from '../utils/notes.js'

/**
 * What the AI has written into a section of the minutes, line by line, with what was said about each of them. It
 * behaves like one text field: Enter begins a line, Backspace at the beginning joins two.
 */
const props = defineProps({
    /** All lines in one text, as for a text field */
    modelValue: { type: String, required: true },
    label: { type: String, required: true },
    /** As the AI has written it. Whoever has changed a line has checked it. */
    drafted: { type: String, required: true },
    /**
     * (line) => what whoever checks a line needs:
     *   passages     what was said about it, see createEvidence()
     *   isMissing    nothing was found, although it should have been. nearest: passages that come closest
     *   warning      what in it nobody has said, as a sentence, '' if nothing. covers: the objection says the same already
     *   objection    why it does not fit to the passages, '' if it does
     *   fix          { said, line }: what was said instead, and the line with it
     *   isNoDecision others have decided it, or it was a no
     *   isOpen       it was only a proposal, or was left open
     */
    check: { type: Function, required: true },
    /** (passages) => what was said before and after, see createEvidence() */
    around: { type: Function, required: true },
    /** Lines somebody finds right although they were marked: as the AI has written them, or as they stand there if they are not from it */
    confirmed: { type: Set, default: () => new Set() },
    /** Name of the section for open points, '' if there is none. Lines can be moved there. */
    moveTo: { type: String, default: '' },
    /** (line) => how it reads there */
    asMoved: { type: Function, default: line => line },
})
/**
 * confirm: a line that shall be in `confirmed`. marks: how many lines still have to be checked. They carry `data-marked`.
 * move, moveBack: a line goes to the open points, or comes back from there
 */
const emit = defineEmits(['update:modelValue', 'confirm', 'marks', 'move', 'moveBack'])

const id = useId()
const root = ref(null)
const plain = { escape: false, sanitize: false }

let count = 0
/** source: the line of the AI it was, also when somebody has corrected it since. room: how high it was below the text. */
const newRow = (text = '', source = null) => ({ key: ++count, text, source, isRemoved: false, isMoved: false, room: 0 })
const isWritten = ({ text }) => text.trim() !== ''
const split = (text) => text.split('\n').map(line => ({ text: line.trim() })).filter(isWritten)
function read(text) {
    const lines = split(text)
    // Whatever has been corrected before belongs to the line of the AI that is most like it. Each of them only once: some are nearly the same.
    const sources = new Map(pairUp(lines, split(props.drafted), (a, b) => resembles(a.text, b.text) ? likeness(a.text, b.text) + (a.text === b.text) : 0))
    // The last one is always empty: whoever wants to add something finds a place there
    return [...lines.map(line => newRow(line.text, sources.get(line)?.text)), newRow()]
}
const rows = ref(read(props.modelValue))
const visible = computed(() => rows.value.filter(({ isRemoved }) => !isRemoved))
const written = () => visible.value.filter(isWritten).map(({ text }) => text.trim()).join('\n')

/** A line has come from another section, or goes back there: what stands here stays as it is */
function adapt(text) {
    const lines = split(text).map(line => line.text)
    const own = visible.value.filter(isWritten)
    const gone = own.findIndex((row, i) => row.text.trim() !== lines[i])
    if (gone < 0) rows.value.splice(-1, 0, ...lines.slice(own.length).map(line => newRow(line)))
    else if (own.filter((_, i) => i !== gone).map(row => row.text.trim()).join('\n') === lines.join('\n')) rows.value.splice(rows.value.indexOf(own[gone]), 1)
    else rows.value = read(text)
}
watch(() => props.modelValue, (text) => {
    if (text !== written()) adapt(text)
})

function changed() {
    if (rows.value.at(-1).text) rows.value.push(newRow())
    emit('update:modelValue', written())
}

const nameOf = (row) => row === rows.value.at(-1)
    ? t('scribe', '{section}, another line', { section: props.label }, undefined, plain)
    : t('scribe', '{section}, line {number}', { section: props.label, number: visible.value.indexOf(row) + 1 }, undefined, plain)

/** Every key pressed asks for all lines again */
const known = new Map()
function checkOnce(line) {
    if (!known.has(line)) known.set(line, line ? props.check(line) : { passages: [], isMissing: false, warning: '', objection: '' })
    return known.get(line)
}
/** What stands below a line: what was said about it, or at least what comes closest */
const quotesOf = ({ passages, nearest = [] }) => passages.length ? passages : nearest
/** Whoever corrects a line goes by what stands below it, so that has to stay. Unless something else was said about what stands there now. */
function passagesOf(row, line) {
    const { passages } = checkOnce(line)
    if (row.source === line) return quotesOf(checkOnce(line))
    if (!row.source || !resembles(row.source, line)) return passages
    const first = quotesOf(checkOnce(row.source))
    return !passages.length || passages.some(({ name, at }) => first.some(other => other.name === name && other.at === at)) ? first : passages
}
/** What stands in "Please check" about a line, as the AI has written it or as it stands there */
function doubtsOf(line, isAsDrafted) {
    const { warning, covers, objection, isMissing, nearest, fix, isNoDecision, isOpen } = checkOnce(line)
    // Whoever has corrected a line has checked it with that
    if (!isAsDrafted) return { warning, objection: '' }
    // It may be either: of a good model every such line was right, of small ones hardly any
    if (isMissing) {
        const reason = nearest?.length
            ? t('scribe', 'No passage fits exactly. This comes closest:')
            : t('scribe', 'No passage about this could be found. Maybe something was misunderstood, or only said in other words.')
        return { warning: '', objection: reason, isMissing }
    }
    return { warning: covers ? '' : warning, objection, fix, isNoDecision, isOpen }
}
const hasDoubts = ({ warning, objection }) => warning !== '' || objection !== ''
const nameToConfirm = (row) => row.source ?? row.text.trim()
const entries = computed(() => rows.value.map((row) => {
    const line = row.text.trim()
    const doubts = doubtsOf(line, line !== '' && line === row.source)
    const isConfirmed = props.confirmed.has(nameToConfirm(row))
    const isMarked = hasDoubts(doubts) && !isConfirmed && !row.isRemoved
    const isChecked = !isMarked && line !== '' && (isConfirmed || (Boolean(row.source) && hasDoubts(doubtsOf(row.source, true))))
    return { row, passages: passagesOf(row, line), ...doubts, isMarked, isChecked }
}))
const marked = computed(() => entries.value.filter(({ isMarked }) => isMarked).length)
watch(marked, now => emit('marks', now), { immediate: true })

/** To be called before anything changes below a line */
function keepRoom(row) {
    row.room = Math.max(row.room, root.value?.querySelector(`[data-key="${row.key}"] .said__text`)?.offsetHeight ?? 0)
}
function confirm(row) {
    keepRoom(row)
    emit('confirm', nameToConfirm(row))
}
/** What was said, in the place of what the AI has written */
function putIn(row, line) {
    keepForUndo(row, row.text.length)
    keepRoom(row)
    row.text = line
    changed()
}

/** What the rows were before Enter, pasting and joining: the browser cannot undo what several fields are part of */
const history = []
function keepForUndo(row, cursor) {
    history.push({ rows: rows.value.map(other => ({ ...other })), key: row.key, cursor })
}
function undo() {
    const before = history.pop()
    if (!before) return
    for (const { key, isMoved, text } of rows.value) if (isMoved && !before.rows.find(row => row.key === key)?.isMoved) emit('moveBack', text.trim())
    rows.value = before.rows
    focus(rows.value.find(({ key }) => key === before.key), before.cursor)
    changed()
}
function onKey(event) {
    isPointing = false
    if (event.key.toLowerCase() !== 'z' || !(event.metaKey || event.ctrlKey) || event.shiftKey || event.altKey) return
    const field = event.target.closest('textarea')
    const text = field?.value
    // What was typed since then knows only the browser, so it goes first
    setTimeout(() => { if (!field || field.value === text) undo() })
}

let isPointing = false
/** With the keyboard, the whole line comes into sight, with what stands below it. Not with the mouse: nothing moves away from under it. */
function reveal({ target }) {
    if (!isPointing) target.closest('li')?.scrollIntoView?.({ block: 'nearest' })
}

async function focus(row, cursor) {
    await nextTick()
    const field = root.value?.querySelector(`[data-key="${row.key}"] textarea`)
    if (!field) return root.value?.querySelector(`[data-key="${row.key}"] button`)?.focus()
    field.focus()
    field.setSelectionRange(cursor, cursor)
}

/** Enter and pasted text bring line breaks with them */
function write(row, field) {
    const [first, ...others] = field.value.split('\n')
    const before = field.value.slice(0, field.selectionStart).split('\n')
    const text = row.text
    const isSplit = others.length > 0 && (first !== '' || others.some(Boolean))
    if (isSplit) keepForUndo(row, before[0].length)
    keepRoom(row)
    row.text = first
    if (others.length) field.value = first
    if (isSplit) {
        const place = rows.value.indexOf(row) + 1
        // Behind the last line there is an empty one already
        if (place === rows.value.length - 1 && others.at(-1) === '') others.pop()
        // Enter in front of a line only moves it
        const source = first ? null : row.source
        rows.value.splice(place, 0, ...others.map(other => newRow(other, other === text ? source : null)))
        if (others.includes(text) && source) row.source = null
        focus(visible.value[visible.value.indexOf(row) + before.length - 1], before.at(-1).length)
    }
    changed()
}

function join(row, event) {
    const { selectionStart, selectionEnd } = event.target
    const previous = visible.value[visible.value.indexOf(row) - 1]
    // Whoever chooses a character needs the keys for that
    if (event.isComposing || selectionStart || selectionEnd || !previous) return
    event.preventDefault()
    if (row.text) keepForUndo(row, 0)
    const cursor = previous.text.length
    previous.text += row.text
    if (row !== rows.value.at(-1)) rows.value.splice(rows.value.indexOf(row), 1)
    focus(previous, cursor)
    changed()
}

/** As in one text field. Only the browser knows whether this line has another row, so it goes first. */
function leave(row, step, { target, isComposing }) {
    if (isComposing) return
    const before = target.selectionStart
    setTimeout(() => {
        const next = visible.value[visible.value.indexOf(row) + step]
        if (next && target.selectionStart === before && target.selectionEnd === before) focus(next, step > 0 ? 0 : next.text.length)
    })
}

async function remove(row, isMoved = false) {
    const place = root.value.querySelector(`[data-key="${row.key}"]`)
    keepForUndo(row, row.text.length)
    row.isRemoved = true
    row.isMoved = isMoved
    if (isMoved) emit('move', row.text.trim())
    changed()
    await nextTick()
    place.querySelector('button').focus()
}
/** Also a line that was removed already: the marks do not find every proposal */
const move = (row) => remove(row, true)

function bringBack(row) {
    if (row.isMoved) emit('moveBack', row.text.trim())
    row.isRemoved = row.isMoved = false
    focus(row, row.text.length)
    changed()
}
</script>

<style scoped>
/* Looks like one text field, with notes between its lines */
.draft {
    position: relative;
}
.draft__label {
    margin: 0 0 4px;
    font-weight: 600;
}
.draft__lines {
    border: 1px solid var(--color-border-maxcontrast);
    border-radius: var(--border-radius-element, 8px);
}
.draft__lines li {
    padding: 4px 4px 8px 12px;
}
.draft__lines li + li {
    border-block-start: 1px solid var(--color-border);
}
.draft__line {
    display: flex;
    gap: 4px;
    align-items: flex-start;
}
.draft__field {
    display: grid;
    flex: 1;
    min-width: 0;
}
.draft__field::after,
.draft__field textarea {
    grid-area: 1 / 1;
    box-sizing: border-box;
    width: 100%;
    min-height: var(--default-clickable-area, 34px);
    margin: 0;
    padding: 6px 4px;
    font: inherit;
    line-height: 1.45;
    overflow-wrap: anywhere;
    white-space: pre-wrap;
}
.draft__field::after {
    visibility: hidden;
    content: attr(data-text);
}
.draft__field textarea {
    border: 0;
    border-radius: var(--border-radius-small, 4px);
    overflow: hidden;
    resize: none;
    color: var(--color-main-text);
    background: transparent;
    box-shadow: none;
}
.draft__field textarea:hover {
    background: var(--color-background-hover);
}
.draft__field textarea:focus-visible,
.draft__field textarea:focus {
    outline: 2px solid var(--color-main-text);
    box-shadow: none;
}
.draft__removed {
    min-height: var(--default-clickable-area, 34px);
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    align-items: center;
    margin: 0;
    padding-inline-start: 4px;
    color: var(--color-text-maxcontrast);
}
</style>
