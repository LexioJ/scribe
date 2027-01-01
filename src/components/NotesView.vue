<template>
    <div ref="root" class="notes">
        <p class="hidden-visually" role="status">{{ announcement }}</p>
        <div ref="list" class="notes__list" tabindex="-1" :aria-label="t('scribe', 'Overview')" @pointerdown="isTouched = true" @keydown="noteKey">
            <slot name="top" />
            <p v-if="!groups.length" class="notes__hint">
                {{ inApp ? t('scribe', 'Nothing has been written down yet. What you write down here stands at the top of the transcript, and later in the minutes.') : t('scribe', 'Nothing has been written down yet. What you accept here stands at the top of the shared transcript.') }}
            </p>
            <section v-for="{ kind, entries } in groups" :key="kind">
                <h4>{{ kindTitle(kind) }}</h4>
                <template v-for="entry in entries" :key="entry.key">
                    <!-- Where it stood, so that nothing moves away from under the mouse -->
                    <p v-if="entry.isRemoved" ref="gone" class="notes__removed notes__hint" tabindex="-1">
                        {{ removedText(entry) }}
                        <NcButton variant="tertiary" @click="bringBack">{{ t('scribe', 'Undo') }}</NcButton>
                    </p>
                    <p v-else-if="entry.isDropped" class="notes__dropped notes__hint" :data-dropped="entry.isOwn || undefined" :style="{ minHeight: `${entry.height}px` }">
                        {{ droppedText(entry) }}
                        <NcButton v-if="entry.isOwn" variant="tertiary" @click="undismiss(entry)">{{ t('scribe', 'Undo') }}</NcButton>
                    </p>
                    <NoteCard
                        v-else
                        :data-key="entry.key"
                        :note="entry.note"
                        :is-suggestion="entry.isSuggestion"
                        :class="{ 'note--fresh': fresh.includes(entry.key) }"
                        :is-editing="entry.isEditing"
                        :is-new="entry.isEditing && !editing.original"
                        :takes-focus="!entry.isEditing || editing.takesFocus"
                        :people="people"
                        :quote="entry.isEditing ? said.quote : ''"
                        :said-at="entry.isEditing ? said.at : null"
                        :before="entry.isEditing && editing.change ? editing.original : null"
                        :speeches="entry.isEditing ? editing.change?.quote.around : undefined"
                        :is-catching-up="entry.isEditing && isCatchingUp"
                        :is-saving="entry.isEditing && isHolding"
                        :is-half="entry.isEditing && isHalf"
                        :speaker="entry.isEditing ? editing.speaker : ''"
                        :day="entry.isEditing ? editing.day : null"
                        :other-meaning="entry.isEditing || entry.isSuggestion ? meaningOf(entry.note, dayOf()) : null"
                        :settled-as="entry.isEditing && entry.isSuggestion && editing.original ? live.settledAs(editing.original) : null"
                        :chat-state="entry.isSuggestion ? null : live.chatState(entry.note)"
                        :is-posting="!entry.isSuggestion && isUnderWay(entry.note)"
                        :twin="entry.isEditing ? twin : null"
                        :alternatives="entry.isEditing && !typed ? editing.alternatives : undefined"
                        :others="entry.isEditing && isShared ? live.others.value : null"
                        :can-edit="!typed"
                        :has-chat="!inApp"
                        :is-readonly="isReadonly"
                        @choose="choose"
                        @post="$emit('post', [entry.note])"
                        @goto="$emit('goto', $event, entry.isEditing && typed ? typed : entry.note)"
                        @accept="accept(entry.note)"
                        @edit="edit(entry)"
                        @dismiss="dismiss(entry.note)"
                        @remove="remove"
                        @cancel="cancel"
                        @typing="follow"
                        @save="save">
                        <template #below>
                            <ChangedHint
                                v-if="!entry.isEditing && !isReadonly && live.changeOf(entry.note)"
                                :change="live.changeOf(entry.note)"
                                :can-edit="!typed"
                                :can-show-place="inApp"
                                @remove="removeDropped(entry)"
                                @change="editChange(entry)"
                                @leave="height => leaveAsIs(entry, height)"
                                @goto="$emit('goto', $event, entry.note)" />
                            <!-- In the place of the hint, until something else is done -->
                            <p v-else-if="!entry.isEditing && checked && isSameEntry(entry.note, checked.note)" class="notes__checked notes__hint" :style="{ minHeight: `${checked.height}px` }">{{ t('scribe', 'Checked by you') }}</p>
                        </template>
                    </NoteCard>
                    <NcNoteCard v-if="entry.isEditing && live.hasFailed.value" type="error" role="alert">{{ t('scribe', 'This did not work just now. Nothing was changed.') }}</NcNoteCard>
                </template>
            </section>
            <HeldNotes v-if="!isOver" :count="live.heldCount.value" @open="showHeld" />
            <NcNoteCard v-if="live.hasFailed.value && !editing" type="error" role="alert">{{ t('scribe', 'This did not work just now. Nothing was changed.') }}</NcNoteCard>
            <NcNoteCard v-else-if="live.isWaiting.value" type="warning" role="status">{{ t('scribe', 'The server does not answer. Your changes are caught up as soon as it does.') }}</NcNoteCard>
            <template v-if="!isClosing && !editing">
                <div v-if="live.notes.value.length && !inApp" class="notes__more">
                    <NcNoteCard v-if="hasPostFailed" type="error" role="alert">{{ t('scribe', 'The message could not be sent.') }}</NcNoteCard>
                    <p v-if="!live.unsent.value.length" ref="allPosted" class="notes__hint" tabindex="-1">{{ allPostedText(live.notes.value, live.chatState) }}</p>
                    <template v-else>
                        <NcButton :aria-busy="isPosting" :title="live.unsent.value.length > 1 ? t('scribe', 'In a single message') : undefined" @click="$emit('post')">{{ live.unsent.value.length > 1 ? t('scribe', 'Post all in the chat ({count})', { count: live.unsent.value.length }) : t('scribe', 'Post in the chat ({count})', { count: 1 }) }}</NcButton>
                        <p v-if="summaryBot" class="notes__hint">{{ botText }}</p>
                    </template>
                </div>
                <div v-if="live.hasAi.value && live.aiState.value === 'off' && !isOver" class="notes__more">
                    <p class="notes__hint">
                        {{ aiText }}
                        {{ inApp ? t('scribe', 'Only what you accept gets into the transcript.') : isShared ? t('scribe', 'Those who work on it see them too.') : t('scribe', 'Others only see what you accept.') }}
                        {{ inApp ? t('scribe', 'Switched on, it also counts for your later recordings.') : t('scribe', 'Switched on, it also counts for your later calls.') }}
                    </p>
                    <NcButton data-ai @click="switchAi(true)">{{ t('scribe', 'Switch on suggestions') }}</NcButton>
                </div>
            </template>
            <slot name="below" />
        </div>

        <footer v-if="isClosing" class="notes__footer">
            <p>{{ live.unsent.value.length ? t('scribe', 'Some entries are not in the chat yet. Read them out briefly: does everyone agree?') : allPostedText(live.notes.value, live.chatState) }}</p>
            <NcNoteCard v-if="hasPostFailed" type="error" role="alert">{{ t('scribe', 'The message could not be sent.') }}</NcNoteCard>
            <div class="notes__buttons">
                <template v-if="live.unsent.value.length">
                    <NcButton variant="primary" :disabled="isPosting" @click="$emit('post')">{{ t('scribe', 'Post in the chat and finish') }}</NcButton>
                    <NcButton :disabled="isPosting" @click="$emit('finish')">{{ t('scribe', 'Only finish') }}</NcButton>
                </template>
                <NcButton v-else variant="primary" @click="$emit('finish')">{{ t('scribe', 'Finish') }}</NcButton>
                <NcButton variant="tertiary" :disabled="isPosting" @click="$emit('back')">{{ t('scribe', 'Back') }}</NcButton>
            </div>
            <p v-if="summaryBot && live.unsent.value.length" class="notes__hint">{{ botText }}</p>
        </footer>

        <!-- The form needs the room -->
        <footer v-else-if="!editing && !isReadonly" class="notes__footer">
            <slot name="way-out" />
            <!-- Above everything else, so that the buttons stay where they are when it comes or goes -->
            <SourceWarning v-if="warning" class="notes__warning" :text="warning" />
            <p v-if="live.hasAi.value && live.aiState.value !== 'off' && !isOver" class="notes__hint">
                <template v-if="live.aiState.value === 'working'">{{ t('scribe', 'The AI is reading the text …') }}</template>
                <template v-else-if="live.aiState.value === 'failed'">
                    {{ t('scribe', 'The AI did not answer.') }}
                    <button type="button" @click="live.refresh">{{ t('scribe', 'Try again') }}</button>
                </template>
                <template v-else-if="live.answeredAt.value">
                    <button v-if="listed.length" type="button" @click="showSuggestions">{{ listed.length > 1 ? t('scribe', '{count} suggestions of the AI', { count: listed.length }) : t('scribe', 'One suggestion of the AI') }}</button>
                    <template v-else-if="!waiting.length && live.heldCount.value">{{ heldText(live.heldCount.value) }}</template>
                    <template v-else-if="!waiting.length">{{ t('scribe', 'No open suggestions') }}</template>
                    {{ t('scribe', 'as of {time}', { time: clock(live.answeredAt.value) }) }}
                    <button type="button" @click="live.refresh">{{ t('scribe', 'Look for new suggestions') }}</button>
                </template>
                <template v-else>
                    {{ t('scribe', 'The first suggestions come after a few minutes of conversation.') }}
                    <button type="button" @click="live.refresh">{{ t('scribe', 'Look for suggestions now') }}</button>
                </template>
                <button type="button" data-ai :aria-label="t('scribe', 'Switch off the suggestions of the AI')" @click="switchAi(false)">{{ t('scribe', 'Switch off') }}</button>
            </p>

            <OthersWriting :others="live.others.value" :waiting="live.waitingFor?.value" />
            <!-- Right above the four buttons, so that it stays where it is as well -->
            <NcButton v-if="waiting.length" class="notes__new" wide @click="showSuggestions">
                <template #icon><SuggestionIcon :size="18" /></template>
                {{ waiting.length > 1 ? t('scribe', 'Show {count} new suggestions', { count: waiting.length }) : t('scribe', 'Show the new suggestion') }}
            </NcButton>
            <KindButtons :label="isOver ? t('scribe', 'Is something missing?') : t('scribe', 'Write down the following:')" @choose="capture">
                <template v-if="$slots.label" #label><slot name="label" /></template>
            </KindButtons>
        </footer>
    </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onBeforeUpdate, onUpdated, ref, shallowRef, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcNoteCard } from '@nextcloud/vue'
import SuggestionIcon from 'vue-material-design-icons/CreationOutline.vue'
import ChangedHint from './ChangedHint.vue'
import HeldNotes from './HeldNotes.vue'
import KindButtons from './KindButtons.vue'
import NoteCard from './NoteCard.vue'
import OthersWriting from './OthersWriting.vue'
import SourceWarning from './SourceWarning.vue'
import { useSteadyFocus } from '../composables/useSteadyFocus.js'
import { bringUp } from '../utils/bringUp.js'
import { versionOf } from '../utils/changedLater.js'
import { allPostedText } from '../utils/chatSummary.js'
import { dateTask } from '../utils/deadline.js'
import { splitDue, withDue } from '../utils/due.js'
import { heldText, inOrder } from '../utils/fewNotes.js'
import { KINDS, kindTitle, waitingText } from '../utils/noteKinds.js'
import { findSaid, findTimeOf, findTwin, isWrittenDown, keepRows, lineOf, quoteFor, similarity, speakerFor } from '../utils/notes.js'
import { focusOn, showFocused } from '../utils/focus.js'
import { markElement } from '../utils/showPassage.js'
import { asQuestion } from '../utils/spoken.js'
import { platformName } from '../utils/platform.js'
import { phrase } from '../utils/phrase.js'
import { keepMeanings } from '../utils/suggestionHints.js'
import { isSameSentence, latestFor } from '../utils/proposal.js'
import { endsSentence, splitSentences } from '../utils/sections.js'
import { nameWeeks } from '../utils/weeks.js'
import { findWhole, isHeardIn, listSentences } from '../utils/wholeSentence.js'

const props = defineProps({
    /** See useLiveNotes() */
    live: { type: Object, required: true },
    /** Everybody in the call, see listPeople() in talkCall.js */
    people: { type: Array, default: () => [] },
    /** Others work on the notes as well */
    isShared: { type: Boolean, default: false },
    /** Not while somebody reads the full text */
    isShown: { type: Boolean, default: true },
    /** Name of the Call Summary Bot if it listens here */
    summaryBot: { type: String, default: null },
    /** Something is wrong with the text */
    warning: { type: String, default: null },
    /** The user wants to finish, but not everything is in the chat */
    isClosing: { type: Boolean, default: false },
    isPosting: { type: Boolean, default: false },
    /** (note) => whether this one is on its way into the chat */
    isUnderWay: { type: Function, default: () => false },
    hasPostFailed: { type: Boolean, default: false },
    /** A recording in the app: there is no chat and no call, and nobody else works on it */
    inApp: { type: Boolean, default: false },
    /** The recording is finished. Suggestions stand below, see OpenSuggestions, and nobody means the last sentence any more. */
    isOver: { type: Boolean, default: false },
    /** Somebody may only read the document */
    isReadonly: { type: Boolean, default: false },
    /** When the conversation took place, for "bis Mittwoch". null: today */
    day: { type: Date, default: null },
})
/**
 * goto: with the time and the note.
 * post: with a list of notes, or without for all that are not in the chat yet.
 * edit: a form was opened.
 */
const emit = defineEmits(['edit', 'goto', 'post', 'finish', 'back'])

const list = ref(null)
useSteadyFocus(list)
/**
 * { key, note, original, isSuggestion, place, speaker, day, alternatives, change }; the original is null for a new note,
 * the place where it stood in its list, the alternatives other sentences for a new one
 */
const editing = shallowRef(null)
const typed = shallowRef(null) // the words in the form right now, if somebody has changed them
/** What was said about it, see findSaid() */
const said = shallowRef({ at: null, quote: '' })
const TYPING_MS = 300
let typingTimer = null
watch(typed, (now) => {
    clearTimeout(typingTimer)
    // An entry that stands there already keeps its place
    if (!now?.text || editing.value.original) return
    typingTimer = setTimeout(() => {
        if (typed.value === now) said.value = findSaid({ ...now, at: editing.value.note.at }, props.live.readWords())
    }, TYPING_MS)
})
const follow = (note, about) => {
    typed.value = note
    props.live.tellWriting(about)
}
/** Somebody else may have written down the same in this moment */
const twin = computed(() => {
    const { note, original, isSuggestion } = editing.value ?? {}
    if (!note || (original && !isSuggestion)) return null
    return typed.value?.text === '' ? null : findTwin(typed.value ?? note, props.live.notes.value)
})
let isTouched = false // somebody works with the form
let hasMoved = false // … or has gone through it, and heard what stands there
const noteKey = ({ key }) => ['Tab', 'Shift'].includes(key) ? hasMoved = true : isTouched = true
let count = 0

/** What stands in the document, see keepRows() */
const rows = shallowRef([])
/** Keys of what somebody else has just added: it may stand far away from where people are looking */
const fresh = shallowRef([])
const FRESH_MS = 4000
let ownText = '' // … not what was written here
/** { key, note, place, isFromOthers }: what was removed last, until something else is done. It can be brought back, where it stood. */
const removed = shallowRef(null)
/** @param {Array} before the rows until now */
function leaveTrace(before) {
    const place = before.findIndex(({ note }) => props.live.lost.value && similarity(note, props.live.lost.value) === 2)
    // Whoever has just removed something may need the way back
    if (place < 0 || (removed.value && !removed.value.isFromOthers) || rows.value.some(({ key }) => key === before[place].key)) return
    removed.value = { ...before[place], place, isFromOthers: true }
    announce(removedText(removed.value))
}
watch(props.live.notes, (notes) => {
    const before = rows.value
    const known = before.map(({ key }) => key)
    rows.value = keepRows(before, notes, () => `note ${++count}`)
    const isNew = ({ key }) => !known.includes(key)
    // Somebody else has brought it back
    if (removed.value && rows.value.some(row => isNew(row) && similarity(row.note, removed.value.note) === 2)) {
        removed.value = null
        announce('')
    }
    leaveTrace(before)
    const added = rows.value.filter(row => isNew(row) && row.note.text !== ownText).map(({ key }) => key)
    // For somebody who has just come everything is new
    if (!known.length || !added.length) return
    markFresh(added)
}, { immediate: true })
function markFresh(keys) {
    if (!keys.length) return
    fresh.value = [...fresh.value, ...keys]
    setTimeout(() => { fresh.value = fresh.value.filter(key => !keys.includes(key)) }, FRESH_MS)
}

/** Whoever has just opened the overview is not about to click anything yet. And what stands there already may need a moment from the server. */
const ARRIVAL_MS = 3000
const openedAt = Date.now()
/**
 * New suggestions come several at a time, and pushed the list away from under the mouse. So they wait behind a button that leads
 * to them. Not if nothing could move, or if nobody is looking.
 */
const seen = shallowRef(new Set()) // IDs of the suggestions in the list
const isSeen = ({ id }) => seen.value.has(id)
const suggestions = computed(() => props.isOver ? [] : props.live.suggestions.value)
const listed = computed(() => suggestions.value.filter(isSeen))
const waiting = computed(() => suggestions.value.filter(suggestion => !isSeen(suggestion)))
/** @returns {Array<string>} the IDs of those that were waiting */
function reveal() {
    const ids = waiting.value.map(({ id }) => id)
    if (ids.length) seen.value = new Set(suggestions.value.map(({ id }) => id))
    return ids
}
watch([suggestions, () => props.isShown], () => {
    const canMove = rows.value.length || listed.value.length || editing.value
    if (!props.isShown || !canMove || Date.now() - openedAt < ARRIVAL_MS) reveal()
}, { immediate: true, flush: 'sync' })
/**
 * { note, key, height, followers, isOwn }: what was dismissed. It leaves a line in its place until this user goes on, and
 * whoever has done it themselves can take it back. Before, it vanished without a word, and the list moved.
 * followers: the keys of those that stood behind it
 */
const dropped = shallowRef([])
/** @param {Array} before the suggestions with it */
function traceOf(note, before, isOwn) {
    const order = inOrder(before).map(({ id }) => id)
    return { note, isOwn, key: note.id, followers: order.slice(order.indexOf(note.id) + 1), height: list.value?.querySelector(`[data-key="${note.id}"]`)?.offsetHeight ?? 0 }
}
let broughtBack = null // ID of the suggestion this user has dismissed by mistake
const ownSettled = new Set() // IDs of those this user has accepted or dismissed
watch(suggestions, (now, before) => {
    const isIn = (all, { id }) => all.some(other => other.id === id)
    const lost = before.filter(note => isSeen(note) && !isIn(now, note) && !ownSettled.has(note.id) && note.id !== editing.value?.original?.id && props.live.settledAs(note) === 'dismissed')
    if (props.isShown && lost.length) {
        dropped.value = [...dropped.value, ...lost.map(note => traceOf(note, before, false))]
        announce(droppedText(dropped.value.at(-1)))
    }
    // Somebody has taken it back
    if (dropped.value.some(({ note }) => isIn(now, note))) dropped.value = dropped.value.filter(({ note }) => !isIn(now, note))
    // Whoever does not see the page gets to know that there are new ones
    const count = now.filter(note => !isIn(before, note) && note.id !== broughtBack && !note.isHeld).length
    if (count) announce(t('scribe', 'New suggestions: {count}', { count }))
})
watch([() => props.isShown, () => props.isOver], () => { dropped.value = [] })

const gone = ref(null)

const groups = computed(() => {
    const { original = null, isSuggestion: isSuggested } = editing.value ?? {}
    const edited = original && (isSuggested ? props.live.suggestions.value : props.live.notes.value).find(note => similarity(note, original) === 2)
    // The form keeps its key, otherwise a new answer of the AI would take away what somebody is typing
    const entry = isSuggestion => ({ note, key }, place) => note === edited
        ? { note: editing.value.note, isSuggestion, place, isEditing: true, key: editing.value.key }
        : { note, isSuggestion, place, isEditing: false, key }
    const accepted = rows.value.map(entry(false))
    // Whoever has a form open for it sees that
    const isOpen = removed.value && original && similarity(removed.value.note, original) === 2
    if (removed.value && !isOpen) accepted.splice(removed.value.place, 0, { ...removed.value, isSuggestion: false, isEditing: false, isRemoved: true })
    const suggested = inOrder(listed.value).map(note => ({ note, key: note.id })).map(entry(true))
    const entries = [...accepted, ...suggested]
    if (editing.value && !entries.some(({ isEditing }) => isEditing)) {
        const { note, isSuggestion, place, key } = editing.value
        const before = place === null ? entries.length : (isSuggestion ? accepted.length : 0) + place
        entries.splice(before, 0, { note, isSuggestion, place, isEditing: true, key })
    }
    for (const lost of dropped.value) {
        const next = entries.findIndex(({ note, key }) => note.kind === lost.note.kind && lost.followers.includes(key))
        entries.splice(next < 0 ? entries.length : next, 0, { ...lost, isSuggestion: true, isDropped: true })
    }
    return KINDS
        .map(kind => ({ kind, entries: entries.filter(({ note }) => note.kind === kind) }))
        .filter(group => group.entries.length)
})

const dayOf = () => props.day ?? new Date()
const meaningOf = keepMeanings(() => props.live.readWords())

/** As people write it. Sometimes only the answer says until when. */
function writeDown({ kind, text, due }) {
    const words = phrase(kind, text)
    return nameWeeks(due ? withDue(splitDue(words).text, due) : words, dayOf())
}

async function open(proposed, original, isSuggestion, place = null, { takesFocus = true } = {}) {
    // What the AI suggests, and what people have written, is no spoken language
    const note = original ? proposed : { ...proposed, text: writeDown(proposed) }
    emit('edit')
    removed.value = checked.value = null
    dropped.value = []
    typed.value = null
    isTouched = hasMoved = false
    wanted = null
    const passages = note.text ? props.live.readWords() : []
    editing.value = { key: `form ${++count}`, takesFocus, note, original, isSuggestion, place, speaker: speakerFor(note, passages), day: dayOf(), sentence: original ? '' : proposed.text, known: original ? [] : listSentences(props.live.readPassages()), alternatives: original || props.isOver ? [] : listOthers(proposed) }
    said.value = { at: note.at, quote: quoteFor(proposed, passages) }
    isCatchingUp.value = isHolding.value = isHalf.value = false
    props.live.tellWriting(note)
    await nextTick()
}

const MAX_OTHERS = 3
const listOthers = ({ kind, text }) => props.live.recent(kind).filter(sentence => sentence.text !== text).slice(0, MAX_OTHERS)
/** Not the proposed sentence, but this one */
const choose = ({ text, person, at }) => open({ kind: editing.value.note.kind, text, person, at }, null, true)

const edit = ({ note, isSuggestion, place }) => writeWanted() ? open(note, note, isSuggestion, place) : goOn()

/** Its usual form, with what was settled later already in it. Nothing changes before somebody saves it. */
async function editChange({ note, isSuggestion, place }) {
    if (!writeWanted() || typed.value) return goOn()
    const change = props.live.changeOf(note)
    const isOpen = open(versionOf(note, change), note, isSuggestion, place)
    editing.value = { ...editing.value, change }
    showAround(change)
    await isOpen
}
const showAround = ({ quote }) => { said.value = { at: quote.at, quote: '' } }

/** The finished text of a sentence comes a second or two after the voice. As long as the form is empty, it is put in. What comes later was said after somebody pressed the button. */
const SOON_MS = 2500
/** … and with many people in the call the rest of a sentence takes longer */
const REST_MS = 8000
/** A slow server for speech needs its delay until the words are there, and once more until it is certain of them, see createServerText() */
const lateMs = (delay) => 2000 * delay
const isCatchingUp = ref(false)
const LOOK_MS = 200
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/** Where the focus goes after a new entry, for whoever has opened its form with a key: there the space bar still means the recording */
let cameFrom = null
/** @param {HTMLElement|null} backTo null: back to the button of this kind */
async function capture(kind, backTo = null) {
    if (!writeWanted()) return goOn()
    // Whoever comes from the full text cannot see that a form is open
    if (typed.value) return goOn()
    cameFrom = backTo
    if (props.isOver) return open({ kind, text: '', person: '', at: null }, null, true)
    const delay = props.live.delay()
    const find = () => latestFor(kind, props.live.readPassages(), props.people.map(({ name }) => name))
    const before = find().text
    const proposed = props.live.latest(kind)
    const known = listSentences(props.live.readPassages())
    // As it was said: "und wer hält die Rede" is proposed without the "und"
    const heard = listSentences(props.live.readWords().filter(({ isOver }) => isOver !== undefined)).findLast(text => isHeardIn(proposed.text, [{ text }]))
    const isRunning = heard !== undefined
    // Speech recognition may have taken a pause for the end: "Wir treffen uns am"
    const isCut = !isRunning && known.includes(proposed.text) && isOpenEnd(proposed.text)
    if (isCut) known.splice(known.lastIndexOf(proposed.text), 1)
    // If the text is far behind, nothing that comes now is about this
    const isWaiting = (isRunning || isCut || !props.live.isSettled()) && !props.live.isLate.value
    await open(proposed, null, true)
    let { key } = editing.value
    /** Its end has come, or it was finished from the beginning */
    let isWhole = Boolean(proposed.text) && !isRunning && !isCut
    isCatchingUp.value = isWaiting && !isWhole
    for (const begin = Date.now(); isWaiting && Date.now() < begin + REST_MS + lateMs(delay);) {
        await sleep(LOOK_MS)
        if (editing.value?.key !== key || isHolding.value) return // open(), close() and waitForEnd() take care of it
        // Nobody loses what they are about to write, or has to come back from the chat
        if (typed.value || isTouched || !list.value?.contains(document.activeElement)) break
        const isSoon = Date.now() < begin + SOON_MS + lateMs(delay)
        isCatchingUp.value = isSoon && !isWhole
        const found = isWhole ? null : proposed.text ? findEnd(proposed, heard ?? proposed.text, known, find()) : isSoon && !hasMoved && find()
        const isNew = found?.text && found.text !== before && !isWrittenDown({ ...found, kind }, props.live.notes.value)
        if (proposed.text ? found?.text : isNew) {
            isWhole = true
            await complete({ kind, text: found.text, person: kind === 'task' ? found.person : '', at: found.at, due: found.due })
            if (!editing.value) return // closed in this moment
            key = editing.value.key
        }
        addOthers(known)
    }
    isCatchingUp.value = false
}

/**
 * Once something stands in the form, only the end of this very sentence may still come, never another one: somebody without a mouse
 * had heard one sentence, pressed "Save", and another one was saved.
 *
 * @param {string} beginning what was heard of it so far
 * @param {object} found what would be proposed now. If it is this sentence, it also knows whose it is and until when.
 * @returns {object|null} null as long as its finished text is not there
 */
function findEnd(proposed, beginning, known, found) {
    const whole = findWhole(beginning, props.live.readPassages(), known)
    if (!whole) return null
    if (found.text && isHeardIn(found.text, [whole])) return found
    return { ...proposed, text: (proposed.kind === 'question' && asQuestion(whole.text)) || whole.text, at: whole.passage.start }
}

/** Put it into the form. Whoever has gone on to its buttons stays there. */
async function complete(proposed) {
    const { note, alternatives } = editing.value
    // Only its time was not certain yet
    if (writeDown(proposed) === note.text) {
        editing.value = { ...editing.value, note: { ...note, at: proposed.at } }
        return
    }
    const focused = document.activeElement
    // Without what is no stop for Tab: it is only there if somebody has the task
    const stops = () => [...list.value.querySelectorAll('form button, form input')].filter(({ tabIndex }) => tabIndex >= 0)
    const place = stops().indexOf(focused)
    const before = wanted
    await open(proposed, null, true, null, { takesFocus: place < 0 })
    // Saved while the connection was lost: that still holds
    if (before) wanted = { ...editing.value.note, kind: before.kind, person: before.person }
    // They stay where they are as well
    editing.value = { ...editing.value, alternatives: alternatives.filter(({ text }) => !isHeardIn(text, [proposed])) }
    if (place >= 0) stops()[place]?.focus({ preventScroll: true })
    announce(t('scribe', 'The form says now: {text}', { text: editing.value.note.text }, undefined, plain))
}

/** What is said meanwhile can be chosen instead. Below the others, so that nothing moves away from under the mouse. */
function addOthers(known) {
    const { note, sentence, alternatives } = editing.value
    const isKnown = ({ text }) => known.includes(text) || isHeardIn(text, [{ text: sentence }, ...alternatives])
    const finished = listSentences(props.live.readPassages())
    const added = props.live.recent(note.kind).filter(other => finished.includes(other.text) && !isKnown(other)).reverse()
    if (added.length) editing.value = { ...editing.value, alternatives: [...alternatives, ...added] }
}

/** Somebody has pressed Enter, and the sentence is waiting for its end */
const isHolding = ref(false)
/** … which did not come. Then they decide. */
const isHalf = ref(false)
/** A pause is no end: people hesitate in the middle of a sentence. After this time it probably is one. */
const QUIET_MS = 2000
/** "… am 27. Februar um": there is more to come, however long somebody takes. Not "das" or "an": sentences may end with these. */
const GOES_ON = /(?<!\p{L})(?:am|im|bis|den|dem|des|der|die|zum|zur|und|oder|dass|für|von|the|by|and|at|of)$|\d.* um$/iu
const isOpenEnd = (text) => GOES_ON.test(text)
/** The sentence as it stands in the text by now, null if it is not there any more. isQuiet: nobody is speaking, but its finished text is not there yet */
function findNow(sentence) {
    const { known } = editing.value
    const own = known.lastIndexOf(sentence)
    const whole = findWhole(sentence, props.live.readWords(), own < 0 ? known : known.toSpliced(own, 1))
    if (whole) return stateOf(whole.text, whole.passage, whole.isLast)
    for (const { text, isOver } of props.live.readWords().toReversed().slice(0, 4)) {
        const sentences = splitSentences(text)
        const place = sentences.findLastIndex(other => isSameSentence(other, sentence))
        if (place < 0) continue
        return stateOf(sentences[place], { isOver }, place === sentences.length - 1)
    }
    return null
}
function stateOf(text, { isOver }, isLast) {
    const last = text.split(' ').at(-1)
    const isFinished = !isLast || endsSentence(last) || (isOver === undefined && !isOpenEnd(text))
    // "bis zum 8.": the month comes with the finished text
    return { text, isFinished, isQuiet: isOver === true && !GOES_ON.test(text) && !/^\d+\.$/.test(last) }
}
/** Whoever presses Enter at once is faster than the voice: "Die Eröffnung ist am 27. Februar um" was saved like this, and nobody noticed */
function isUnfinished({ text }) {
    const { note, original, sentence, hasWaited } = editing.value
    return !original && !hasWaited && !isHalf.value && Boolean(sentence) && (!typed.value || text === note.text) && findNow(sentence)?.isFinished === false
}
/** So the form waits for the rest, and saves it then */
async function waitForEnd(typedNote) {
    const { kind, person } = typedNote
    const { note, sentence } = editing.value
    const longest = REST_MS + lateMs(props.live.delay())
    let form = editing.value
    isHolding.value = true
    let whole = findNow(sentence)
    let quietSince = null
    const isEnd = () => !whole || whole.isFinished || (quietSince !== null && Date.now() - quietSince >= QUIET_MS)
    for (const begin = Date.now(); Date.now() < begin + longest && !isEnd();) {
        const before = whole.text
        await sleep(LOOK_MS)
        if (editing.value !== form) return // Somebody has pressed Escape
        whole = findNow(sentence)
        quietSince = whole?.isQuiet && whole.text === before ? quietSince ?? Date.now() : null
    }
    if (whole && whole.text !== sentence) {
        await open({ kind, text: whole.text, person, at: note.at }, null, true)
        form = editing.value
        wanted = { ...form.note, kind, person }
    }
    form.hasWaited = true // it is sent right below
    isHolding.value = false
    isHalf.value = !isEnd()
    await nextTick()
    if (!isHalf.value && editing.value === form) list.value?.querySelector('form.note')?.requestSubmit()
}

/** Either button takes the place of the other one, somewhere else */
async function switchAi(isOn) {
    props.live.setAi(isOn)
    announce(isOn ? t('scribe', 'Suggestions are switched on.') : t('scribe', 'Suggestions are switched off.'))
    await nextTick()
    focusOn(root.value.querySelector('[data-ai]'))
}

// Whoever does not see the page would look for the entry in its new place
const waitingWords = computed(() => props.live.waitingFor?.value ? waitingText(props.live.waitingFor.value) : '')
watch(waitingWords, (words, before) => { if (words && (!before || props.live.waitingFor.value.hasStayed)) announce(words) })

/** They stand among everything else, under the heading of their kind: first the new ones, then every click leads to the next heading that has some */
let shownCard = null
async function showSuggestions(event) {
    if (editing.value) return // there is something more important in sight
    const added = reveal()
    markFresh(added)
    await nextTick()
    const cards = [...list.value.querySelectorAll('section')].map(section => section.querySelector('.note--suggested')).filter(Boolean)
    const place = cards.findIndex(card => card.parentElement === shownCard?.parentElement)
    shownCard = [...list.value.querySelectorAll('.note--suggested')].find(({ dataset }) => added.includes(dataset.key)) ?? cards[place + 1] ?? cards[0]
    shownCard?.scrollIntoView?.({ block: 'start' })
    // Whoever has pressed it without a mouse goes on there
    if (event?.detail === 0) focusOn(shownCard?.querySelector('.note__actions button'))
}

/** Every click leads to the next entry about which something else was said later */
let shownHint = null
const HINT_AT = 0.15 // the heading above it stays in sight
function showHint(event) {
    const hints = [...list.value.querySelectorAll('.note:not(.note--suggested) .changed')]
    shownHint = hints[hints.indexOf(shownHint) + 1] ?? hints[0]
    if (!shownHint) return
    const isWithoutMouse = event?.detail === 0
    // Title, buttons and player of the transcript stay where they are
    bringUp(shownHint.closest('.note'), HINT_AT, { isAtOnce: isWithoutMouse })
    if (isWithoutMouse) focusOn(shownHint.querySelector('button'))
}

/** They stand where the line was, behind everything else. Not behind the button for new ones: somebody has just asked for them. */
async function showHeld() {
    const ids = props.live.showHeld()
    seen.value = new Set([...seen.value, ...ids])
    await nextTick()
    const first = [...list.value.querySelectorAll('.note--suggested')].find(({ dataset }) => ids.includes(dataset.key))
    focusOn(first?.querySelector('.note__actions button') ?? list.value)
}

const root = ref(null)
/** A button is gone once its note is in the chat. Whoever works without a mouse goes on at what stands there instead. */
const allPosted = ref(null)
let pressed = null // key of the entry, or 'all'
onBeforeUpdate(() => {
    const focused = document.activeElement
    pressed = list.value?.contains(focused) ? focused.closest('[data-key]')?.dataset.key ?? 'all' : null
})
onUpdated(() => {
    if (!pressed || document.activeElement !== document.body) return
    const mark = pressed === 'all' ? allPosted.value : list.value.querySelector(`[data-key="${pressed}"] .in-chat`)
    if (mark) focusOn(mark)
})

const announcement = ref('')
/** Also if the same is said twice */
async function announce(words) {
    announcement.value = ''
    await nextTick()
    announcement.value = words
}
function announceNote(note) {
    ownText = note.text
    announce(t('scribe', 'Written down: {note}', { note: lineOf(note) }, undefined, plain))
}

/**
 * The button that had the focus is gone.
 *
 * @param {() => HTMLElement|null|undefined} findNext where whoever works without a mouse goes on, looked for once the form is gone
 */
async function close(findNext = () => null) {
    editing.value = null
    typed.value = wanted = null
    props.live.tellWriting(null)
    await nextTick()
    focusOn(findNext() ?? list.value)
}
/** The next entry begins there */
const captureButton = (kind) => cameFrom?.isConnected ? cameFrom : root.value.querySelector(`[data-capture="${kind}"]`)
/** … or the same one is changed once more */
const editButton = (note) => {
    const row = rows.value.find(row => similarity(row.note, note) === 2)
    return list.value.querySelector(`[data-key="${row?.key}"] [data-edit]`)
}
/** Back to where the form came from */
const hintButton = (note) => list.value.querySelector(`[data-key="${note.id ?? rows.value.find(row => similarity(row.note, note) === 2)?.key}"] .changed button`) ?? editButton(note)
/** Several suggestions are gone through one after the other */
function nextSuggestion() {
    const cards = () => [...list.value.querySelectorAll('.note--suggested, .note--open')]
    const place = cards().findIndex(card => card.contains(document.activeElement))
    return () => (cards()[Math.max(0, place)] ?? cards().at(-1))?.querySelector('.note__actions button') ?? root.value.querySelector('.notes__new')
}

function cancel() {
    const { note, original, change } = editing.value
    close(() => change ? hintButton(original) : original ? editButton(original) : captureButton(note.kind))
}

/** The connection of the document may be lost. Then nothing changes here either, and what somebody has typed stays. */
function canWrite() {
    const can = props.live.canWrite()
    if (!can) nextTick(() => list.value?.querySelector('[role=alert]')?.scrollIntoView?.({ block: 'nearest' }))
    return can
}

/**
 * What somebody has saved, as long as it does not stand there: the form waits for the end of a sentence, has asked whether there is
 * more, or the connection was lost. For them it is done, so it must not go with the form. Nobody sees it from the full text.
 */
let wanted = null
/**
 * They go on with something else: write it down now, with what is there of the sentence.
 *
 * @returns {boolean} false if that does not work. Then the form stays.
 */
function writeWanted() {
    // Somebody has begun to change it after all: that stays open, see goOn()
    if (!wanted || (typed.value && !isHolding.value)) return true
    if (!canWrite()) return false
    const { original, sentence } = editing.value
    const whole = original ? null : findNow(sentence)
    const words = whole && whole.text !== sentence ? writeDown({ kind: wanted.kind, text: whole.text }) : null
    write(words ? { ...wanted, text: wanted.kind === 'task' ? dateTask(words, dayOf()) : words } : wanted)
    editing.value = typed.value = wanted = null
    isHolding.value = isHalf.value = false
    props.live.tellWriting(null)
    return true
}

/** @returns {object} the note as it was written */
function write(typedNote) {
    const { note, original, isSuggestion, change } = editing.value
    removed.value = null
    const changed = original || typedNote.text === note.text ? typedNote : { ...typedNote, at: findTimeOf(typedNote, props.live.readWords()) }
    if (original && isSuggestion) ownSettled.add(original.id)
    if (!original) props.live.add(changed)
    else if (isSuggestion) props.live.accept(original, changed)
    else if (change) props.live.correct(original, changed)
    else props.live.change(original, changed)
    announceNote(changed)
    return changed
}

async function save(typedNote) {
    if (isHolding.value) return
    wanted = typedNote
    if (!canWrite()) return
    if (isUnfinished(typedNote)) return waitForEnd(typedNote)
    const { note, original, isSuggestion } = editing.value
    const next = nextSuggestion()
    const changed = write(typedNote)
    await close(!original ? () => captureButton(note.kind) : isSuggestion ? next : () => editButton(changed))
    // It may stand under another heading now
    const row = rows.value.find(({ note }) => similarity(note, changed) === 2)
    list.value.querySelector(`[data-key="${row?.key}"]`)?.scrollIntoView?.({ block: 'nearest' })
    showFocused()
}

/** Somebody may be writing something else: that stays, and so does the cursor */
async function goOn(next) {
    if (!typed.value && !wanted) return close(next)
    await nextTick()
    focusOn(list.value.querySelector('form textarea'))
}

function accept(suggestion) {
    if (!canWrite()) return
    writeWanted()
    const next = nextSuggestion()
    dropped.value = []
    checked.value = null
    ownSettled.add(suggestion.id)
    props.live.accept(suggestion)
    announceNote(suggestion)
    goOn(next)
}

function dismiss(suggestion) {
    writeWanted()
    const next = nextSuggestion()
    removed.value = checked.value = null
    dropped.value = [traceOf(suggestion, suggestions.value, true)]
    ownSettled.add(suggestion.id)
    props.live.dismiss(suggestion)
    announce(droppedText(dropped.value[0]))
    // Behind the last one there is nothing to go on with
    goOn(() => next() ?? list.value.querySelector('[data-dropped] button'))
}
function undismiss({ note }) {
    writeWanted()
    dropped.value = []
    ownSettled.delete(note.id)
    broughtBack = note.id
    // Not behind the button for new ones
    seen.value = new Set([...seen.value, note.id])
    props.live.undismiss(note)
    goOn(() => list.value.querySelector(`[data-key="${note.id}"] .note__actions button`))
}

async function remove() {
    if (!canWrite()) return
    const { original, key, place } = editing.value
    props.live.remove(original)
    removed.value = { key, note: original, place }
    close(() => gone.value?.[0])
}

const isSameEntry = (a, b) => a.id !== undefined ? a.id === b.id : similarity(a, b) === 2
/** They have dropped it later. The hint is there again if somebody brings it back. */
function removeDropped({ note, key, place }) {
    if (note.id !== undefined) return dismiss(note)
    if (!canWrite()) return
    writeWanted()
    checked.value = null
    dropped.value = []
    props.live.remove(note)
    removed.value = { key, note, place }
    announce(removedText(removed.value))
    goOn(() => gone.value?.[0])
}
/** { note, height }: an entry that is right as it stands there, until something else is done */
const checked = shallowRef(null)
function leaveAsIs({ note }, height) {
    writeWanted()
    removed.value = null
    checked.value = { note, height }
    props.live.leaveAsIs(note)
    announce(t('scribe', 'Checked by you'))
    goOn(() => note.id !== undefined ? list.value.querySelector(`[data-key="${note.id}"] .note__actions button`) : editButton(note))
}
// Whoever does not see the page gets to know about it. Not at the beginning: then all of it is there already.
watch(props.live.changes, (now, before) => {
    const isKnown = ({ note }) => before.some(other => isSameEntry(note, other.note))
    const news = now.find(change => !isKnown(change))
    if (news) announce(t('scribe', 'Something else was said later about this entry: {note}', { note: lineOf(news.note) }, undefined, plain))
})

function bringBack() {
    if (!canWrite()) return
    const { note } = removed.value
    writeWanted()
    props.live.bringBack(note)
    removed.value = null
    announceNote(note)
    goOn(() => editButton(note))
}

// A failure has an alert of its own
watch(() => props.isPosting, (is, was) => { if (was && !is && !props.hasPostFailed) announce(t('scribe', 'It is in the chat now.')) })

onBeforeUnmount(() => props.live.tellWriting(null))

/** Somebody has asked for this entry elsewhere, see PersonCard */
async function showNote(wanted) {
    await nextTick()
    const row = rows.value.find(({ note }) => similarity(note, wanted) === 2)
    const card = row && list.value.querySelector(`[data-key="${row.key}"]`)
    if (!card) return
    card.scrollIntoView?.({ block: 'center' })
    markElement(card.querySelector('.note__text') ?? card)
    focusOn(card.querySelector('[data-edit]') ?? list.value)
}

defineExpose({
    showSuggestions,
    showHint,
    showNote,
    /** ID of the suggestion somebody has a form open for */
    editedId: computed(() => editing.value?.isSuggestion ? editing.value.original?.id ?? null : null),
    isEditing: computed(() => editing.value !== null),
    /** @param {object} unsaved what unsaved() has told before */
    async resume({ note, original, suggestion, change }) {
        await open(original ?? suggestion ?? note, original ?? suggestion, !original)
        editing.value = { ...editing.value, key: `form ${++count}`, note, alternatives: [], change }
        if (change) showAround(change)
        typed.value = note
    },
    /** Open the form for something of this kind */
    capture,
    /** Back to the form in which something is typed */
    goOn,
    /** Close a form nobody has typed anything in. The focus goes elsewhere. */
    leave() {
        if (!editing.value || typed.value || wanted) return
        editing.value = null
        props.live.tellWriting(null)
    },
    /**
     * The call may end while somebody is writing.
     *
     * @returns {{note: object, original: object|null, suggestion: object|null}|null} the note this corrects,
     *   or the suggestion it comes from; neither if somebody writes down something new
     */
    unsaved() {
        // Whoever waits for the end of a sentence wants to keep it as well
        const note = typed.value ?? (editing.value && wanted)
        if (!note) return null
        const { original, isSuggestion, change } = editing.value
        const isInName = document.activeElement?.matches('[role=combobox]') && list.value?.contains(document.activeElement)
        return { note, original: isSuggestion ? null : original, suggestion: isSuggestion ? original : null, ...(change ? { change } : {}), ...(isInName ? { field: 'person' } : {}) }
    },
    hasFocus: () => root.value?.contains(document.activeElement) ?? false,
})

const droppedText = ({ note, isOwn }) => isOwn
    ? t('scribe', 'Dismissed: {note}', { note: lineOf(note) }, undefined, plain)
    : t('scribe', 'Has just been dismissed: {note}', { note: lineOf(note) }, undefined, plain)
/** Whoever has done it: maybe the same person, in the text */
const removedText = ({ note, isFromOthers }) => isFromOthers
    ? t('scribe', 'Has just been removed: {note}', { note: lineOf(note) }, undefined, plain)
    : t('scribe', 'Removed: {note}', { note: lineOf(note) }, undefined, plain)
const clock = (date) => new Intl.DateTimeFormat(document.documentElement.lang || undefined, { hour: '2-digit', minute: '2-digit' }).format(date)
const plain = { escape: false, sanitize: false }
const botText = computed(() => t('scribe', 'The bot “{name}” is active here and takes everything over into its summary.', { name: props.summaryBot }, undefined, plain))
const aiText = props.inApp
    ? t('scribe', 'The AI set up in {platform} can suggest decisions, tasks and notes. It gets the text every few minutes, and once more after the recording.', { platform: platformName() }, undefined, plain)
    : t('scribe', 'The AI set up in {platform} can suggest decisions, tasks and notes. It gets the text every few minutes, and once more after the call.', { platform: platformName() }, undefined, plain)
</script>

<style scoped>
.notes {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
}
.notes__list {
    flex: 1;
    min-height: 0;
    --space-below: 12px; /* for NoteCard */
    overflow-y: auto;
    padding: 4px 8px var(--space-below);
    /* The buttons of the form stay at the bottom, whoever writes has to see the text above them */
    scroll-padding-block: 4px 60px;
}
/* See keepPlace() */
.notes__list::before,
.notes__list::after {
    content: '';
    display: block;
    height: var(--gap-top, 0);
}
.notes__list::after {
    height: var(--gap-bottom, 0);
}
.notes__list:focus-visible,
.notes__dropped {
    margin: 0;
    padding: 10px 12px;
    align-content: center;
}
.notes__removed:focus-visible,
.notes__more > p:focus-visible {
    /* Only with the keyboard: whoever has no mouse has to see where they are */
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
    border-radius: var(--border-radius-element, 8px);
}
.notes__hint.notes__checked {
    flex-basis: 100%;
    margin: 4px 0 0; /* as the hint has it */
}
.notes section {
    display: flex;
    flex-direction: column;
    gap: 8px;
    margin-bottom: 16px;
}
/* The heading above it stays in sight */
.note--suggested {
    scroll-margin-block-start: 28px;
}
/* Nothing moves for that, only the background fades */
.note--fresh {
    border-radius: var(--border-radius-element, 8px);
    background: var(--color-primary-element-light);
    animation: note-fresh 4s ease-in;
}
@keyframes note-fresh {
    from {
        background: var(--color-primary-element-light);
    }
    to {
        background: transparent;
    }
}
@media (prefers-reduced-motion: reduce) {
    .note--fresh {
        animation: none;
    }
}
.notes h4 {
    margin: 0;
    font-size: 1em;
    font-weight: 600;
}
.notes__footer {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    padding: 9px 8px 12px;
    border-top: 1px solid var(--color-border);
}
.notes__buttons {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
}
.notes__more {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    margin-top: 20px;
}
.notes p {
    margin: 0;
}
.notes__hint {
    color: var(--color-text-maxcontrast);
    font-size: .95em;
}
.notes__hint button {
    display: inline;
    min-height: 0;
    margin: 0;
    padding: 2px;
    border: 0;
    border-radius: 4px;
    background: none;
    color: inherit;
    font: inherit;
    text-decoration: underline;
}
.notes__hint button:hover,
.notes__hint button:focus-visible {
    color: var(--color-main-text);
}
.notes__hint button:focus-visible {
    outline: 2px solid var(--color-main-text);
}
</style>
