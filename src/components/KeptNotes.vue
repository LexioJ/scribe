<template>
    <NotesList
        ref="list"
        :notes="notes"
        :people="people"
        :day="new Date(transcript.started * 1000)"
        :chat-state="chatState"
        :is-under-way="isUnderWay"
        :has-failed="hasPostFailed"
        :amend="amend"
        :later="later"
        :open-count="block?.isShown ? block.count : null"
        :others="kept.sharedId !== null ? session.notes.others.value : null"
        :waiting="session.notes.waitingFor.value"
        :lost="session.notes.lost.value"
        @writing="tellWriting"
        @review="block.show()"
        @edit="restore"
        @post="list => $emit('busy', post(list))" />
    <SaveWarning v-if="hasSaveFailed" :save-again="session.saveAgain" :get-text="session.getText" />
    <OpenSuggestions
        ref="block"
        :suggestions="suggestions"
        :held-count="heldCount"
        :show-held="showHeld"
        :ai-state="isRestored ? session.notes.aiState.value : 'waiting'"
        :has-rest="hasRest"
        :is-shared="kept.sharedId !== null"
        :people="people"
        :day="new Date(transcript.started * 1000)"
        :read-words="session.notes.readWords"
        :settled-as="session.notes.settledAs"
        :accept="accept"
        :dismiss="dismiss"
        :undismiss="undismiss"
        :later="later"
        :is-looked-through="look?.state === 'done'"
        @edit="lookUp"
        @read="readRest"
        @skip="session.notes.skipRest" />
    <LookThrough
        v-if="hasAi && look?.state !== 'off' && !hasRest && !(isRestored && session.notes.aiState.value === 'working')"
        in-talk
        :run="look"
        :has-title="!block?.isShown"
        :hint-count="isRestored ? session.notes.entryChanges.value.length : 0"
        :is-shared="kept.sharedId !== null"
        @start="lookThrough"
        @cancel="session.look.cancel(transcript.id)"
        @show-hint="list.showHint($event)"
        @shown="block.show()" />
    <MinutesButton v-if="isLongList" :transcript="transcript" />
    <!-- To read the document once more. Nobody has to see that. -->
    <div ref="container" hidden />
</template>

<script setup>
import { computed, onMounted, provide, ref, shallowRef } from 'vue'
import { getCurrentUser } from '@nextcloud/auth'
import LookThrough from './LookThrough.vue'
import MinutesButton from './MinutesButton.vue'
import NotesList from './NotesList.vue'
import OpenSuggestions from './OpenSuggestions.vue'
import SaveWarning from './SaveWarning.vue'
import { useCallSession } from '../composables/useCallSession.js'
import { useLongList } from '../composables/useLongList.js'
import { usePostNotes } from '../composables/usePostNotes.js'
import { useTranscriptFiles } from '../composables/useTranscriptFiles.js'
import { openConversation } from '../talk/talkCall.js'
import { changeFor } from '../utils/changedLater.js'
import { warn } from '../utils/logger.js'
import { findInChat } from '../utils/notes.js'

/** The overview after the user has left the conversation or loaded the page anew */
const props = defineProps({
    token: { type: String, required: true },
    /** The call as the server tells it */
    transcript: { type: Object, required: true },
    /** See findKeptNotes() */
    kept: { type: Object, required: true },
    /** An AI is set up for texts */
    hasAi: { type: Boolean, default: false },
})
/** busy: with a promise that never rejects. Leave the user time for it. */
const emit = defineEmits(['busy'])

const conversation = openConversation(props.token)
// It is only read once more: nothing is recognized and no file is made
const user = getCurrentUser()
const session = useCallSession({ user, files: useTranscriptFiles({ userId: user.uid, folder: '' }) })
const { hasSaveFailed } = session
const { isUnderWay, hasPostFailed, post } = usePostNotes({ session, conversation, prepare: restore })
const container = ref(null)
const block = ref(null)
const list = ref(null)

// The server is only asked once somebody does something
const isRestored = ref(false)
const people = shallowRef([])
const notes = computed(() => isRestored.value ? session.notes.notes.value : props.kept.notes)
const suggestions = computed(() => isRestored.value ? session.notes.suggestions.value : props.kept.suggestions.filter(({ isHeld }) => !isHeld))
const heldCount = computed(() => isRestored.value ? session.notes.heldCount.value : props.kept.suggestions.filter(({ isHeld }) => isHeld).length)
const isLongList = useLongList(() => notes.value.length + suggestions.value.length)
const hasRest = computed(() => isRestored.value ? session.notes.hasRest.value : props.kept.hasRest)
const inChat = computed(() => findInChat(props.kept.notes, props.kept.sent))
const chatState = (note) => isRestored.value ? session.notes.chatState(note) : inChat.value.get(note) ?? null

async function restore() {
    if (isRestored.value) return
    const { id: fileId, title } = props.transcript
    session.restore({ call: conversation, file: { fileId, title }, sharedId: props.kept.sharedId, container: container.value })
    isRestored.value = true
    // For mentions in tasks; without them the names are enough
    await conversation.loadPeople().catch(err => warn('Could not load the names', err))
    people.value = conversation.listPeople()
    session.notes.lookForPeople(people.value)
}
provide('scribeAccounts', session.notes)

/** Everything that changes something: whoever leaves the conversation waits for it, but it does not wait for the names */
const afterRestore = (change) => (...args) => {
    restore()
    const work = change(...args)
    emit('busy', work)
    return work
}
/** Only for a form that is open: then the notes are needed anyway */
function tellWriting(about) {
    if (about) restore()
    if (isRestored.value) session.notes.tellWriting(about)
}
const amend = afterRestore(session.amend)
const accept = afterRestore(session.accept)
const dismiss = afterRestore(session.notes.dismiss)
const undismiss = afterRestore(session.notes.undismiss)
const later = {
    of: note => isRestored.value ? session.notes.changeOf(note) : changeFor(props.kept.changed ?? [], note),
    correct: afterRestore(session.correct),
    leave: afterRestore(session.notes.leaveAsIs),
}
/** The form shows what was said. That stands only in the document. */
function lookUp() {
    restore()
    if (!session.notes.readWords().length) session.reread()
}
/** What is known about a reading by the AI, maybe from before the page was loaded anew. Its answers need the document. */
const look = computed(() => session.look.runs.get(props.transcript.id) ?? null)
onMounted(() => { if (['reading', 'ready'].includes(session.look.find(props.transcript.id)?.state)) restore() })
function lookThrough() {
    restore()
    // Until the document is read. Whoever goes to another conversation meanwhile has asked for it all the same.
    emit('busy', session.lookThrough())
}
function showHeld() {
    restore()
    return session.notes.showHeld()
}
/** Nobody waits for the AI, and the AI not for the names. If somebody leaves, the next visit offers it again. */
function readRest() {
    restore()
    session.readRest()
}
</script>
