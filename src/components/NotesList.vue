<template>
    <div ref="root" class="notes-list">
        <h4>{{ t('scribe', 'Overview') }}</h4>
        <p ref="message" role="status" tabindex="-1">{{ messageText }}</p>
        <OthersWriting v-if="!editing && others" :others="others" />
        <!-- They stand below, out of sight if there are many entries -->
        <p v-if="openCount !== null" class="notes-list__jump">
            <button type="button" @click="$emit('review')">{{ openCount ? t('scribe', 'Suggestions of the AI ({count})', { count: openCount }) : t('scribe', 'Suggestions of the AI') }}</button>
        </p>
        <section v-for="group in groups" :key="group.kind">
            <h5>{{ kindTitle(group.kind) }}</h5>
            <ul>
                <li v-for="{ key, note, isRemoved } in group.rows" :key="key" :data-key="key" tabindex="-1">
                    <div v-if="key === editing?.key" class="notes-list__form">
                        <p v-if="editing.unsaved" class="notes-list__hint">{{ t('scribe', 'You were just writing this. It is not saved yet.') }}</p>
                        <NoteCard
                            is-editing
                            :is-suggestion="editing.isNew"
                            :takes-focus="!editing.unsaved || !isBusyElsewhere"
                            :note="editing.unsaved ?? note"
                            :starts-at="editing.unsaved ? props.unsaved?.field : undefined"
                            :people="people"
                            :day="day"
                            :is-saving="isSaving"
                            :twin="twin"
                            :others="others"
                            @typing="follow"
                            @save="save"
                            @remove="save(null)"
                            @cancel="cancel" />
                        <NcNoteCard v-if="hasAmendFailed" type="error" role="alert">{{ t('scribe', 'This did not work just now. Nothing was changed.') }}</NcNoteCard>
                    </div>
                    <!-- Where it stood, so that nothing moves away from under the mouse -->
                    <template v-else-if="isRemoved">
                        <span class="notes-list__text notes-list__hint">{{ removedText }}</span>
                        <NcButton variant="tertiary" :aria-busy="removed.isComingBack" @click="bringBack">{{ t('scribe', 'Undo') }}</NcButton>
                        <NcNoteCard v-if="removed.hasFailed" type="error" role="alert">{{ t('scribe', 'This did not work just now. Nothing was changed.') }}</NcNoteCard>
                    </template>
                    <template v-else>
                        <span class="notes-list__text">
                            {{ note.person && `${note.person}: ` }}{{ note.text }}
                            <ForYou :person="note.person" />
                            {{ ' ' }}<span v-if="stateOf(note) === 'outdated'" class="notes-list__hint">· {{ t('scribe', 'older version in the chat') }}</span>
                        </span>
                        <InChat
                            is-short
                            :name="note.text"
                            :is-in-chat="stateOf(note) === 'sent'"
                            :is-posting="stateOf(note) === 'posting'"
                            @post="$emit('post', [note])" />
                        <NcButton
                            variant="tertiary"
                            :disabled="isSaving || Boolean(typed) || Boolean(editing?.unsaved) || stateOf(note) === 'posting'"
                            :aria-label="t('scribe', 'Change: {note}', { note: note.text }, undefined, plain)"
                            :title="t('scribe', 'Change')"
                            @click="edit(key, note)">
                            <template #icon><PencilIcon :size="18" /></template>
                        </NcButton>
                    </template>
                </li>
            </ul>
        </section>
        <NcNoteCard v-if="hasFailed" type="error" role="alert">{{ t('scribe', 'The message could not be sent.') }}</NcNoteCard>
        <!-- Not while somebody corrects a note: the old words would go out. And not disabled while it is on its way: that would take the focus away. -->
        <NcButton v-if="missing.length && !editing" :aria-busy="isAllUnderWay" :title="missing.length > 1 ? t('scribe', 'In a single message') : undefined" @click="postAll">
            <template #icon>
                <NcLoadingIcon v-if="isAllUnderWay" :size="18" />
                <PostIcon v-else :size="18" />
            </template>
            {{ missing.length > 1 ? t('scribe', 'Post all in the chat ({count})', { count: missing.length }) : t('scribe', 'Post in the chat ({count})', { count: 1 }) }}
        </NcButton>
        <!-- In the place of the button. Whoever has pressed it is still here, not at the beginning of the list. -->
        <p v-else-if="hasPostedAll && notes.length && !missing.length && !editing" ref="allPosted" class="notes-list__posted" tabindex="-1">{{ messageText }}</p>
        <KindButtons v-if="!editing" class="notes-list__add" :label="t('scribe', 'Is something missing?')" @choose="add" />
        <p class="hidden-visually" role="status">{{ announcement }}</p>
    </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcLoadingIcon, NcNoteCard } from '@nextcloud/vue'
import PostIcon from 'vue-material-design-icons/MessageArrowRightOutline.vue'
import PencilIcon from 'vue-material-design-icons/PencilOutline.vue'
import ForYou from './ForYou.vue'
import InChat from './InChat.vue'
import KindButtons from './KindButtons.vue'
import NoteCard from './NoteCard.vue'
import OthersWriting from './OthersWriting.vue'
import { useSteadyFocus } from '../composables/useSteadyFocus.js'
import { allPostedText } from '../utils/chatSummary.js'
import { focusOn, isWritingElsewhere } from '../utils/focus.js'
import { KINDS, kindTitle } from '../utils/noteKinds.js'
import { findTwin, keepRows, lineOf, similarity } from '../utils/notes.js'

/** The overview after the end of a transcript: everything that was written down, and what of it is in the chat */
const props = defineProps({
    /** All accepted notes */
    notes: { type: Array, required: true },
    /** (note) => 'sent' | 'outdated' | null, see useLiveNotes() */
    chatState: { type: Function, required: true },
    /** (note) => boolean, see usePostNotes() */
    isUnderWay: { type: Function, required: true },
    /** (note, changed) => Promise<boolean>, see useCallSession() */
    amend: { type: Function, required: true },
    hasFailed: { type: Boolean, default: false },
    /** Everybody in the call or in the conversation, see listPeople() in talkCall.js */
    people: { type: Array, default: () => [] },
    /** When the call took place */
    day: { type: Date, default: null },
    /** What somebody was still typing when the call ended: { note, original }, see NotesView. null once it is saved or thrown away. */
    unsaved: { type: Object, default: null },
    /** How many suggestions nobody has looked at, see OpenSuggestions. null: there is no such block */
    openCount: { type: Number, default: null },
    /** Who else has a form open right now, see createWhoWrites(). null: nobody else works on it */
    others: { type: Array, default: null },
    /** What somebody else has removed last, see useLiveNotes() */
    lost: { type: Object, default: null },
})
/**
 * post: with a list of notes, or without for all that are not in the chat yet.
 * edit: a form was opened.
 * review: go to the suggestions of the AI.
 * writing: what the open form is about, null once it is closed, see createWhoWrites().
 */
const emit = defineEmits(['post', 'edit', 'review', 'writing', 'update:unsaved'])
const plain = { escape: false, sanitize: false }

/**
 * { key, note, unsaved, isNew, changed }: the note as it was when its form opened, what somebody has typed
 * before that, whether it has never been saved, and what is being saved
 */
const editing = shallowRef(null)
/** The row of what somebody was still typing. It keeps this key when it is saved. */
const UNSAVED = -1

/** All notes, see keepRows() */
const rows = shallowRef([])
let count = 0
const newKey = () => ++count
let hasEntries = false // now or before
/** { key, note, isFromOthers, isComingBack, hasFailed }: what was removed last. It can be brought back, where it stood. */
const removed = shallowRef(null)
/** Whoever has done it: maybe the same person, in the document */
const removedText = computed(() => removed.value?.isFromOthers
    ? t('scribe', 'Has just been removed: {note}', { note: lineOf(removed.value.note) }, undefined, plain)
    : removed.value && t('scribe', 'Removed: {note}', { note: lineOf(removed.value.note) }, undefined, plain))
const announcement = ref('')
watch(() => props.notes, (notes) => {
    const before = rows.value
    const now = keepRows(before, notes, newKey)
    // What was typed here keeps the row. If somebody else was faster, their version stays as well, in a new one.
    const { key: ownKey, changed } = editing.value ?? (removed.value ? { key: removed.value.key, changed: removed.value.note } : {})
    const typed = changed && now.find(({ note }) => similarity(note, changed) === 2)
    rows.value = !typed ? now : now.map(row => row === typed ? { ...row, key: ownKey } : row.key === ownKey ? { ...row, key: newKey() } : row)
    if (typed && ownKey === removed.value?.key) {
        removed.value = null
        announcement.value = ''
    }
    const gone = props.lost && before.find(({ key, note }) => similarity(note, props.lost) === 2 && !rows.value.some(row => row.key === key))
    // Whoever has just removed something may need the way back
    if (gone && (!removed.value || removed.value.isFromOthers)) {
        removed.value = { ...gone, isFromOthers: true }
        announcement.value = removedText.value
    }
    hasEntries ||= notes.length > 0
}, { immediate: true })

// The call may have ended while somebody was typing. After that they may have gone on in the chat.
const isBusyElsewhere = isWritingElsewhere()
const original = props.unsaved?.original ?? null
const typed = shallowRef(null)
function follow(note, about) {
    typed.value = note
    emit('writing', about)
    if (editing.value?.unsaved) emit('update:unsaved', note && { note, original })
}
/** Somebody else may have written it down already */
const twin = computed(() => editing.value?.isNew && typed.value?.text ? findTwin(typed.value, props.notes) : null)
watch(() => editing.value?.key, () => {
    typed.value = null
    // Maybe only half a name was typed before the end, and nobody shall read that
    const { unsaved, note } = editing.value ?? {}
    emit('writing', unsaved ? { kind: unsaved.kind, person: '' } : note ?? null)
}, { flush: 'sync' })
onBeforeUnmount(() => emit('writing', null))
if (props.unsaved) {
    const { note } = props.unsaved
    const row = original && rows.value.find(row => similarity(row.note, original) === 2)
    editing.value = { key: row?.key ?? UNSAVED, note: row?.note ?? note, unsaved: note, isNew: !row }
    const stop = watch(editing, () => {
        if (editing.value) return
        stop()
        emit('update:unsaved', null)
    })
}
const groups = computed(() => {
    let shown = rows.value
    const putIn = (row) => {
        const next = row.note.at === null ? -1 : shown.findIndex(({ note }) => note.kind === row.note.kind && note.at > row.note.at)
        shown = shown.toSpliced(next < 0 ? shown.length : next, 0, row)
    }
    // Whoever has a form open for it sees that
    if (removed.value && removed.value.key !== editing.value?.key) putIn({ key: removed.value.key, note: removed.value.note, isRemoved: true })
    // Somebody else may have removed the note, or put it under another heading. Its form stays where it is, with what is typed there.
    const { key, note } = editing.value ?? {}
    if (key && shown.find(row => row.key === key)?.note.kind !== note.kind) {
        shown = shown.filter(row => row.key !== key)
        putIn({ key, note })
    }
    return KINDS
        .map(kind => ({ kind, rows: shown.filter(({ note }) => note.kind === kind) }))
        .filter(group => group.rows.length)
})

const stateOf = (note) => props.isUnderWay(note) ? 'posting' : props.chatState(note)
const missing = computed(() => props.notes.filter(note => [null, 'posting'].includes(stateOf(note))))
const hasPostedAll = ref(false)
const allPosted = ref(null)
function postAll() {
    hasPostedAll.value = true
    emit('post')
}
const isAllUnderWay = computed(() => missing.value.every(note => props.isUnderWay(note)))
const messageText = computed(() => {
    if (missing.value.length > 1) return t('scribe', 'Some entries are not in the chat yet.')
    if (missing.value.length) return t('scribe', 'One entry is not in the chat yet.')
    if (props.notes.length) return allPostedText(props.notes, props.chatState)
    return hasEntries ? t('scribe', 'All entries were removed.') : t('scribe', 'Nothing has been written down.')
})

// Correct or remove a note, or add one
const isSaving = ref(false)
const hasAmendFailed = ref(false)

function edit(key, note) {
    removed.value = null
    editing.value = { key, note }
    hasAmendFailed.value = false
    emit('edit')
}

/** Something nobody has written down during the call */
function add(kind) {
    announcement.value = ''
    edit(newKey(), { kind, text: '', person: '', at: null })
    editing.value = { ...editing.value, isNew: true, isAdded: true }
}
/** The form goes. After something new, whoever works without a mouse is back at the button: maybe there is more. */
async function closeForm() {
    const { note, isAdded } = editing.value
    // Saving takes a moment, and some have gone on already
    const focused = document.activeElement
    const isHere = focused === document.body || focused.closest('.note--open')
    editing.value = null
    if (!isAdded || !isHere) return
    await nextTick()
    focusOn(root.value.querySelector(`[data-capture="${note.kind}"]`))
}

function cancel() {
    if (isSaving.value) return
    closeForm()
}

/** The form stays until it has worked, so that nothing typed gets lost. @param {object|null} changed null: remove it */
async function save(changed) {
    if (isSaving.value) return
    const { key, note } = editing.value
    editing.value = { ...editing.value, changed }
    isSaving.value = true
    hasAmendFailed.value = !await props.amend(note, changed)
    isSaving.value = false
    if (hasAmendFailed.value) return
    removed.value = changed ? null : { key, note }
    if (changed) announcement.value = t('scribe', 'Written down: {note}', { note: lineOf(changed) }, undefined, plain)
    closeForm()
}

async function bringBack() {
    const own = removed.value
    if (own.isComingBack) return
    removed.value = { ...own, isComingBack: true, hasFailed: false }
    const hasWorked = await props.amend(null, own.note)
    // Another one may have been removed meanwhile
    if (removed.value?.key === own.key) removed.value = hasWorked ? null : { ...own, hasFailed: true }
}

// Buttons go once their note is in the chat, and so does the form. That would send keyboard users back to the top of Talk.
// A note may also have moved under another heading.
const root = ref(null)
const message = ref(null)
useSteadyFocus(root)
watch([rows, missing, editing, removed], async () => {
    const focused = document.activeElement
    if (!root.value?.contains(focused)) return
    const listRows = () => [...root.value?.querySelectorAll('li') ?? []]
    const place = listRows().indexOf(focused.closest('li'))
    const key = focused.closest('li')?.dataset.key
    await nextTick()
    if (focused.isConnected || root.value?.contains(document.activeElement)) return
    // … or to whatever has taken its place. Not to the beginning: people lost their place there.
    const now = listRows()
    const next = now.find(row => row.dataset.key === key) ?? (place >= 0 ? now[place] ?? now.at(-1) : null)
    focusOn(next ?? allPosted.value ?? message.value)
})
</script>

<style scoped>
.notes-list {
    align-self: stretch;
    margin-block: 12px 8px;
}
.notes-list p {
    margin: 0 0 8px;
}
/* As high as the button, so that nothing moves */
.notes-list__posted {
    min-height: var(--default-clickable-area, 34px);
    align-content: center;
    color: var(--color-text-maxcontrast);
}
.notes-list p:focus-visible,
.notes-list li:focus-visible {
    /* Only with the keyboard: whoever has no mouse has to see where they are */
    outline: 2px solid var(--color-main-text);
    outline-offset: 2px;
    border-radius: var(--border-radius-element, 8px);
}
.notes-list__jump button {
    min-height: 24px;
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-main-text);
    font-weight: normal;
    text-decoration: underline;
}
.notes-list__jump button:focus-visible {
    outline: 2px solid var(--color-main-text);
}
.notes-list__add {
    margin-top: 12px;
}
.notes-list section {
    margin-bottom: 8px;
}
.notes-list h4,
.notes-list h5 {
    margin: 0;
    font-size: 1em;
    font-weight: 600;
}
.notes-list h5 {
    color: var(--color-text-maxcontrast);
    font-size: .9em;
}
/* As high with the button as without it */
.notes-list li {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--default-clickable-area, 34px);
}
.notes-list li + li {
    margin-top: 4px;
}
.notes-list__text,
.notes-list__form {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
}
.notes-list__form {
    margin-block: 4px;
}
.notes-list__hint {
    color: var(--color-text-maxcontrast);
    font-size: .9em;
}
</style>
