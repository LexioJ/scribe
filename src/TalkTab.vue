<template>
    <p class="hidden-visually" role="status">{{ announcement }}</p>
    <NcNoteCard v-if="hasLoadFailed" type="error" role="alert">
        {{ t('scribe', 'Scribe could not be loaded. Please load the page again.') }}
    </NcNoteCard>
    <TalkApp
        v-if="current"
        ref="app"
        :key="current.id"
        :call="current.call"
        :room="current.room"
        :page="page"
        @gone="leave"
        @progress="follow">
        <template #result="result">
            <CallTranscript is-plain :transcript="describe(result)" :share="share" />
        </template>
        <template #next="result">
            <MinutesButton :transcript="describe(result)" />
        </template>
    </TalkApp>

    <CallTranscripts
        v-if="!isBusy && listed.length"
        :heading="current ? t('scribe', 'Earlier transcripts') : t('scribe', 'Transcripts of this conversation')"
        :transcripts="listed"
        :has-more="hasMore"
        :opens-first="!current"
        :share="share"
        @more="loadMore">
        <template #default="{ transcript }">
            <KeptNotes v-if="kept.has(transcript.id)" :token="token" :transcript="transcript" :kept="kept.get(transcript.id)" :has-ai="hasAi" @busy="waitFor" />
        </template>
    </CallTranscripts>
</template>

<script setup>
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcNoteCard } from '@nextcloud/vue'
import CallTranscript from './components/CallTranscript.vue'
import CallTranscripts from './components/CallTranscripts.vue'
import MinutesButton from './components/MinutesButton.vue'
import { useCallInfo } from './composables/useCallInfo.js'
import { useCallTranscripts } from './composables/useCallTranscripts.js'
import { keepPlace } from './talk/keepPlace.js'
import { findKeptNotes } from './talk/keptNotes.js'
import { offerChanges } from './utils/changesElsewhere.js'
import { announcement } from './utils/announce.js'
import { loadWithOwnMessage } from './utils/updates.js'

// Most people only want to read, and need neither the editor nor speech recognition
const hasLoadFailed = ref(false) // e.g. after an update of Scribe while the page was open
const lazy = (load) => defineAsyncComponent(() => loadWithOwnMessage(load).catch((err) => {
    hasLoadFailed.value = true
    throw err
}))
const TalkApp = lazy(() => import('./TalkApp.vue'))
const KeptNotes = lazy(() => import('./components/KeptNotes.vue'))

/** Scribe in one conversation: its transcripts, and the call as long as the user takes part */
const props = defineProps({
    token: { type: String, required: true },
    /** Scribe's places on the page of Talk */
    page: { type: Object, required: true },
    /** What is known about the transcripts already, see findTranscripts() */
    first: { type: Object, default: null },
})
/** There is nothing to show any more */
const emit = defineEmits(['empty'])

const { transcripts, hasMore, load, loadMore, share } = useCallTranscripts(props.token, props.first ?? undefined)
if (!props.first) load()

/** Look what is new. Without a call and without transcripts there is no reason to stay. */
async function refresh() {
    await load()
    if (!current.value && !transcripts.value.length) emit('empty')
}

// The call
const app = ref(null)
const current = shallowRef(null) // { id, call, room, onGone }
const state = ref('idle')
const fileId = ref(null)
const isBusy = computed(() => ['connecting', 'recording', 'finishing'].includes(state.value))
let count = 0
/** The next conversation does not wait longer for a slow server */
const PATIENCE_MS = 15_000
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms))

/** Notes on their way into the chat or into the document, see KeptNotes */
const underWay = new Set()
function waitFor(work) {
    underWay.add(work)
    work.then(() => underWay.delete(work))
}

/** Nothing gets lost when the user goes on */
async function finish() {
    await app.value?.stop({ isLeaving: true })
    await Promise.race([Promise.all([app.value?.idle(), ...underWay]), sleep(PATIENCE_MS)])
}

/** @param {{call: object, room: object, onGone: () => void}} options */
async function enterCall(options) {
    await finish()
    state.value = 'idle'
    current.value = { id: ++count, ...options }
}

function follow(newState, newFileId) {
    state.value = newState
    fileId.value = newFileId
    if (newState === 'done') load()
}

/** The user has left the call, and there is no result. Somebody else may have one. */
async function leave() {
    const { onGone } = current.value
    current.value = null
    state.value = 'idle'
    onGone()
    await refresh()
}

// The transcripts. The one that has just ended stands above the others.
const listed = computed(() => transcripts.value.filter(({ id }) => !current.value || state.value !== 'done' || id !== fileId.value))

/** What this browser knows is newer than what the server tells, and must do if it tells nothing */
function describe({ file: { fileId: id, title, path }, startedAt, seconds, isOwn, isRunning }) {
    const known = transcripts.value.find(transcript => transcript.id === id)
        ?? { id, title, started: startedAt / 1000, seconds, by: null, documents: [{ fileId: id, kind: 'transcript', title, path, isInChat: true, isOwn }] }
    return { ...known, isRunning }
}

/** The overview of one's own transcripts, as far as this browser tab still knows it. Once shown it stays: somebody may want to undo what has emptied it. */
const shown = new Set()
const own = computed(() => listed.value.filter(({ by }) => by === null).map(({ id }) => [id, findKeptNotes(id, true)]).filter(([, notes]) => notes))
/** With an AI also if nothing was written down: it can look through the transcript afterwards */
const { hasAi, ask } = useCallInfo(props.token)
watch(() => own.value.length > 0, (is) => { if (is) ask() }, { immediate: true })
const kept = computed(() => new Map(own.value.filter(([id, { notes, suggestions, hasRest }]) => hasAi.value || shown.has(id) || notes.length || suggestions.length || hasRest)))
watch(kept, () => [...kept.value.keys()].forEach(id => shown.add(id)), { immediate: true })

const LOOK_EVERY_S = 300
/** While somebody writes something down, it will soon be finished */
const LOOK_OFTEN_S = 60
let seconds = 0
function look() {
    props.page.sync()
    if (isBusy.value || !props.page.isTabVisible()) return
    if (++seconds < (transcripts.value.some(({ isRunning }) => isRunning) ? LOOK_OFTEN_S : LOOK_EVERY_S)) return
    seconds = 0
    refresh()
}
/** Minutes are made in another browser tab */
function comeBack() {
    if (!document.hidden && !isBusy.value) refresh()
}
let timer = null
let letGo = null
onMounted(() => {
    letGo = keepPlace(props.page.tab)
    timer = setInterval(look, 1000)
    document.addEventListener('visibilitychange', comeBack)
})
// The minutes of a call open in a new tab, and need to know what was settled later
onBeforeUnmount(offerChanges())
onBeforeUnmount(() => {
    letGo()
    clearInterval(timer)
    document.removeEventListener('visibilitychange', comeBack)
})

defineExpose({ enterCall, finish })
</script>

<style>
/* In the page of Talk */
.app-sidebar-tabs__content:has(> .scribe-talk-tab) {
    position: relative;
}
.scribe-talk-tab {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
}
/* See keepPlace() */
.scribe-talk-tab::before,
.scribe-talk-tab::after {
    content: '';
    flex: none;
    height: var(--gap-top, 0);
}
.scribe-talk-tab::after {
    height: var(--gap-bottom, 0);
}
.scribe-talk-tab[hidden] {
    display: none;
}
.scribe-talk-bar {
    display: flex;
    align-items: center;
}
.scribe-talk-icon {
    display: block;
    width: 20px;
    height: 20px;
    background: currentColor;
    mask: url('../img/app-dark.svg') center / contain no-repeat;
}
</style>
