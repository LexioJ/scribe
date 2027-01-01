<template>
    <form v-if="isEditing" class="note note--open" :class="{ 'note--has-choice': alternatives.length }" :aria-busy="isSaving" @submit.prevent="submit" @keydown.esc.stop="$emit('cancel')" @keydown.enter="confirm">
        <ChoiceBar v-if="!isInReview" v-model="kind" class="note__kind" :label="t('scribe', 'Kind of entry')" :choices="KINDS.map(id => ({ id, label: kindName(id) }))" :is-readonly="isSaving" />
        <!-- Right below its kind, so only a task needs to show it again -->
        <label :for="`${id}-text`" :class="{ 'hidden-visually': !isTask }">{{ kindName(kind) }}</label>
        <!-- The cursor begins here, and whoever does not see the page should know at once whom it is proposed to -->
        <span v-if="isTask" :id="`${id}-who`" class="hidden-visually">{{ person ? t('scribe', 'Who: {name}', { name: person }, undefined, plain) : t('scribe', 'Who: nobody so far') }}</span>
        <textarea :id="`${id}-text`" ref="field" :aria-describedby="[isTask && `${id}-who`, before && `${id}-before`, `${id}-news`].filter(Boolean).join(' ')" v-model="text" :rows="isTask && otherMeaning ? 2 : 3" maxlength="500" :readonly="isSaving" aria-keyshortcuts="Enter" />
        <!-- Text, person, date, buttons: as people go through it with Tab. Beside each other, so that all of it is in sight on an enlarged page. -->
        <div v-if="isTask" class="note__task">
            <PersonField ref="personField" v-model="person" v-model:account="chosenAccount" :label="t('scribe', 'Who')" :people="people" :is-readonly="isSaving" @typing="typedName = $event" />
            <div class="note__due">
                <label :for="`${id}-due`">{{ t('scribe', 'By when (optional)') }}</label>
                <input
                    :id="`${id}-due`"
                    ref="dueField"
                    v-model="due"
                    type="date"
                    :readonly="isSaving"
                    @focus="openPicker"
                    @blur="completeYear"
                    @keydown.tab.exact.prevent="focusOn(firstButton())"
                    @keydown.shift.tab.exact.prevent="personField.focus()"
                    @keydown.esc="closePicker">
            </div>
        </div>
        <div ref="actions" class="note__actions" @keydown.shift.tab.exact="backToDate">
            <NcButton type="submit" variant="primary" :disabled="!text.trim()">
                <!-- Only what the AI has suggested has an id -->
                {{ note.id === undefined ? t('scribe', 'Save') : t('scribe', 'Accept') }}
            </NcButton>
            <NcButton variant="tertiary" @click="$emit('cancel')">{{ t('scribe', 'Cancel') }}</NcButton>
            <NcButton v-if="!isSuggestion && !isInReview" variant="tertiary" @click="$emit('remove')">{{ t('scribe', 'Remove') }}</NcButton>
            <!-- Its place is always there if others work on it as well: the buttons do not move, and nobody has to scroll to see it. A screen reader tells it in any case. -->
            <p :id="`${id}-news`" :class="others || isSaving || isHalf ? 'note__news' : 'hidden-visually'" role="status">{{ news }}</p>
            <!-- With the buttons, which stay in sight: above them it lay beneath them. Its room stays when somebody chooses another date. -->
            <p v-if="isTask && otherMeaning" class="note__quote note__meaning" :style="{ visibility: meaningText ? undefined : 'hidden' }">
                <!-- One short line: a longer one covers the date in a low column. The sentence stands on the card. -->
                <span class="hidden-visually" role="status">{{ meaningText }}</span>
                <span aria-hidden="true">{{ t('scribe', '“{quote}”', { quote: otherMeaning.said }, undefined, plain) }}</span>
                {{ ' ' }}<button type="button" class="note__leave" :disabled="isSaving" @click="due = otherDay">{{ t('scribe', 'or {date}?', { date: dayName(otherDay, 'short') }, undefined, plain) }}</button>
            </p>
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
        <!-- The form begins with what was settled later. Whoever compares it needs what stands there until now. -->
        <p v-if="before" :id="`${id}-before`" class="note__quote">{{ t('scribe', 'Until now: {note}', { note: lineOf(before) }, undefined, plain) }}</p>
        <!-- What was said around the place, for whoever compares both. Only the speech the AI means has a time and the color of the text: something else may begin beside it. -->
        <div v-if="speeches.length" class="note__speeches" role="group" :aria-label="t('scribe', 'What was said before and after')">
            <p v-for="(speech, i) in speeches" :key="i" class="note__quote" :class="{ 'is-it': speech.isIt }">
                <strong v-if="speech.name">{{ speech.name }}</strong><template v-if="speech.isIt">{{ speech.name && ', ' }}<button v-if="canShowPlace" type="button" class="note__time" :title="t('scribe', 'Show what was said')" @click="$emit('goto', saidAt)">{{ shortTime(saidAt) }}</button><template v-else>{{ shortTime(saidAt) }}</template></template>{{ speech.name || speech.isIt ? ': ' : '' }}{{ t('scribe', '“{quote}”', { quote: speech.text }, undefined, plain) }}
            </p>
        </div>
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
                <span>{{ sentence.by && `${sentence.by}: ` }}{{ sentence.text }}</span>
            </button>
        </div>
    </form>

    <div v-else class="note" :class="isSuggestion ? 'note--suggested' : 'note--accepted'">
        <SuggestionIcon v-if="isSuggestion" class="note__icon" :size="18" :title="t('scribe', 'Suggestion of the AI')" />
        <p class="note__text">
            <PersonAvatar v-if="account.userId" class="note__avatar" :name="note.person" :user-id="account.userId" :size="18" />{{ note.person && `${note.person}: ` }}{{ note.text }}
            <template v-if="note.at !== null">
                <button v-if="canShowPlace" type="button" class="note__time" :title="t('scribe', 'Show what was said')" @click="$emit('goto', note.at)">{{ shortTime(note.at) }}</button>
                <span v-else class="note__time note__time--plain">{{ shortTime(note.at) }}</span>
            </template>
            {{ ' ' }}<ForYou :person="account.choices.length ? '' : note.person" :user-id="account.userId" />
            {{ ' ' }}<span v-if="chatState === 'outdated'" class="note__sent">· {{ t('scribe', 'older version in the chat') }}</span>
        </p>
        <p v-if="isSuggestion && meaningText" class="note__quote note__meaning">{{ meaningText }}</p>
        <WhoIsMeant v-if="!isReadonly && (account.choices.length || answered)" ref="who" :name="answered?.name ?? note.person" :choices="account.choices" :height="answered?.height ?? null" @choose="choose" />
        <slot />
        <slot v-if="isSuggestion" name="below" />
        <div v-if="isSuggestion" class="note__actions">
            <!-- Screen readers list buttons without what stands around them -->
            <NcButton variant="secondary" :aria-label="t('scribe', 'Accept: {note}', { note: note.text }, undefined, plain)" @click="$emit('accept')">{{ t('scribe', 'Accept') }}</NcButton>
            <NcButton variant="tertiary" :aria-label="t('scribe', 'Change: {note}', { note: note.text }, undefined, plain)" :disabled="!canEdit" data-edit @click="$emit('edit')">{{ t('scribe', 'Change') }}</NcButton>
            <NcButton variant="tertiary" :aria-label="t('scribe', 'Dismiss: {note}', { note: note.text }, undefined, plain)" @click="$emit('dismiss')">{{ t('scribe', 'Dismiss') }}</NcButton>
        </div>
        <div v-else-if="!isReadonly" class="note__tools">
            <!-- The same mark as in the list after the call. A check mark in front of every entry looked like "done". -->
            <InChat v-if="hasChat" is-short variant="tertiary" :is-posting="isPosting" :name="note.text" :is-in-chat="chatState === 'sent'" @post="$emit('post')" />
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
        <!-- Behind the pencil, which stays beside the text -->
        <slot v-if="!isSuggestion" name="below" />
    </div>
</template>

<script setup>
import { computed, inject, nextTick, onMounted, ref, useId, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import SuggestionIcon from 'vue-material-design-icons/CreationOutline.vue'
import PencilIcon from 'vue-material-design-icons/PencilOutline.vue'
import ChoiceBar from './ChoiceBar.vue'
import ForYou from './ForYou.vue'
import InChat from './InChat.vue'
import PersonAvatar from './PersonAvatar.vue'
import PersonField from './PersonField.vue'
import WhoIsMeant from './WhoIsMeant.vue'
import { isFirefox } from '../utils/browserPack.js'
import { focusOn, isNowhere, isWithMouse } from '../utils/focus.js'
import { countOnce, isComposing } from '../utils/keys.js'
import { scrollerOf } from '../utils/keepPlace.js'
import { dateTask } from '../utils/deadline.js'
import { isMeantYear, splitDue, withDue, withWholeYear } from '../utils/due.js'
import { KINDS, kindName, waitingText, writingText } from '../utils/noteKinds.js'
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
    /** 'person': where somebody was typing when this form was made anew */
    startsAt: { type: String, default: null },
    /** What was typed is on its way. The buttons stay as they are, otherwise the focus is lost. */
    isSaving: { type: Boolean, default: false },
    /** … and waits until nobody else is writing in the line, see waitingFor in useLiveNotes() */
    waiting: { type: Object, default: null },
    /** Everybody in the call, see listPeople() in talkCall.js */
    people: { type: Array, default: () => [] },
    /** What was said at the place of the note, and who said it */
    quote: { type: String, default: '' },
    /** The sentence was cut off, its end comes in a moment */
    isCatchingUp: { type: Boolean, default: false },
    /** Its end did not come in time. Whoever saves it now knows that. */
    isHalf: { type: Boolean, default: false },
    /** What was said around the place, by several people: [{ name, text, isIt }], see readChanged(). In place of the quote. */
    speeches: { type: Array, default: () => [] },
    /** … and when that was, if not at the time of the note */
    saidAt: { type: Number, default: null },
    speaker: { type: String, default: '' },
    /** … and on which day, for "bis Mittwoch" and "nächste Woche" */
    day: { type: Date, default: null },
    /** "Nächsten Freitag" may be two days, see findOtherMeaning(). null: the date is certain */
    otherMeaning: { type: Object, default: null },
    /** 'accepted' | 'dismissed' | null: what somebody else has done with this suggestion meanwhile */
    settledAs: { type: String, default: null },
    /** Another note that says the same as what stands in the form, see findTwin() */
    twin: { type: Object, default: null },
    /** Other sentences for a new entry, see listRecent() */
    alternatives: { type: Array, default: () => [] },
    /** Who else is writing something down right now, see createWhoWrites(). null: nobody else works on it */
    others: { type: Array, default: null },
    /** The entry as it stands there, if the form begins with something else: what they have settled later */
    before: { type: Object, default: null },
    /** In the review of the minutes: the entry stays in its section, and is removed in the text */
    isInReview: { type: Boolean, default: false },
    /** Whether the text is there to show the place. After the end the document is closed. */
    canShowPlace: { type: Boolean, default: true },
    /** Not while another form has something that is not saved yet */
    canEdit: { type: Boolean, default: true },
    /** 'sent' | 'outdated' | null, see useLiveNotes() */
    chatState: { type: String, default: null },
    isPosting: { type: Boolean, default: false },
    /** A recording in the app has none */
    hasChat: { type: Boolean, default: true },
    /** Somebody may only read the document */
    isReadonly: { type: Boolean, default: false },
})
/** typing: the note as it would be saved now, null without any words; and what it is about, also without words: { kind, person } */
const emit = defineEmits(['accept', 'edit', 'dismiss', 'remove', 'cancel', 'save', 'typing', 'choose', 'goto', 'post'])
const plain = { escape: false, sanitize: false }

/** Who that is, see accountFor() in useLiveNotes(). Not everywhere anybody knows it. */
const accounts = inject('scribeAccounts', null)
const NOBODY = { userId: null, choices: [] }
const account = computed(() => accounts?.accountFor?.(props.note) ?? { ...NOBODY, userId: props.note.userId ?? null })
/** { name, height } once somebody has said who is meant: the place stays, so that nothing moves away from under the mouse */
const answered = ref(null)
const who = ref(null)
async function choose(userId) {
    const box = who.value.$el
    answered.value = { name: props.note.person, height: box.offsetHeight }
    const { parentElement: card } = box
    if (!await accounts.chooseAccount(props.note, userId)) answered.value = null
    await nextTick()
    if (isNowhere(card)) focusOn(card.querySelector('.note__actions button, [data-edit]') ?? card)
}

const id = useId()
const field = ref(null)
const personField = ref(null)
const dueField = ref(null)
const actions = ref(null)
const kind = ref(props.note.kind)
const isTask = computed(() => kind.value === 'task')
const text = ref('')
/** Only a task has fields for these two. Everywhere else they are a part of the text. */
const person = ref('')
/** … and the account of whoever stands there, null: only a name */
const chosenAccount = ref(null)
/** … and what somebody is typing there right now, null: nothing. It only counts if the form goes before they are done. */
const typedName = ref(null)
let proposedPerson = ''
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

/** A wrong date without a hint would be worse than none. Only as long as it is one of the two. */
const shownDue = computed(() => props.isEditing ? due.value : splitDue(props.note.text).due)
const otherDay = computed(() => props.otherMeaning && (shownDue.value === props.otherMeaning.other ? props.otherMeaning.due : props.otherMeaning.other))
const dayName = (day, length = 'long') => new Intl.DateTimeFormat(document.documentElement.lang || undefined, { weekday: length, day: 'numeric', month: length }).format(new Date(`${day}T00:00:00`))
const meaningText = computed(() => props.otherMeaning && [props.otherMeaning.due, props.otherMeaning.other].includes(shownDue.value)
    ? t('scribe', 'They said “{words}”. Here that is {date}.', { words: props.otherMeaning.said, date: dayName(shownDue.value) }, undefined, plain)
    : '')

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
    if (props.isSaving && props.waiting) return waitingText(props.waiting)
    if (props.isSaving) return props.isNew ? t('scribe', 'Waiting for the end of the sentence …') : t('scribe', 'Saving …')
    if (props.isHalf) return t('scribe', 'The sentence goes on. Save it like this?')
    if (props.settledAs) return props.settledAs === 'accepted' ? t('scribe', 'Somebody else has just accepted this.') : t('scribe', 'Somebody else has just dismissed this.')
    return twinText.value || rivalText.value
})

// One line in the document and in the chat
const tidy = (value) => value.replace(/\s+/g, ' ').trim()

function fillIn(whole, name) {
    const parts = splitDue(whole)
    setFields({ text: parts.text, person: name, account: name === props.note.person ? account.value.userId : null, due: parts.due, written: { due: parts.due, words: whole.slice(parts.text.length) } })
}
const getFields = () => ({ text: text.value, person: person.value, account: chosenAccount.value, due: due.value, written })
function setFields(values) {
    text.value = values.text
    person.value = proposedPerson = values.person
    chosenAccount.value = values.account
    typedName.value = null
    due.value = values.due
    written = values.written
}

/** "bis Mittwoch" goes into the field for the date. One that stands there already stays as it was written. */
const withDeadline = (words) => props.day && !splitDue(words).due ? dateTask(words, props.day) : words

function textWithDate(words) {
    if (!words) return ''
    if (due.value !== written.due && isMeantYear(due.value)) return withDue(words, withWholeYear(due.value))
    // Whoever types "bis Freitag" means that, and not the date of the proposal they have just replaced. But maybe it stood there before.
    const typed = withDeadline(words)
    const isTyped = splitDue(typed).due !== splitDue(withDeadline(proposed)).due
    return isTyped && splitDue(typed).due ? typed : words + written.words
}

if (isTask.value) {
    fillIn(props.isNew ? withDeadline(props.note.text) : props.note.text, props.note.person)
    // Only a draft without any words has one, see draft()
    if (props.note.due) due.value = props.note.due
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

function compose(name = tidy(person.value)) {
    const whole = tidy(text.value)
    if (!whole) return null
    const { due: _, userId: __, ...note } = props.note
    if (!isTask.value) return { ...note, kind: kind.value, text: withWeek(whole), person: '' }
    // "Jonas Wolf: Räume buchen", although there is a field for the person
    const typed = whole === proposed ? { text: whole } : splitPerson(whole, listNames())
    return { ...note, kind: kind.value, text: withWeek(textWithDate(typed.text)), person: typed.person || name, ...(chosenAccount.value && !typed.person && name === tidy(person.value) ? { userId: chosenAccount.value } : {}) }
}
/** What must not get lost: also half a name, and a name or a date without any task so far */
function draft() {
    const name = isTask.value ? tidy(typedName.value ?? person.value) : ''
    const day = isTask.value && due.value !== written.due && isMeantYear(due.value) ? withWholeYear(due.value) : ''
    return compose(name) ?? ((name && name !== proposedPerson) || day ? { ...props.note, kind: kind.value, text: '', person: name, ...(day ? { due: day } : {}) } : null)
}
watch([kind, text, person, due, typedName], () => emit('typing', draft(), { kind: kind.value, person: isTask.value ? tidy(person.value) : '' }))

function submit() {
    completeYear()
    const note = compose()
    if (note) emit('save', note)
}

/** Enter saves from every field: the person has been taken by then, see PersonField. The browser says if a date is only half there. */
function confirm(event) {
    if (isComposing(event)) return
    // Held down since the form was opened
    if (event.repeat) return event.preventDefault()
    const isText = event.target.matches('textarea')
    if (isText && (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey)) return
    const form = event.currentTarget
    countOnce(event, form)
    if (!isText && !event.target.matches('input')) return // a button
    event.preventDefault()
    // Firefox only tells a year that is not finished when the field is left. Until then the old one counts, and was saved.
    const leavesDate = event.target === dueField.value && isFirefox() && text.value.trim() !== ''
    if (leavesDate) firstButton().focus()
    checkYear()
    form.requestSubmit()
    if (leavesDate) goBackToDate()
}

/** Nothing was saved, for example without a connection. On “Save” a letter would not stand in the date, and the calendar need not open again. */
async function goBackToDate() {
    await nextTick()
    if (!dueField.value?.isConnected || document.activeElement !== firstButton()) return
    isComingBack = true
    dueField.value.focus({ preventScroll: true })
    isComingBack = false
}
let isComingBack = false

const firstButton = () => actions.value.querySelector('button:not(:disabled)')
/** In the browser, day, month, year and calendar are four stops. For Tab they are one, the arrows lead from one to the next. */
function backToDate(event) {
    if (!isTask.value || event.target !== firstButton()) return
    event.preventDefault()
    focusOn(dueField.value)
}

/**
 * The calendar opens with the focus, but only in Firefox: there all keys still go into the field. In Chrome (159) an open calendar
 * swallows digits, Tab and Enter, and the page does not even get to know about them. Typing a date counts more. With the mouse the
 * browser opens it itself.
 */
function openPicker() {
    if (!isFirefox() || isWithMouse() || props.isSaving || isComingBack) return
    try {
        dueField.value.showPicker()
    } catch {
        // Not allowed right now, for example without any key before. Then it is simply a field.
    }
}
function closePicker(event) {
    try {
        if (event.target.matches(':open')) event.stopPropagation()
    } catch {
        // An older browser does not know this. Its calendar gets the key itself.
    }
}
function completeYear() {
    due.value = withWholeYear(due.value)
}
/** Then the browser does not let it be saved, and says why. An old date that stood there already is none of our business. */
function checkYear() {
    dueField.value?.setCustomValidity(due.value === written.due || isMeantYear(due.value) ? '' : t('scribe', 'The year is not complete.'))
}
watch([due, dueField], checkYear, { flush: 'post' })

onMounted(async () => {
    if (!props.isEditing || !props.takesFocus) return
    await nextTick()
    field.value.focus({ preventScroll: true })
    if (props.startsAt === 'person' && personField.value) personField.value.goOn()
    // Whoever begins to write replaces the proposal
    else field.value.setSelectionRange(props.isNew || props.isSuggestion ? 0 : text.value.length, text.value.length)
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
.note--accepted > .who {
    order: 1; /* behind the pencil, which stays beside the text */
}
.note__avatar {
    margin-inline-end: 4px;
    vertical-align: -4px;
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
/* On an enlarged page, kind, person, date and text have to be in sight together, also in the low column after the end */
@media (max-height: 500px) {
    .note--open {
        padding-block: 6px 2px;
    }
    .note--open .note__kind {
        margin-bottom: 4px;
    }
    /* The kind stands right above it. A screen reader still says it. */
    .note--open > label {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
    }
    .note textarea {
        min-height: 0;
        height: calc(2lh + 12px);
        margin-bottom: 0;
    }
    .note--open .note__actions {
        padding-block-start: 4px;
    }
    .note__due input,
    .note__task :deep(.person-field) {
        margin-bottom: 4px;
    }
}
.note__kind {
    /* All four in one line in the sidebar of Talk */
    --choice-padding: 6px;

    margin: 0 0 8px;
    font-size: .9em;
}
.note__task {
    display: flex;
    gap: 0 8px;
    /* Its content must not widen the form, and in the sidebar of Talk every pixel counts */
    container-type: inline-size;
}
.note__task > :first-child {
    flex: 1 1 0;
    min-width: 0;
}
.note__due {
    flex: none;
    width: 138px;
}
@container (max-width: 340px) {
    .note__due {
        width: 124px;
    }
    /* The name needs the room */
    .note__task :deep(:is(.person-field__avatar, .person-field__down)) {
        display: none;
    }
    .note__task :deep(.person-field__row) {
        gap: 0;
        padding-inline: 4px 2px;
    }
}
/* Firefox needs more for a date, and cut off the year */
@supports (-moz-appearance: none) {
    .note__due {
        width: 138px;
    }
}
.note__due input {
    width: 100%;
    /* As high as the person beside it */
    height: var(--default-clickable-area, 34px);
    margin: 2px 0 8px;
    padding-inline: 6px;
}
.note > label,
.note__due > label {
    color: var(--color-text-maxcontrast);
    font-size: .9em;
}
.note textarea {
    width: 100%;
    margin: 2px 0 8px;
}
.note textarea {
    resize: vertical;
}
.note__meaning {
    flex-basis: 100%;
    margin-bottom: 4px;
}
.note__quote {
    margin: 0;
    color: var(--color-text-maxcontrast);
    font-size: .9em;
}
/* One below the other, and the one that matters stands out. The words of the others are only there to understand it. */
.note__speeches {
    display: flex;
    flex-direction: column;
    gap: 2px;
}
.note__speeches .is-it {
    color: var(--color-main-text);
}
/* A colon follows */
.note__quote .note__time {
    margin-inline: -2px;
    font-size: inherit;
}
</style>
