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
            <template v-else-if="!groups.length">{{ emptyText }}</template>
            <template v-else>
                {{ isShared ? t('scribe', 'Those who work on it see them too.') : t('scribe', 'Others only see what you accept.') }}
                <button v-if="untouched.length > 1" type="button" @click="askForAll(true)">{{ t('scribe', 'Dismiss all') }}</button>
            </template>
        </p>
        <section v-for="{ kind, entries } in groups" :key="kind">
            <h5>{{ kindTitle(kind) }}</h5>
            <template v-for="entry in entries" :key="entry.key">
                <p v-if="entry.isEditing && editing.unsaved" class="suggestions__hint">{{ t('scribe', 'You were just writing this. It is not saved yet.') }}</p>
                <NoteCard
                    is-suggestion
                    :can-show-place="false"
                    :can-edit="!editing?.unsaved"
                    :note="entry.note"
                    :is-editing="entry.isEditing"
                    :is-saving="entry.isEditing && isSaving"
                    :takes-focus="!editing?.unsaved || !isBusyElsewhere"
                    :people="people"
                    :day="day"
                    :quote="entry.isEditing ? words.quote : ''"
                    :speaker="entry.isEditing ? words.speaker : ''"
                    :settled-as="entry.isEditing && !isSaving ? settledAs(entry.suggestion) : null"
                    @accept="take(entry.suggestion)"
                    @dismiss="drop(entry.suggestion)"
                    @edit="edit(entry.suggestion)"
                    @typing="follow"
                    @save="save"
                    @cancel="cancel" />
            </template>
        </section>
        <NcNoteCard v-if="hasFailed" type="error" role="alert">{{ t('scribe', 'This did not work just now. Nothing was changed.') }}</NcNoteCard>
    </section>
</template>

<script setup>
import { computed, nextTick, ref, shallowRef, useId, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcNoteCard } from '@nextcloud/vue'
import NoteCard from './NoteCard.vue'
import { useSteadyFocus } from '../composables/useSteadyFocus.js'
import { isWritingElsewhere } from '../utils/focus.js'
import { KINDS, kindTitle } from '../utils/noteKinds.js'
import { quoteFor, speakerFor } from '../utils/notes.js'

/**
 * After the end of a call: what the AI has suggested and nobody has looked at. It stands below the overview, so
 * nobody takes it for a part of it, and nothing moves up there when the AI finds something more.
 */
const props = defineProps({
    suggestions: { type: Array, required: true },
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
    /** What somebody was still typing when the call ended: { note, suggestion }, see NotesView. null once it is saved or thrown away. */
    unsaved: { type: Object, default: null },
})
/**
 * edit: a form was opened.
 * read: let the AI read what was said last; skip: do not wait for it.
 */
const emit = defineEmits(['edit', 'read', 'skip', 'update:unsaved'])

const id = useId()
const root = ref(null)
useSteadyFocus(root)
const isSaving = ref(false)
const hasFailed = ref(false)
/** Accepted, and on their way into the document. The document needs a second, nobody has to wait for that. */
const leaving = ref([])

const open = computed(() => props.suggestions.filter(suggestion => !leaving.value.includes(suggestion.id)).sort((a, b) => a.at - b.at))
/** Where it stands, or would stand */
function placeOf({ id, at }) {
    const place = open.value.findIndex(suggestion => suggestion.id === id)
    return place >= 0 ? place : open.value.filter(suggestion => suggestion.at <= at).length
}
/** { suggestion, note, unsaved, place }: with the words the form begins with, whether they come from the end of the call, and where it was opened */
const editing = shallowRef(props.unsaved && { suggestion: props.unsaved.suggestion, note: props.unsaved.note, unsaved: true, place: placeOf(props.unsaved.suggestion) })
const groups = computed(() => {
    const { suggestion: edited, place } = editing.value ?? {}
    // The AI may have found other words meanwhile, or somebody else has taken it. The form stays, with what is typed there.
    const list = open.value.map(suggestion => suggestion.id === edited?.id ? edited : suggestion)
    if (edited && !list.includes(edited)) list.splice(place, 0, edited)
    const entries = list.map((suggestion) => {
        const isEditing = suggestion === edited
        // The form reads its note only once, so everyone needs its own
        return { suggestion, isEditing, note: isEditing ? editing.value.note : suggestion, key: isEditing ? `form ${suggestion.id}` : suggestion.id }
    })
    return KINDS
        .map(kind => ({ kind, entries: entries.filter(({ suggestion }) => suggestion.kind === kind) }))
        .filter(group => group.entries.length)
})

// Once it was there it stays, also without any suggestions: otherwise everything below would jump
const isShown = ref(false)
watch(() => groups.value.length > 0 || props.hasRest || props.aiState === 'working', (is) => { if (is) isShown.value = true }, { immediate: true })

/** What was said there. After a reload the document has to be read first, then it comes a moment later. */
const words = computed(() => {
    if (!editing.value) return {}
    const passages = props.readWords()
    return { quote: quoteFor(editing.value.note, passages), speaker: speakerFor(editing.value.note, passages) }
})

const problem = computed(() => ({
    failed: t('scribe', 'The AI did not answer.'),
    unreadable: t('scribe', 'The transcript of this call could not be opened.'),
}[props.aiState]))

/** The button that had the focus is gone */
async function stayHere() {
    if (!root.value?.contains(document.activeElement)) return
    await nextTick()
    if (!root.value.contains(document.activeElement)) root.value.focus({ preventScroll: true })
}
watch([() => props.aiState, () => props.hasRest], stayHere)

async function take(suggestion) {
    hasFailed.value = false
    leaving.value = [...leaving.value, suggestion.id]
    stayHere()
    const isDone = await props.accept(suggestion)
    leaving.value = leaving.value.filter(other => other !== suggestion.id)
    if (!isDone) hasFailed.value = true
}

function drop(suggestion) {
    hasFailed.value = false
    props.dismiss(suggestion)
    stayHere()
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
    props.dismiss(...untouched.value)
    announcement.value = t('scribe', 'There are no open suggestions any more.')
    stayHere()
}

function edit(suggestion) {
    if (isSaving.value) return
    hasFailed.value = false
    editing.value = { suggestion, note: suggestion, place: placeOf(suggestion) }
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

const follow = (note) => { if (editing.value?.unsaved) emit('update:unsaved', note && { note, original: null, suggestion: editing.value.suggestion }) }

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
let isSkipped = false
const hasRead = ref(false)
const hadSome = ref(false)
watch(() => groups.value.length, (count) => { hadSome.value ||= count > 0 }, { immediate: true })
/** "Not any more" sounds as if there had been some */
const emptyText = computed(() => hadSome.value ? t('scribe', 'There are no open suggestions any more.')
    : hasRead.value ? t('scribe', 'The AI has found nothing else.') : t('scribe', 'No open suggestions'))
watch(() => props.aiState, (now, before) => {
    if (now === 'working') known = props.suggestions.map(suggestion => suggestion.id)
    else if (before === 'working' && now !== 'failed') {
        const count = props.suggestions.filter(suggestion => !known.includes(suggestion.id)).length
        hasRead.value = !isSkipped
        announcement.value = count ? t('scribe', 'New suggestions: {count}', { count }) : hasRead.value ? t('scribe', 'The AI has found nothing else.') : ''
    }
}, { immediate: true })
function skip() {
    isSkipped = true
    emit('skip')
}

defineExpose({
    isShown,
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
.suggestions__hint button {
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
.suggestions__hint button:focus-visible {
    outline: 2px solid var(--color-main-text);
}
</style>
