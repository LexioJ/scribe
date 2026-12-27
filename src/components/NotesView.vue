<template>
    <div ref="root" class="notes">
        <p class="hidden-visually" role="status">{{ announcement }}</p>
        <div ref="list" class="notes__list" tabindex="-1" :aria-label="t('scribe', 'Overview')" @pointerdown="isTouched = true" @keydown="isTouched = true">
            <p v-if="!groups.length" class="notes__hint">
                {{ t('scribe', 'Nothing has been written down yet. What you accept here stands at the top of the shared transcript.') }}
            </p>
            <section v-for="{ kind, entries } in groups" :key="kind">
                <h4>{{ kindTitle(kind) }}</h4>
                <template v-for="entry in entries" :key="entry.key">
                    <!-- Where it stood, so that nothing moves away from under the mouse -->
                    <p v-if="entry.isRemoved" ref="gone" class="notes__removed notes__hint" tabindex="-1">
                        {{ removedText(entry) }}
                        <NcButton variant="tertiary" @click="bringBack">{{ t('scribe', 'Undo') }}</NcButton>
                    </p>
                    <p v-else-if="entry.isDropped" class="notes__dropped notes__hint" :style="{ minHeight: `${entry.height}px` }">{{ droppedText(entry) }}</p>
                    <NoteCard
                        v-else
                        :data-key="entry.key"
                        :note="entry.note"
                        :is-suggestion="entry.isSuggestion"
                        :class="{ 'note--fresh': fresh.includes(entry.key) }"
                        :is-editing="entry.isEditing"
                        :is-new="entry.isEditing && !editing.original"
                        :people="people"
                        :quote="entry.isEditing ? said.quote : ''"
                        :said-at="entry.isEditing ? said.at : null"
                        :is-catching-up="entry.isEditing && isCatchingUp"
                        :speaker="entry.isEditing ? editing.speaker : ''"
                        :day="entry.isEditing ? editing.day : null"
                        :settled-as="entry.isEditing && entry.isSuggestion && editing.original ? live.settledAs(editing.original) : null"
                        :chat-state="entry.isSuggestion ? null : live.chatState(entry.note)"
                        :is-posting="!entry.isSuggestion && isUnderWay(entry.note)"
                        :twin="entry.isEditing ? twin : null"
                        :alternatives="entry.isEditing && !typed ? editing.alternatives : undefined"
                        :others="entry.isEditing && isShared ? live.others.value : null"
                        :can-edit="!typed"
                        @choose="choose"
                        @post="$emit('post', [entry.note])"
                        @goto="$emit('goto', $event)"
                        @accept="accept(entry.note)"
                        @edit="edit(entry)"
                        @dismiss="dismiss(entry.note)"
                        @remove="remove"
                        @cancel="cancel"
                        @typing="follow"
                        @save="save" />
                    <NcNoteCard v-if="entry.isEditing && live.hasFailed.value" type="error" role="alert">{{ t('scribe', 'This did not work just now. Nothing was changed.') }}</NcNoteCard>
                </template>
            </section>
            <NcNoteCard v-if="live.hasFailed.value && !editing" type="error" role="alert">{{ t('scribe', 'This did not work just now. Nothing was changed.') }}</NcNoteCard>
            <NcNoteCard v-else-if="live.isWaiting.value" type="warning" role="status">{{ t('scribe', 'The server does not answer. Your changes are caught up as soon as it does.') }}</NcNoteCard>
            <template v-if="!isClosing && !editing">
                <div v-if="live.notes.value.length" class="notes__more">
                    <NcNoteCard v-if="hasPostFailed" type="error" role="alert">{{ t('scribe', 'The message could not be sent.') }}</NcNoteCard>
                    <p v-if="!live.unsent.value.length" ref="allPosted" class="notes__hint" tabindex="-1">{{ allPostedText(live.notes.value, live.chatState) }}</p>
                    <template v-else>
                        <NcButton :aria-busy="isPosting" :title="live.unsent.value.length > 1 ? t('scribe', 'In a single message') : undefined" @click="$emit('post')">{{ live.unsent.value.length > 1 ? t('scribe', 'Post all in the chat ({count})', { count: live.unsent.value.length }) : t('scribe', 'Post in the chat ({count})', { count: 1 }) }}</NcButton>
                        <p v-if="summaryBot" class="notes__hint">{{ botText }}</p>
                    </template>
                </div>
                <div v-if="live.hasAi.value && live.aiState.value === 'off'" class="notes__more">
                    <p class="notes__hint">
                        {{ aiText }}
                        {{ isShared ? t('scribe', 'Those who work on it see them too.') : t('scribe', 'Others only see what you accept.') }}
                    </p>
                    <NcButton data-ai @click="switchAi(true)">{{ t('scribe', 'Switch on suggestions') }}</NcButton>
                </div>
            </template>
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
        <footer v-else-if="!editing" class="notes__footer">
            <slot name="way-out" />
            <!-- Above everything else, so that the buttons stay where they are when it comes or goes -->
            <SourceWarning v-if="warning" class="notes__warning" :text="warning" />
            <p v-if="live.hasAi.value && live.aiState.value !== 'off'" class="notes__hint">
                <template v-if="live.aiState.value === 'working'">{{ t('scribe', 'The AI is reading the text …') }}</template>
                <template v-else-if="live.aiState.value === 'failed'">
                    {{ t('scribe', 'The AI did not answer.') }}
                    <button type="button" @click="live.refresh">{{ t('scribe', 'Try again') }}</button>
                </template>
                <template v-else-if="live.answeredAt.value">
                    <button v-if="listed.length" type="button" @click="showSuggestions">{{ listed.length > 1 ? t('scribe', '{count} suggestions of the AI', { count: listed.length }) : t('scribe', 'One suggestion of the AI') }}</button>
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

            <OthersWriting :others="live.others.value" />
            <!-- Right above the four buttons, so that it stays where it is as well -->
            <NcButton v-if="waiting.length" class="notes__new" wide @click="showSuggestions">
                <template #icon><SuggestionIcon :size="18" /></template>
                {{ waiting.length > 1 ? t('scribe', 'Show {count} new suggestions', { count: waiting.length }) : t('scribe', 'Show the new suggestion') }}
            </NcButton>
            <KindButtons :label="t('scribe', 'Write down the following:')" @choose="capture" />
        </footer>
    </div>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onBeforeUpdate, onUpdated, ref, shallowRef, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcNoteCard } from '@nextcloud/vue'
import SuggestionIcon from 'vue-material-design-icons/CreationOutline.vue'
import KindButtons from './KindButtons.vue'
import NoteCard from './NoteCard.vue'
import OthersWriting from './OthersWriting.vue'
import SourceWarning from './SourceWarning.vue'
import { useSteadyFocus } from '../composables/useSteadyFocus.js'
import { allPostedText } from '../utils/chatSummary.js'
import { splitDue, withDue } from '../utils/due.js'
import { KINDS, kindTitle } from '../utils/noteKinds.js'
import { findSaid, findTimeOf, findTwin, keepRows, lineOf, quoteFor, similarity, speakerFor } from '../utils/notes.js'
import { platformName } from '../utils/platform.js'
import { phrase } from '../utils/phrase.js'
import { isSameSentence, latestFor, soundsLike } from '../utils/proposal.js'
import { nameWeeks } from '../utils/weeks.js'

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
})
/**
 * post: with a list of notes, or without for all that are not in the chat yet.
 * edit: a form was opened.
 */
const emit = defineEmits(['edit', 'goto', 'post', 'finish', 'back'])

const list = ref(null)
useSteadyFocus(list)
/**
 * { key, note, original, isSuggestion, place, speaker, day, alternatives }; the original is null for a new note,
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
    if (!now || editing.value.original) return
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
    return findTwin(typed.value ?? note, props.live.notes.value)
})
let isTouched = false // somebody works with the form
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
const listed = computed(() => props.live.suggestions.value.filter(isSeen))
const waiting = computed(() => props.live.suggestions.value.filter(suggestion => !isSeen(suggestion)))
/** @returns {Array<string>} the IDs of those that were waiting */
function reveal() {
    const ids = waiting.value.map(({ id }) => id)
    if (ids.length) seen.value = new Set(props.live.suggestions.value.map(({ id }) => id))
    return ids
}
watch([props.live.suggestions, () => props.isShown], () => {
    const canMove = rows.value.length || listed.value.length || editing.value
    if (!props.isShown || !canMove || Date.now() - openedAt < ARRIVAL_MS) reveal()
}, { immediate: true, flush: 'sync' })
const inOrder = (suggestions) => suggestions.toSorted((a, b) => a.at - b.at)
/**
 * { note, key, height, followers }: what somebody else has dismissed. It leaves a line in its place until this user goes on.
 * Before, it vanished without a word, and the list moved. followers: the keys of those that stood behind it
 */
const dropped = shallowRef([])
const ownSettled = new Set() // IDs of those this user has accepted or dismissed
watch(props.live.suggestions, (now, before) => {
    const isIn = (all, { id }) => all.some(other => other.id === id)
    const lost = before.filter(note => isSeen(note) && !isIn(now, note) && !ownSettled.has(note.id) && note.id !== editing.value?.original?.id && props.live.settledAs(note) === 'dismissed')
    if (props.isShown && lost.length) {
        const order = inOrder(before).map(({ id }) => id)
        dropped.value = [...dropped.value, ...lost.map(note => ({
            note, key: note.id, followers: order.slice(order.indexOf(note.id) + 1),
            height: list.value?.querySelector(`[data-key="${note.id}"]`)?.offsetHeight ?? 0,
        }))]
        announce(droppedText(dropped.value.at(-1)))
    }
    // Whoever does not see the page gets to know that there are new ones
    const count = now.filter(note => !isIn(before, note)).length
    if (count) announce(t('scribe', 'New suggestions: {count}', { count }))
})
watch(() => props.isShown, () => { dropped.value = [] })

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

/** As people write it. Sometimes only the answer says until when. */
function writeDown({ kind, text, due }) {
    const words = phrase(kind, text)
    return nameWeeks(due ? withDue(splitDue(words).text, due) : words, new Date())
}

async function open(proposed, original, isSuggestion, place = null) {
    // What the AI suggests, and what people have written, is no spoken language
    const note = original ? proposed : { ...proposed, text: writeDown(proposed) }
    emit('edit')
    removed.value = null
    dropped.value = []
    typed.value = null
    isTouched = false
    const passages = note.text ? props.live.readWords() : []
    editing.value = { key: `form ${++count}`, note, original, isSuggestion, place, speaker: speakerFor(note, passages), day: new Date(), alternatives: original ? [] : listOthers(proposed) }
    said.value = { at: note.at, quote: quoteFor(proposed, passages) }
    isCatchingUp.value = false
    props.live.tellWriting(note)
    await nextTick()
}

const MAX_OTHERS = 3
const listOthers = ({ kind, text }) => props.live.recent(kind).filter(sentence => sentence.text !== text).slice(0, MAX_OTHERS)
/** Not the proposed sentence, but this one */
const choose = ({ text, person, at }) => open({ kind: editing.value.note.kind, text, person, at }, null, true)

const edit = ({ note, isSuggestion, place }) => open(note, note, isSuggestion, place)

/** The finished text of a sentence comes a second or two after the voice. What comes later was said after somebody pressed the button. */
const SOON_MS = 2500
/** … and with many people in the call the rest of a sentence takes longer */
const REST_MS = 8000
const isCatchingUp = ref(false)
const LOOK_MS = 200
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

async function capture(kind) {
    // If the text is far behind, nothing that comes now is about this
    const isWaiting = !props.live.isSettled() && !props.live.isLate.value
    const find = () => latestFor(kind, props.live.readPassages(), props.people.map(({ name }) => name))
    const before = find().text
    const proposed = props.live.latest(kind)
    const isMeant = soundsLike(kind, proposed.text)
    // The text of somebody else may be late as well, or an answer that is no question
    const isIt = ({ text, at }) => text && text !== before && (Math.abs(at - proposed.at) < 2
        // Nothing has sounded like it so far, and now something does
        || (!isMeant && soundsLike(kind, text))
        // Without any proposal the last one is written down already
        || ((!proposed.text || proposed.text === before || isSameSentence(text, proposed.text)) && (!isMeant || soundsLike(kind, text))))
    // … but the end of this one belongs to it, however late it comes
    const isRest = ({ text, at }) => text && text !== before && Math.abs(at - proposed.at) < 2 && isSameSentence(text, proposed.text)
    await open(proposed, null, true)
    const form = editing.value
    isCatchingUp.value = isWaiting
    for (const begin = Date.now(); isWaiting && Date.now() < begin + REST_MS;) {
        await sleep(LOOK_MS)
        if (editing.value !== form) return // open() and close() have taken care of it
        const isSoon = Date.now() < begin + SOON_MS
        isCatchingUp.value = isSoon
        // Nobody loses what they are about to write, or has to come back from the chat
        if (typed.value || isTouched || !list.value?.contains(document.activeElement)) break
        const found = find()
        if (isSoon ? isIt(found) : isRest(found)) return open({ kind, text: found.text, person: kind === 'task' ? found.person : '', at: found.at, due: found.due }, null, true)
    }
    isCatchingUp.value = false
}

/** Either button takes the place of the other one, somewhere else */
async function switchAi(isOn) {
    props.live.setAi(isOn)
    announce(isOn ? t('scribe', 'Suggestions are switched on.') : t('scribe', 'Suggestions are switched off.'))
    await nextTick()
    root.value.querySelector('[data-ai]')?.focus({ preventScroll: true })
}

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
    if (event?.detail === 0) shownCard?.querySelector('.note__actions button').focus({ preventScroll: true })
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
    mark?.focus({ preventScroll: true })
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
    typed.value = null
    props.live.tellWriting(null)
    await nextTick()
    ;(findNext() ?? list.value).focus({ preventScroll: true })
}
/** The next entry begins there */
const captureButton = (kind) => root.value.querySelector(`[data-capture="${kind}"]`)
/** … or the same one is changed once more */
const editButton = (note) => {
    const row = rows.value.find(row => similarity(row.note, note) === 2)
    return list.value.querySelector(`[data-key="${row?.key}"] [data-edit]`)
}
/** Several suggestions are gone through one after the other */
function nextSuggestion() {
    const cards = () => [...list.value.querySelectorAll('.note--suggested, .note--open')]
    const place = cards().findIndex(card => card.contains(document.activeElement))
    return () => (cards()[Math.max(0, place)] ?? cards().at(-1))?.querySelector('.note__actions button') ?? root.value.querySelector('.notes__new')
}

function cancel() {
    const { note, original } = editing.value
    close(() => original ? editButton(original) : captureButton(note.kind))
}

/** The connection of the document may be lost. Then nothing changes here either, and what somebody has typed stays. */
function canWrite() {
    const can = props.live.canWrite()
    if (!can) nextTick(() => list.value?.querySelector('[role=alert]')?.scrollIntoView?.({ block: 'nearest' }))
    return can
}

async function save(typedNote) {
    if (!canWrite()) return
    const { note, original, isSuggestion } = editing.value
    removed.value = null
    const next = nextSuggestion()
    const changed = original || typedNote.text === note.text ? typedNote : { ...typedNote, at: findTimeOf(typedNote, props.live.readWords()) }
    if (original && isSuggestion) ownSettled.add(original.id)
    if (!original) props.live.add(changed)
    else if (isSuggestion) props.live.accept(original, changed)
    else props.live.change(original, changed)
    announceNote(changed)
    await close(!original ? () => captureButton(note.kind) : isSuggestion ? next : () => editButton(changed))
    // It may stand under another heading now
    const row = rows.value.find(({ note }) => similarity(note, changed) === 2)
    list.value.querySelector(`[data-key="${row?.key}"]`)?.scrollIntoView?.({ block: 'nearest' })
}

/** Somebody may be writing something else: that stays, and so does the cursor */
async function goOn(next) {
    if (!typed.value) return close(next)
    await nextTick()
    list.value.querySelector('form textarea')?.focus({ preventScroll: true })
}

function accept(suggestion) {
    if (!canWrite()) return
    const next = nextSuggestion()
    dropped.value = []
    ownSettled.add(suggestion.id)
    props.live.accept(suggestion)
    announceNote(suggestion)
    goOn(next)
}

function dismiss(suggestion) {
    const next = nextSuggestion()
    dropped.value = []
    ownSettled.add(suggestion.id)
    props.live.dismiss(suggestion)
    goOn(next)
}

async function remove() {
    if (!canWrite()) return
    const { original, key, place } = editing.value
    props.live.remove(original)
    removed.value = { key, note: original, place }
    close(() => gone.value?.[0])
}

function bringBack() {
    if (!canWrite()) return
    const { note } = removed.value
    props.live.bringBack(note)
    removed.value = null
    announceNote(note)
    goOn(() => editButton(note))
}

// A failure has an alert of its own
watch(() => props.isPosting, (is, was) => { if (was && !is && !props.hasPostFailed) announce(t('scribe', 'It is in the chat now.')) })

onBeforeUnmount(() => props.live.tellWriting(null))

defineExpose({
    showSuggestions,
    /** Open the form for something of this kind */
    capture,
    /**
     * The call may end while somebody is writing.
     *
     * @returns {{note: object, original: object|null, suggestion: object|null}|null} the note this corrects,
     *   or the suggestion it comes from; neither if somebody writes down something new
     */
    unsaved() {
        if (!typed.value) return null
        const { original, isSuggestion } = editing.value
        return { note: typed.value, original: isSuggestion ? null : original, suggestion: isSuggestion ? original : null }
    },
})

const droppedText = ({ note }) => t('scribe', 'Has just been dismissed: {note}', { note: lineOf(note) }, undefined, plain)
/** Whoever has done it: maybe the same person, in the text */
const removedText = ({ note, isFromOthers }) => isFromOthers
    ? t('scribe', 'Has just been removed: {note}', { note: lineOf(note) }, undefined, plain)
    : t('scribe', 'Removed: {note}', { note: lineOf(note) }, undefined, plain)
const clock = (date) => new Intl.DateTimeFormat(document.documentElement.lang || undefined, { hour: '2-digit', minute: '2-digit' }).format(date)
const plain = { escape: false, sanitize: false }
const botText = computed(() => t('scribe', 'The bot “{name}” is active here and takes everything over into its summary.', { name: props.summaryBot }, undefined, plain))
const aiText = t('scribe', 'The AI set up in {platform} can suggest decisions, tasks and notes. It gets the text every few minutes, and once more after the call.', { platform: platformName() }, undefined, plain)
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
