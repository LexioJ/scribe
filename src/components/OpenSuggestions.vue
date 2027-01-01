<template>
    <section v-if="isShown" ref="root" class="suggestions" tabindex="-1" :aria-labelledby="`${id}-title`">
        <h4 :id="`${id}-title`">{{ t('scribe', 'Suggestions of the AI') }}</h4>
        <p class="hidden-visually" role="status">{{ announcement }}</p>
        <!-- In the place of the hint, but nobody shall overlook it -->
        <div v-if="isAskingForAll && untouched.length > 1" class="suggestions__ask">
            <strong>{{ allText }}</strong>
            <NcButton variant="primary" @click="dropAll">{{ t('scribe', 'Yes, dismiss all') }}</NcButton>
            <NcButton variant="tertiary" @click="askForAll(false)">{{ t('scribe', 'No') }}</NcButton>
        </div>
        <p v-else class="suggestions__hint">
            <template v-if="aiState === 'working'">
                {{ t('scribe', 'The AI is still reading what was said last. This takes a minute or two.') }}
                <button type="button" @click="skip">{{ t('scribe', 'Cancel') }}</button>
            </template>
            <template v-else-if="hasRest">
                {{ problem ?? t('scribe', 'The AI has not read yet what was said last.') }}
                <button type="button" @click="$emit('read')">{{ problem ? t('scribe', 'Try again') : t('scribe', 'Let it read') }}</button>
            </template>
            <template v-else-if="!hasOpen && (!heldCount || dismissed?.isAll)">
                {{ emptyText }}
                <button v-if="dismissed?.isAll" type="button" data-back @click="bringBack">{{ t('scribe', 'Undo') }}</button>
            </template>
            <template v-else>
                {{ isLookedThrough ? t('scribe', 'An AI can mishear something, or take a proposal for a decision. The time shows what was said. Only what you accept is kept.') + (isShared ? ` ${t('scribe', 'Those who work on it see them too.')}` : '') : inApp ? t('scribe', 'Only what you accept gets into the transcript.') : isShared ? t('scribe', 'Those who work on it see them too.') : t('scribe', 'Others only see what you accept.') }}
                <button v-if="untouched.length > 1" type="button" @click="askForAll(true)">{{ t('scribe', 'Dismiss all') }}</button>
            </template>
        </p>
        <section v-for="{ kind, entries } in groups" :key="kind">
            <h5>{{ kindTitle(kind) }}</h5>
            <template v-for="entry in entries" :key="entry.key">
                <!-- In its place, so that whoever goes through them hits nothing else -->
                <p v-if="entry.isDismissed" class="suggestions__dismissed suggestions__hint" :style="{ minHeight: `${dismissed.height}px` }">
                    {{ dismissedText }}
                    <NcButton variant="tertiary" data-back @click="bringBack">{{ t('scribe', 'Undo') }}</NcButton>
                </p>
                <p v-if="entry.isEditing && editing.unsaved" class="suggestions__hint">{{ t('scribe', 'You were just writing this. It is not saved yet.') }}</p>
                <NoteCard
                    v-if="!entry.isDismissed"
                    :data-key="entry.key"
                    is-suggestion
                    :can-show-place="inApp"
                    :can-edit="!editing?.unsaved"
                    :note="entry.note"
                    :is-editing="entry.isEditing"
                    :is-saving="entry.isEditing && isSaving"
                    :takes-focus="!editing?.unsaved || !isBusyElsewhere"
                    :starts-at="entry.isEditing && editing.unsaved ? props.unsaved?.field : undefined"
                    :people="people"
                    :day="day"
                    :other-meaning="meaningOf(entry.note, day)"
                    :quote="entry.isEditing && !editing.change ? words.quote : ''"
                    :speeches="entry.isEditing ? editing.change?.quote.around : undefined"
                    :said-at="entry.isEditing ? editing.change?.quote.at : undefined"
                    :before="entry.isEditing && editing.change ? entry.suggestion : null"
                    :speaker="entry.isEditing ? words.speaker : ''"
                    :settled-as="entry.isEditing && !isSaving ? settledAs(entry.suggestion) : null"
                    @accept="take(entry.suggestion)"
                    @dismiss="drop(entry.suggestion)"
                    @edit="edit(entry.suggestion)"
                    @typing="follow"
                    @goto="$emit('goto', $event, entry.note)"
                    @save="save"
                    @cancel="cancel">
                    <ChangedHint v-if="!entry.isEditing && later.of(entry.suggestion)" :change="later.of(entry.suggestion)" :can-show-place="inApp" @remove="drop(entry.suggestion)" @change="edit(entry.suggestion, later.of(entry.suggestion))" @leave="leaveAsIs(entry.suggestion)" @goto="$emit('goto', $event, entry.note)" />
                    <div v-else-if="!entry.isEditing && hintFor(entry.suggestion)" class="suggestions__check">
                        <strong>{{ t('scribe', 'Please check:') }}</strong> {{ hintFor(entry.suggestion).reason }}
                        <span v-for="({ name, at, text }, i) in hintFor(entry.suggestion).passages" :key="i" class="suggestions__quote"><template v-if="name">{{ name }}, {{ shortTime(at) }}: </template>{{ t('scribe', '“{quote}”', { quote: text }, undefined, plain) }}</span>
                    </div>
                </NoteCard>
            </template>
        </section>
        <HeldNotes :count="heldCount" @open="showMore" />
        <NcNoteCard v-if="hasFailed" type="error" role="alert">{{ t('scribe', 'This did not work just now. Nothing was changed.') }}</NcNoteCard>
    </section>
</template>

<script setup>
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcNoteCard } from '@nextcloud/vue'
import ChangedHint from './ChangedHint.vue'
import HeldNotes from './HeldNotes.vue'
import NoteCard from './NoteCard.vue'
import { useSteadyFocus } from '../composables/useSteadyFocus.js'
import { versionOf } from '../utils/changedLater.js'
import { focusOn, isWritingElsewhere } from '../utils/focus.js'
import { heldText, inOrder } from '../utils/fewNotes.js'
import { KINDS, kindTitle } from '../utils/noteKinds.js'
import { lineOf, quoteFor, speakerFor } from '../utils/notes.js'
import { keepMeanings } from '../utils/suggestionHints.js'
import { shortTime } from '../utils/transcriptDocument.js'

/**
 * After the end of a call: what the AI has suggested and nobody has looked at. It stands below the overview, so
 * nobody takes it for a part of it, and nothing moves up there when the AI finds something more.
 */
const props = defineProps({
    suggestions: { type: Array, required: true },
    /** How many notes of the AI wait behind a line, see holdNotes() … */
    heldCount: { type: Number, default: 0 },
    /** … and () => their IDs: from now on they are among the suggestions */
    showHeld: { type: Function, default: () => [] },
    /** 'working': the AI is reading what was said last; 'failed': there was no answer; 'unreadable': nobody knows what was said */
    aiState: { type: String, default: 'off' },
    /** The AI has not read what was said last, see useLiveNotes() */
    hasRest: { type: Boolean, default: false },
    /** Others work on the notes as well */
    isShared: { type: Boolean, default: false },
    /** Everybody in the call or in the conversation, see listPeople() in talkCall.js */
    people: { type: Array, default: () => [] },
    /** When the call took place */
    day: { type: Date, default: null },
    /** () => what was said, as passages; empty as long as nobody knows it */
    readWords: { type: Function, default: () => [] },
    /** (suggestion) => 'accepted' | 'dismissed' | null: what somebody else has done with it meanwhile */
    settledAs: { type: Function, default: () => null },
    /** (suggestion, changed) => Promise<boolean>, see useCallSession() */
    accept: { type: Function, required: true },
    /** (suggestion) => Promise */
    dismiss: { type: Function, required: true },
    /** (suggestion, …) => Promise: it was a mistake */
    undismiss: { type: Function, required: true },
    /** What somebody was still typing when the call ended: { note, suggestion }, see NotesView. null once it is saved or thrown away. */
    unsaved: { type: Object, default: null },
    /** A recording in the app: the text stands beside it, and nobody else works on it */
    inApp: { type: Boolean, default: false },
    /** The AI has read the whole text at once, see useLookThrough(): that needs a word on how to read it */
    isLookedThrough: { type: Boolean, default: false },
    /** What may no longer hold, see changedLater.js: { of: (note) => change or null, leave: (note) => Promise } */
    later: { type: Object, default: () => ({ of: () => null }) },
    /** (suggestion) => { reason, passages } | null: what does not fit what was said, see createHints() */
    hintFor: { type: Function, default: () => null },
})
/**
 * goto: show what was said, with the time and the suggestion.
 * edit: a form was opened.
 * read: let the AI read what was said last; skip: do not wait for it.
 */
const emit = defineEmits(['goto', 'edit', 'read', 'skip', 'update:unsaved'])

const id = useId()
const root = ref(null)
useSteadyFocus(root)
const isSaving = ref(false)
const hasFailed = ref(false)
/** Accepted, and on their way into the document. The document needs a second, nobody has to wait for that. */
const leaving = ref([])

const open = computed(() => inOrder(props.suggestions.filter(suggestion => !leaving.value.includes(suggestion.id))))
/** Where it stands, or would stand */
function placeOf({ id, at, isHeld }) {
    const isIt = suggestion => suggestion.id === id
    return (open.value.some(isIt) ? open.value : inOrder([...open.value, { id, at, isHeld }])).findIndex(isIt)
}
/** { suggestion, note, unsaved, place }: with the words the form begins with, whether they come from the end of the call, and where it was opened */
const editing = shallowRef(props.unsaved && { suggestion: props.unsaved.suggestion, note: props.unsaved.note, unsaved: true, place: placeOf(props.unsaved.suggestion), change: props.unsaved.change })
/** { list, isAll, place, height }: what was dismissed last. It can be brought back until something else is done. */
const dismissed = shallowRef(null)
const groups = computed(() => {
    const { suggestion: edited, place } = editing.value ?? {}
    // The AI may have found other words meanwhile, or somebody else has taken it. The form stays, with what is typed there.
    const list = open.value.map(suggestion => suggestion.id === edited?.id ? edited : suggestion)
    if (edited && !list.includes(edited)) list.splice(place, 0, edited)
    const [gone] = dismissed.value?.isAll ? [] : dismissed.value?.list ?? []
    const isGone = gone && !list.some(({ id }) => id === gone.id)
    if (isGone) list.splice(dismissed.value.place, 0, gone)
    const entries = list.map((suggestion) => {
        const isEditing = suggestion === edited
        // The form reads its note only once, so everyone needs its own
        return { suggestion, isEditing, isDismissed: isGone && suggestion === gone, note: isEditing ? editing.value.note : suggestion, key: isEditing ? `form ${suggestion.id}` : suggestion.id }
    })
    return KINDS
        .map(kind => ({ kind, entries: entries.filter(({ suggestion }) => suggestion.kind === kind) }))
        .filter(group => group.entries.length)
})

const hasOpen = computed(() => groups.value.some(({ entries }) => entries.some(({ isDismissed }) => !isDismissed)))

// Once it was there it stays, also without any suggestions: otherwise everything below would jump
const isShown = ref(false)
watch(() => groups.value.length > 0 || props.heldCount > 0 || props.hasRest || props.aiState === 'working', (is) => { if (is) isShown.value = true }, { immediate: true })

const meaningOf = keepMeanings(() => props.readWords())

/** What was said there. After a reload the document has to be read first, then it comes a moment later. */
const words = computed(() => {
    if (!editing.value) return {}
    const passages = props.readWords()
    return { quote: quoteFor(editing.value.note, passages), speaker: speakerFor(editing.value.note, passages) }
})

const problem = computed(() => ({
    failed: t('scribe', 'The AI did not answer.'),
    unreadable: props.inApp ? t('scribe', 'The text of this transcript could not be read.') : t('scribe', 'The transcript of this call could not be opened.'),
}[props.aiState]))

/** The button that had the focus is gone */
async function stayHere() {
    if (!root.value?.contains(document.activeElement)) return
    await nextTick()
    if (!root.value.contains(document.activeElement)) focusOn(root.value)
}
watch([() => props.aiState, () => props.hasRest], stayHere)

async function take(suggestion) {
    hasFailed.value = false
    dismissed.value = null
    leaving.value = [...leaving.value, suggestion.id]
    stayHere()
    const isDone = await props.accept(suggestion)
    leaving.value = leaving.value.filter(other => other !== suggestion.id)
    if (!isDone) hasFailed.value = true
}

function leaveAsIs(suggestion) {
    props.later.leave(suggestion)
    goOnAt(suggestion)
}
async function goOnAt({ id }) {
    await nextTick()
    focusOn(root.value.querySelector(`[data-key="${id}"] .note__actions button`))
}

/** They stand where the line was, behind everything else */
async function showMore() {
    dismissed.value = null
    const ids = props.showHeld()
    await nextTick()
    const card = [...root.value.querySelectorAll('.note--suggested')].find(({ dataset }) => ids.includes(dataset.key))
    focusOn(card?.querySelector('.note__actions button') ?? root.value)
}

const plain = { escape: false, sanitize: false }
const dismissedText = computed(() => t('scribe', 'Dismissed: {note}', { note: lineOf(dismissed.value.list[0]) }, undefined, plain))
async function drop(suggestion) {
    hasFailed.value = false
    const card = root.value.querySelector(`[data-key="${suggestion.id}"]`)
    const hadFocus = root.value.contains(document.activeElement)
    dismissed.value = { list: [suggestion], place: placeOf(suggestion), height: card?.offsetHeight ?? 0 }
    announcement.value = dismissedText.value
    props.dismiss(suggestion)
    await nextTick()
    // On to the next one, the way back stands right in front of it
    const buttons = [...root.value.querySelectorAll('.note--suggested .note__actions, .suggestions__dismissed')]
    const at = buttons.findIndex(({ classList }) => classList.contains('suggestions__dismissed'))
    if (hadFocus) focusOn((buttons[at + 1] ?? buttons[at])?.querySelector('button'))
}
async function bringBack() {
    const { list } = dismissed.value
    hasFailed.value = false
    dismissed.value = null
    announcement.value = ''
    await props.undismiss(...list)
    await nextTick()
    focusOn(root.value.querySelector(`[data-key="${list[0].id}"] .note__actions button`) ?? root.value)
}

// Often they only repeat what stands in the overview already. Not what is on its way into the document, or in the open form.
const isAskingForAll = ref(false)
const untouched = computed(() => open.value.filter(({ id: other }) => other !== editing.value?.suggestion.id))
const allText = computed(() => t('scribe', 'Dismiss all {count} suggestions?', { count: untouched.value.length }))
function askForAll(is) {
    isAskingForAll.value = is
    announcement.value = is ? allText.value : ''
    stayHere()
}
function dropAll() {
    isAskingForAll.value = false
    hasFailed.value = false
    dismissed.value = { list: untouched.value, isAll: true }
    props.dismiss(...untouched.value)
    announcement.value = [emptyText.value, props.heldCount && heldText(props.heldCount)].filter(Boolean).join(' ')
    stayHere()
}

/** @param {object} change what was settled later: then the form begins with that */
function edit(suggestion, change = null) {
    if (isSaving.value) return
    hasFailed.value = false
    dismissed.value = null
    editing.value = { suggestion, note: change ? versionOf(suggestion, change) : suggestion, place: placeOf(suggestion), change }
    emit('edit')
}

function close() {
    if (editing.value?.unsaved) emit('update:unsaved', null)
    editing.value = null
    stayHere()
}

function cancel() {
    if (!isSaving.value) close()
}

/** What was typed and is not saved */
const typed = shallowRef(null)
watch(editing, () => { typed.value = null }, { flush: 'sync' })
const follow = (note) => {
    typed.value = note
    if (editing.value?.unsaved) emit('update:unsaved', note && { note, original: null, suggestion: editing.value.suggestion, ...(editing.value.change && { change: editing.value.change }) })
}

/** The form stays until it has worked, so that nothing typed gets lost */
async function save(changed) {
    if (isSaving.value) return
    isSaving.value = true
    hasFailed.value = !await props.accept(editing.value.suggestion, changed)
    isSaving.value = false
    if (!hasFailed.value) close()
}

const isBusyElsewhere = isWritingElsewhere()

const announcement = ref('')
let known = [] // IDs of those that were there before
let knownHeld = 0
let isSkipped = false
const hasRead = ref(false)
const hadSome = ref(false)
watch(() => groups.value.length, (count) => { hadSome.value ||= count > 0 }, { immediate: true })
/** "Not any more" sounds as if there had been some */
const emptyText = computed(() => props.heldCount ? t('scribe', 'What stands below is still open.')
    : hadSome.value ? t('scribe', 'There are no open suggestions any more.')
    : hasRead.value ? t('scribe', 'The AI has found nothing else.') : t('scribe', 'No open suggestions'))
watch(() => props.aiState, (now, before) => {
    if (now === 'working') {
        known = props.suggestions.map(suggestion => suggestion.id)
        knownHeld = props.heldCount
    } else if (before === 'working' && now !== 'failed') {
        const count = props.suggestions.filter(suggestion => !known.includes(suggestion.id)).length
        hasRead.value = !isSkipped
        announcement.value = count ? t('scribe', 'New suggestions: {count}', { count }) : props.heldCount > knownHeld ? heldText(props.heldCount) : hasRead.value ? t('scribe', 'The AI has found nothing else.') : ''
    }
}, { immediate: true })
function skip() {
    isSkipped = true
    emit('skip')
}

defineExpose({
    isShown,
    isEditing: computed(() => editing.value !== null),
    /** See NotesView */
    unsaved: () => typed.value && { note: typed.value, original: null, suggestion: editing.value.suggestion },
    count: computed(() => open.value.length),
    /** Somebody comes from the overview above */
    show() {
        root.value.scrollIntoView?.({ block: 'start' })
        root.value.focus({ preventScroll: true })
    },
})
</script>

<style scoped>
.suggestions {
    align-self: stretch;
    margin-block: 12px 8px;
}
.suggestions:focus-visible {
    /* Only with the keyboard: whoever has no mouse has to see where they are */
    outline: 2px solid var(--color-main-text);
    outline-offset: 4px;
    border-radius: var(--border-radius-element, 8px);
}
.suggestions h4,
.suggestions h5 {
    margin: 0;
    font-size: 1em;
    font-weight: 600;
}
.suggestions h5 {
    color: var(--color-text-maxcontrast);
    font-size: .9em;
}
.suggestions section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 12px;
}
.suggestions__ask {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    margin-block: 4px 8px;
    padding: 8px 12px;
    border: 2px solid var(--color-primary-element);
    border-radius: var(--border-radius-element, 8px);
}
.suggestions__ask strong {
    flex-basis: 100%;
}
.suggestions__hint {
    margin: 0 0 8px;
    color: var(--color-text-maxcontrast);
}
.suggestions section .suggestions__hint {
    margin: 0;
}
.suggestions section .suggestions__dismissed {
    align-content: center;
    padding: 10px 12px;
}
/* As in PleaseCheck. Without its button: what can be done about it stands right below. */
.suggestions__check {
    flex-basis: 100%;
    margin-block: 6px 0;
    padding: 3px 8px;
    border-inline-start: 3px solid var(--color-element-warning, var(--color-warning));
    background: var(--color-background-dark);
}
.suggestions__quote {
    display: block;
    color: var(--color-text-maxcontrast);
    font-size: var(--font-size-small, 13px);
}
.suggestions__hint > button:not(.button-vue) {
    display: inline;
    min-height: 0;
    margin: 0;
    padding: 2px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--color-main-text);
    font: inherit;
    text-decoration: underline;
}
.suggestions__hint > button:not(.button-vue):focus-visible {
    outline: 2px solid var(--color-main-text);
}
</style>
