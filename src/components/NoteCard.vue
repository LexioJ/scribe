<template>
    <form v-if="isEditing" class="note note--open" :class="{ 'note--has-choice': alternatives.length }" :aria-busy="isSaving" @submit.prevent="submit" @keydown.esc.stop="$emit('cancel')">
        <ChoiceBar v-model="kind" class="note__kind" :label="t('scribe', 'Kind of entry')" :choices="KINDS.map(id => ({ id, label: kindName(id) }))" :is-readonly="isSaving" />
        <PersonField v-if="isTask" v-model="person" :label="t('scribe', 'Who')" :people="people" :is-readonly="isSaving" />
        <!-- Right below its kind, so only a task needs to show it again -->
        <label :for="`${id}-text`" :class="{ 'hidden-visually': !isTask }">{{ kindName(kind) }}</label>
        <!-- The cursor begins here, and the person stands in front of it -->
        <span v-if="isTask" :id="`${id}-who`" class="hidden-visually">{{ person ? t('scribe', 'Who: {name}', { name: person }, undefined, plain) : t('scribe', 'Who: nobody so far') }}</span>
        <textarea :id="`${id}-text`" ref="field" :aria-describedby="isTask ? `${id}-who ${id}-news` : `${id}-news`" v-model="text" rows="3" maxlength="500" :readonly="isSaving" aria-keyshortcuts="Enter" @keydown.enter.exact.prevent="submit" />
        <template v-if="isTask">
            <label :for="`${id}-due`">{{ t('scribe', 'By when (optional)') }}</label>
            <input :id="`${id}-due`" v-model="due" type="date" :readonly="isSaving">
        </template>
        <div class="note__actions">
            <NcButton type="submit" variant="primary" :disabled="!text.trim()">
                <!-- Only what the AI has suggested has an id -->
                {{ note.id === undefined ? t('scribe', 'Save') : t('scribe', 'Accept') }}
            </NcButton>
            <NcButton variant="tertiary" @click="$emit('cancel')">{{ t('scribe', 'Cancel') }}</NcButton>
            <NcButton v-if="!isSuggestion" variant="tertiary" @click="$emit('remove')">{{ t('scribe', 'Remove') }}</NcButton>
            <!-- Its place is always there if others work on it as well: the buttons do not move, and nobody has to scroll to see it. A screen reader tells it in any case. -->
            <p :id="`${id}-news`" :class="others || isSaving ? 'note__news' : 'hidden-visually'" role="status">{{ news }}</p>
        </div>
        <!-- Below the buttons, so that they stay where they are -->
        <p v-if="settledAs === 'accepted' || (settledAs && !others)" class="note__quote note__hint">
            {{ others ? '' : news }}
            {{ settledAs === 'accepted' ? t('scribe', 'If you accept yours, it takes the place of theirs.') : '' }}
        </p>
        <p v-else-if="twin && !settledAs" class="note__quote note__hint">
            {{ twinText }}
            <button type="button" class="note__leave" @click="$emit('cancel')">{{ t('scribe', 'Discard mine') }}</button>
        </p>
        <!-- It changes with what somebody types -->
        <p v-if="quote || wasCatchingUp" class="note__quote">
            <template v-if="quote">{{ quoteParts[0] }}<button v-if="canShowPlace" type="button" class="note__time" :title="t('scribe', 'Show what was said')" @click="$emit('goto', saidAt ?? note.at)">{{ shortTime(saidAt ?? note.at) }}</button><template v-else>{{ shortTime(saidAt ?? note.at) }}</template>{{ quoteParts[1] }}</template>
            <!-- Otherwise it seems to change by itself a moment later -->
            <!-- Its room stays: what stands below must not move while somebody is about to click it -->
            {{ ' ' }}<span v-if="wasCatchingUp" :style="{ visibility: isCatchingUp ? undefined : 'hidden' }">{{ t('scribe', 'The text is just being finished …') }}</span>
        </p>
        <div v-if="alternatives.length" class="note__others" role="group" :aria-labelledby="`${id}-others`">
            <p :id="`${id}-others`" class="note__quote">{{ t('scribe', 'Or something else that was just said:') }}</p>
            <button v-for="sentence in alternatives" :key="`${sentence.at} ${sentence.text}`" type="button" @click="$emit('choose', sentence)">
                <span>{{ sentence.by }}: {{ sentence.text }}</span>
            </button>
        </div>
    </form>

    <div v-else class="note" :class="isSuggestion ? 'note--suggested' : 'note--accepted'">
        <SuggestionIcon v-if="isSuggestion" class="note__icon" :size="18" :title="t('scribe', 'Suggestion of the AI')" />
        <p class="note__text">
            {{ note.person && `${note.person}: ` }}{{ note.text }}
            <template v-if="note.at !== null">
                <button v-if="canShowPlace" type="button" class="note__time" :title="t('scribe', 'Show what was said')" @click="$emit('goto', note.at)">{{ shortTime(note.at) }}</button>
                <span v-else class="note__time note__time--plain">{{ shortTime(note.at) }}</span>
            </template>
            {{ ' ' }}<ForYou :person="note.person" />
            {{ ' ' }}<span v-if="chatState === 'outdated'" class="note__sent">· {{ t('scribe', 'older version in the chat') }}</span>
        </p>
        <div v-if="isSuggestion" class="note__actions">
            <!-- Screen readers list buttons without what stands around them -->
            <NcButton variant="secondary" :aria-label="t('scribe', 'Accept: {note}', { note: note.text }, undefined, plain)" @click="$emit('accept')">{{ t('scribe', 'Accept') }}</NcButton>
            <NcButton variant="tertiary" :aria-label="t('scribe', 'Change: {note}', { note: note.text }, undefined, plain)" :disabled="!canEdit" data-edit @click="$emit('edit')">{{ t('scribe', 'Change') }}</NcButton>
            <NcButton variant="tertiary" :aria-label="t('scribe', 'Dismiss: {note}', { note: note.text }, undefined, plain)" @click="$emit('dismiss')">{{ t('scribe', 'Dismiss') }}</NcButton>
        </div>
        <div v-else class="note__tools">
            <!-- The same mark as in the list after the call. A check mark in front of every entry looked like "done". -->
            <InChat is-short variant="tertiary" :is-posting="isPosting" :name="note.text" :is-in-chat="chatState === 'sent'" @post="$emit('post')" />
            <NcButton
                variant="tertiary"
                :aria-label="t('scribe', 'Change: {note}', { note: note.text }, undefined, plain)"
                :title="t('scribe', 'Change')"
                :disabled="!canEdit"
                data-edit
                @click="$emit('edit')">
                <template #icon><PencilIcon :size="18" /></template>
            </NcButton>
        </div>
    </div>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, useId, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import SuggestionIcon from 'vue-material-design-icons/CreationOutline.vue'
import PencilIcon from 'vue-material-design-icons/PencilOutline.vue'
import ChoiceBar from './ChoiceBar.vue'
import ForYou from './ForYou.vue'
import InChat from './InChat.vue'
import PersonField from './PersonField.vue'
import { scrollerOf } from '../talk/keepPlace.js'
import { dateTask } from '../utils/deadline.js'
import { splitDue, withDue } from '../utils/due.js'
import { KINDS, kindName, writingText } from '../utils/noteKinds.js'
import { lineOf, splitPerson } from '../utils/notes.js'
import { shortTime } from '../utils/transcriptDocument.js'
import { nameWeeks } from '../utils/weeks.js'

const props = defineProps({
    note: { type: Object, required: true },
    /** Nobody else sees it yet */
    isSuggestion: { type: Boolean, default: false },
    isEditing: { type: Boolean, default: false },
    /** Somebody writes it down right now; the text is only a proposal */
    isNew: { type: Boolean, default: false },
    /** Not if the form opens by itself while somebody writes elsewhere */
    takesFocus: { type: Boolean, default: true },
    /** What was typed is on its way. The buttons stay as they are, otherwise the focus is lost. */
    isSaving: { type: Boolean, default: false },
    /** Everybody in the call, see listPeople() in talkCall.js */
    people: { type: Array, default: () => [] },
    /** What was said at the place of the note, and who said it */
    quote: { type: String, default: '' },
    /** The sentence was cut off, its end comes in a moment */
    isCatchingUp: { type: Boolean, default: false },
    /** … and when that was, if not at the time of the note */
    saidAt: { type: Number, default: null },
    speaker: { type: String, default: '' },
    /** … and on which day, for "bis Mittwoch" and "nächste Woche" */
    day: { type: Date, default: null },
    /** 'accepted' | 'dismissed' | null: what somebody else has done with this suggestion meanwhile */
    settledAs: { type: String, default: null },
    /** Another note that says the same as what stands in the form, see findTwin() */
    twin: { type: Object, default: null },
    /** Other sentences for a new entry, see listRecent() */
    alternatives: { type: Array, default: () => [] },
    /** Who else is writing something down right now, see createWhoWrites(). null: nobody else works on it */
    others: { type: Array, default: null },
    /** Whether the text is there to show the place. After the end the document is closed. */
    canShowPlace: { type: Boolean, default: true },
    /** Not while another form has something that is not saved yet */
    canEdit: { type: Boolean, default: true },
    /** 'sent' | 'outdated' | null, see useLiveNotes() */
    chatState: { type: String, default: null },
    isPosting: { type: Boolean, default: false },
})
/** typing: the note as it would be saved now, null without any words; and what it is about, also without words: { kind, person } */
const emit = defineEmits(['accept', 'edit', 'dismiss', 'remove', 'cancel', 'save', 'typing', 'choose', 'goto', 'post'])
const plain = { escape: false, sanitize: false }

const id = useId()
const field = ref(null)
const kind = ref(props.note.kind)
const isTask = computed(() => kind.value === 'task')
const text = ref('')
/** Only a task has fields for these two. Everywhere else they are a part of the text. */
const person = ref('')
const due = ref('')
/** The date as it stands there. Somebody else may have written it in another way or language: it stays unless it changes. */
let written = { due: '', words: '' }
/** The text of a task as it stood there before anybody has typed */
let proposed = ''
/** Something that becomes a task is proposed to whoever has said it, but only the first time */
let isProposed = false
let formerPerson = ''
/** The last time the fields changed with the kind: { from, to }. Whoever only takes a look gets back what was there. */
let step = null

// The time is a button in the middle of the sentence
const quoteParts = computed(() => t('scribe', 'Said at {time}: “{quote}”', { quote: props.quote }, undefined, plain).split('{time}'))

const wasCatchingUp = ref(props.isCatchingUp)
watch(() => props.isCatchingUp, () => { wasCatchingUp.value = true })

/** Somebody else who may be writing down the same. Whatever else they do is of no interest until this form is closed. */
const rivalText = computed(() => {
    const own = isTask.value ? tidy(person.value) : ''
    const rivals = (props.others ?? []).filter(other => other.kind === kind.value)
    const rival = rivals.find(other => other.person === own)
    if (rival) return t('scribe', '{name} is probably writing this down as well', { name: rival.by }, undefined, plain)
    // Nobody knows yet for whom it is
    const unsure = rivals.find(other => !other.person || !own)
    return unsure ? writingText(unsure) : ''
})
/** What others have to do with it, in one line */
const twinText = computed(() => props.twin ? `${t('scribe', 'This seems to stand there already:')} ${t('scribe', '“{quote}”', { quote: lineOf(props.twin) }, undefined, plain)}` : '')
const news = computed(() => {
    if (props.isSaving) return t('scribe', 'Saving …')
    if (props.settledAs) return props.settledAs === 'accepted' ? t('scribe', 'Somebody else has just accepted this.') : t('scribe', 'Somebody else has just dismissed this.')
    return twinText.value || rivalText.value
})

// One line in the document and in the chat
const tidy = (value) => value.replace(/\s+/g, ' ').trim()

function fillIn(whole, name) {
    const parts = splitDue(whole)
    setFields({ text: parts.text, person: name, due: parts.due, written: { due: parts.due, words: whole.slice(parts.text.length) } })
}
const getFields = () => ({ text: text.value, person: person.value, due: due.value, written })
function setFields(values) {
    text.value = values.text
    person.value = values.person
    due.value = values.due
    written = values.written
}

/** "bis Mittwoch" goes into the field for the date. One that stands there already stays as it was written. */
const withDeadline = (words) => props.day && !splitDue(words).due ? dateTask(words, props.day) : words

function textWithDate(words) {
    if (!words) return ''
    if (due.value !== written.due) return withDue(words, due.value)
    // Whoever types "bis Freitag" means that, and not the date of the proposal they have just replaced. But maybe it stood there before.
    const typed = withDeadline(words)
    const isTyped = splitDue(typed).due !== splitDue(withDeadline(proposed)).due
    return isTyped && splitDue(typed).due ? typed : words + written.words
}

if (isTask.value) {
    fillIn(props.isNew ? withDeadline(props.note.text) : props.note.text, props.note.person)
    proposed = tidy(text.value)
}
else text.value = props.note.text

const listNames = () => [...new Set([...props.people.map(({ name }) => name), formerPerson].filter(Boolean))]

function openTask() {
    const parts = splitPerson(text.value, listNames())
    fillIn(withDeadline(parts.text), parts.person || (isProposed ? '' : props.speaker))
}

/** Nothing gets lost unnoticed: what has no field any more can be read in the text */
function closeTask() {
    const words = textWithDate(tidy(text.value))
    isProposed = true
    formerPerson = tidy(person.value)
    text.value = words && formerPerson ? `${formerPerson}: ${words}` : words
}

watch(kind, (now, before) => {
    if (![now, before].includes('task')) return
    const from = getFields()
    if (step && ['text', 'person', 'due'].every(name => step.to[name] === from[name])) setFields(step.from)
    else if (now === 'task') openTask()
    else closeTask()
    step = { from, to: getFields() }
})

/** "Nächste Woche" says nothing to whoever reads the minutes later */
const withWeek = (words) => nameWeeks(words, props.day, props.note.text)

function compose() {
    const whole = tidy(text.value)
    if (!whole) return null
    if (!isTask.value) return { ...props.note, kind: kind.value, text: withWeek(whole), person: '' }
    // "Jonas Wolf: Räume buchen", although there is a field for the person
    const typed = whole === proposed ? { text: whole } : splitPerson(whole, listNames())
    return { ...props.note, kind: kind.value, text: withWeek(textWithDate(typed.text)), person: typed.person || tidy(person.value) }
}
watch([kind, text, person, due], () => emit('typing', compose(), { kind: kind.value, person: isTask.value ? tidy(person.value) : '' }))

function submit() {
    const note = compose()
    if (note) emit('save', note)
}

onMounted(async () => {
    if (!props.isEditing || !props.takesFocus) return
    await nextTick()
    field.value.focus({ preventScroll: true })
    // Whoever begins to write replaces the proposal
    field.value.setSelectionRange(props.isNew || props.isSuggestion ? 0 : text.value.length, text.value.length)
    // All of it, not only the line with the cursor: its buttons would cover what somebody types. In a small window begin at its top.
    const { form } = field.value
    form.scrollIntoView?.({ block: form.offsetHeight > scrollerOf(form)?.clientHeight ? 'start' : 'nearest' })
})
</script>

<style scoped>
.note {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 0 8px;
}
.note--suggested,
.note--open {
    padding: 10px 12px;
    border: 1px dashed var(--color-border-maxcontrast);
    border-radius: var(--border-radius-element, 8px);
}
.note--open {
    position: relative;
    flex-direction: column;
    align-items: stretch;
    border: 2px solid var(--color-primary-element);
}
/* These come and go while somebody is about to click one of the sentences: then they stand below them */
.note--has-choice > .note__hint {
    order: 1;
}
/* In a corner, so that nothing moves */
.note__icon {
    flex: none;
    align-self: flex-start;
    margin-top: 2px;
    color: var(--color-text-maxcontrast);
}
.note__text {
    flex: 1 1 0;
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
}
.note__time {
    display: inline;
    min-height: 0;
    margin: 0;
    padding: 0 2px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--color-text-maxcontrast);
    font-size: .9em;
    font-weight: normal;
    text-decoration: underline;
}
.note__time--plain {
    text-decoration: none;
}
.note__others {
    margin-top: 8px;
}
.note__others button {
    display: block;
    width: 100%;
    min-height: 28px;
    margin: 0;
    padding: 4px 6px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: var(--color-main-text);
    font-weight: normal;
    text-align: start;
}
.note__others button:hover,
.note__others button:focus-visible {
    background: var(--color-background-hover);
}
/* Two lines tell which one it is */
.note__others span {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
}
.note__leave {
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
button.note__time:hover,
button.note__time:focus-visible {
    color: var(--color-main-text);
}
button.note__time:focus-visible,
.note__leave:focus-visible,
.note__others button:focus-visible {
    outline: 2px solid var(--color-main-text);
}
.note__tools {
    display: flex;
    flex: none;
    margin-block: -6px;
}
.note__sent {
    color: var(--color-text-maxcontrast);
    font-size: .9em;
}
.note__actions {
    display: flex;
    flex-basis: 100%;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 8px;
}
/* In a small window the form is higher than its place */
.note--open .note__actions {
    position: sticky;
    /* Down to the edge of what scrolls, otherwise a line of text shows below the buttons. Room of its own: it must not cover the line that follows. */
    inset-block-end: calc(-1 * var(--space-below, 0px));
    margin-block: 0;
    padding-block: 8px calc(2px + var(--space-below, 0px));
    background: var(--color-main-background);
}
.note__news {
    flex-basis: 100%;
    /* Its length must not widen the form */
    contain: inline-size;
    height: 1.5em;
    margin: 0;
    overflow: hidden;
    font-size: .95em;
    font-weight: 600;
    line-height: 1.5;
    text-overflow: ellipsis;
    white-space: nowrap;
}
/* All three beside each other in the sidebar of Talk */
.note__actions :deep(button) {
    padding-inline: 6px;
}
/* Without a mouse the way to this button is long, and nobody knew that Enter does the same */
.note--open .note__actions :deep(button[type=submit])::after {
    content: '↵' / '';
    margin-inline-start: 4px;
    font-weight: normal;
}
.note__kind {
    /* All four in one line in the sidebar of Talk */
    --choice-padding: 6px;

    margin: 0 0 8px;
    font-size: .9em;
}
.note > label {
    color: var(--color-text-maxcontrast);
    font-size: .9em;
}
.note > input,
.note textarea {
    width: 100%;
    margin: 2px 0 8px;
}
.note textarea {
    resize: vertical;
}
.note__quote {
    margin: 0;
    color: var(--color-text-maxcontrast);
    font-size: .9em;
}
/* A colon follows */
.note__quote .note__time {
    margin-inline: -2px;
    font-size: inherit;
}
</style>
