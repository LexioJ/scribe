<template>
    <Teleport :to="page.bar">
        <NcButton v-if="showsHint" :variant="isConfirming ? 'primary' : isWriting ? 'secondary' : record ? 'primary' : 'tertiary'" @click="comeFromAbove">
            <template #icon>
                <span :class="isWriting ? 'talk__dot' : 'scribe-talk-icon'" aria-hidden="true" />
            </template>
            {{ isConfirming ? t('scribe', 'Speech recognition is ready') : isWriting ? t('scribe', 'Scribe is writing along') : record ? t('scribe', 'Continue transcript') : t('scribe', 'Start transcript') }}
        </NcButton>
    </Teleport>

    <!-- Somebody else writes down this call -->
    <div v-if="isOffered" class="talk__result">
        <h3 role="status">{{ t('scribe', '{name} is already writing down this call.', { name: transcript.by }, undefined, plain) }}</h3>
        <NcNoteCard v-if="helpProblem" type="error" role="alert">{{ helpProblem }}</NcNoteCard>
        <p v-else-if="!transcript.canJoin">{{ t('scribe', 'You find the transcript in this conversation.') }}</p>
        <NcButton v-if="transcript.canJoin && problem !== 'rights'" variant="primary" @click="join">
            {{ problem === 'join' ? t('scribe', 'Try again') : t('scribe', 'Open the overview') }}
        </NcButton>
        <NcButton v-if="canStart" variant="tertiary" @click="startAsWell">
            {{ record ? t('scribe', 'Continue transcript') : t('scribe', 'Write along as well') }}
        </NcButton>
    </div>

    <TalkStart
        ref="startForm"
        v-else-if="canStart && isKnown && (state === 'idle' || state === 'failed' || wantsMore)"
        v-model:language="language"
        v-model:audience="wantedAudience"
        :sources="sources"
        :is-ready="isReady"
        :caption-language="captionLanguage"
        :people="present?.filter(({ user: account }) => account?.id !== user.uid)"
        :is-one-to-one="isOneToOne(room)"
        :is-public="isPublic(room)"
        :is-encrypted="isEncrypted()"
        :needs-consent="config.requireConsent"
        :can-continue="record !== null"
        :problem="helpProblem ? null : problem"
        :is-server-only="config.transcriptionMode === 'server'"
        @start="start" />

    <div v-else-if="state === 'done'" class="talk__result">
        <h3 role="status">{{ resultText }}</h3>
        <template v-if="file">
            <SaveWarning v-if="hasSaveFailed" :save-again="session.saveAgain" :get-text="session.getText" />
            <NcNoteCard v-if="warning" type="warning" role="alert">{{ warning }}</NcNoteCard>
            <!-- Its documents, as in the list of all transcripts -->
            <slot name="result" v-bind="result" />
            <NotesList
                :notes="notes.notes.value"
                :people="people"
                :day="new Date(startedAt)"
                :unsaved="unsaved?.suggestion ? null : unsaved"
                :open-count="suggestions?.isShown ? suggestions.count : null"
                :others="isShared ? notes.others.value : null"
                :lost="notes.lost.value"
                @writing="notes.tellWriting"
                :chat-state="notes.chatState"
                :is-under-way="isUnderWay"
                :has-failed="hasPostFailed"
                :amend="session.amend"
                @update:unsaved="unsaved = $event"
                @review="suggestions.show()"
                @edit="people.length || loadPeople()"
                @post="post" />
            <OpenSuggestions
                ref="suggestions"
                :suggestions="notes.suggestions.value"
                :ai-state="notes.aiState.value"
                :has-rest="notes.hasRest.value"
                :is-shared="isShared"
                :people="people"
                :day="new Date(startedAt)"
                :read-words="notes.readWords"
                :settled-as="notes.settledAs"
                :accept="session.accept"
                :dismiss="notes.dismiss"
                :undismiss="notes.undismiss"
                :unsaved="unsaved?.suggestion ? unsaved : null"
                @update:unsaved="unsaved = $event"
                @edit="people.length || loadPeople()"
                @read="session.readRest"
                @skip="notes.skipRest" />
            <slot v-if="isLongList" name="next" v-bind="result" />
        </template>
        <NcButton v-if="isInCall && canStart" variant="tertiary" @click="startMore">
            {{ record ? t('scribe', 'Continue transcript') : t('scribe', 'Start transcript') }}
        </NcButton>
        <template v-if="isInCall && transcript?.canJoin">
            <p role="status">{{ t('scribe', '{name} is writing along', { name: transcript.by }, undefined, plain) }}</p>
            <NcButton @click="join">{{ t('scribe', 'Open the overview') }}</NcButton>
        </template>
    </div>

    <header v-if="isBusy" class="talk__bar" :class="{ 'talk__bar--loads': state === 'connecting' && !isHelping }">
        <p class="talk__status" role="status">
            <CheckIcon v-if="isConfirming" :size="20" />
            <NcLoadingIcon v-else-if="state !== 'recording'" :size="20" />
            <span v-else-if="notes.isRunning.value" class="talk__dot" aria-hidden="true" />
            <span :class="{ 'hidden-visually': state === 'recording' && !isHelping }">{{ statusText }}</span>
        </p>
        <span v-if="state === 'recording' && notes.isRunning.value" role="timer">{{ time }}</span>
        <AudienceSelect
            v-if="state === 'recording' && !isHelping"
            :model-value="audience"
            :is-one-to-one="isOneToOne(room)"
            explains-itself
            :aria-label="t('scribe', 'Who works on it?')"
            :title="t('scribe', 'Who works on it?')"
            class="talk__audience"
            @update:model-value="changeAudience" />
        <!-- "Leave call" stands above. Whoever only hears the buttons has to know which one ends what. -->
        <NcButton v-if="isConfirming" ref="startButton" variant="primary" @click="session.startNow">{{ t('scribe', 'Start transcript') }}</NcButton>
        <NcButton v-if="finishLabel" class="talk__finish" :aria-label="canFinish ? t('scribe', 'Finish the transcript') : undefined" @click="finish">{{ finishLabel }}</NcButton>
        <!-- Behind it, on a line of its own: it comes a moment later, and "Cancel" stays where it is -->
        <NcButton v-if="state === 'connecting' && step === 'language-pack-other'" class="talk__other" @click="session.useOther">{{ t('scribe', 'Start right away with Whisper') }}</NcButton>
    </header>
    <NcNoteCard v-if="hasAudienceFailed && state === 'recording'" type="error" role="alert">
        {{ t('scribe', 'This could not be changed. Please try again.') }}
    </NcNoteCard>

    <template v-if="state === 'recording'">
        <ChoiceBar v-model="view" class="talk__views" :label="t('scribe', 'What to show')" :choices="views" @update:model-value="showNew" @again="showNew" />
        <!-- Kept while hidden: somebody may be writing there -->
        <NotesView
            v-show="view === 'notes'"
            ref="notesView"
            :live="notes"
            :people="people"
            :is-shared="isShared"
            :is-shown="view === 'notes'"
            :summary-bot="summaryBot"
            :warning="warning"
            :is-closing="isClosing"
            :is-posting="isPosting"
            :is-under-way="isUnderWay"
            :has-post-failed="hasPostFailed"
            @edit="loadPeople"
            @goto="showPassage"
            @post="postAndFinish"
            @finish="session.stop"
            @back="isClosing = false">
            <!-- As below, for whoever goes backwards from here: every entry above has up to three buttons -->
            <template #way-out><button v-if="isInCall" type="button" class="talk__skip" @click="page.focusCall">{{ t('scribe', 'Go to the buttons of the call') }}</button></template>
        </NotesView>
    </template>

    <!-- The editor is mounted here before the first word -->
    <div v-show="showsText" ref="scroller" class="talk__document" tabindex="-1">
        <div ref="container" class="talk__editor" />
        <p v-if="live" class="talk__live">
            <strong>{{ live.person.name }}</strong>
            {{ live.text }}
        </p>
        <NcButton v-if="isAway" class="talk__jump" variant="primary" @click="jumpToEnd">
            {{ t('scribe', 'Go to the latest text') }}
        </NcButton>
    </div>

    <footer v-if="state === 'recording' && view === 'text'" class="talk__source">
        <button v-if="isInCall" type="button" class="talk__skip" @click="page.focusCall">{{ t('scribe', 'Go to the buttons of the call') }}</button>
        <SourceWarning v-if="warning" :text="warning" />
        <template v-else-if="!isHelping">
            <p v-if="switchedFrom" role="status">
                {{ t('scribe', 'No text arrived from “{source}”. Scribe now uses “{other}”.', { source: sourceName(switchedFrom), other: sourceName(provider) }) }}
            </p>
            <p v-else>{{ t('scribe', 'Speech recognition:') }} {{ sourceName(provider) }}</p>
        </template>
        <!-- Whoever has switched it on once has it on in every call, and maybe only looks at the text -->
        <AiSign v-if="isAiReading" class="talk__ai" in-call @off="switchAiOff" />
        <!-- In the same place as below the overview: its name does not say that decisions and tasks are written down there -->
        <KindButtons class="talk__kinds" :label="t('scribe', 'Write down the following:')" @choose="writeDown" />
    </footer>

    <!-- Only in sight for whoever gets here with the keyboard. It lies over the rest, so that nothing moves. -->
    <button v-if="isInCall" type="button" class="talk__skip" @click="page.focusCall">{{ t('scribe', 'Go to the buttons of the call') }}</button>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue'
import { getCurrentUser } from '@nextcloud/auth'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import CheckIcon from 'vue-material-design-icons/Check.vue'
import { NcButton, NcLoadingIcon, NcNoteCard } from '@nextcloud/vue'
import SuggestionIcon from 'vue-material-design-icons/CreationOutline.vue'
import AiSign from './components/AiSign.vue'
import AudienceSelect from './components/AudienceSelect.vue'
import ChoiceBar from './components/ChoiceBar.vue'
import NotesView from './components/NotesView.vue'
import OpenSuggestions from './components/OpenSuggestions.vue'
import SaveWarning from './components/SaveWarning.vue'
import SourceWarning from './components/SourceWarning.vue'
import TalkStart from './components/TalkStart.vue'
import KindButtons from './components/KindButtons.vue'
import NotesList from './components/NotesList.vue'
import { useCallInfo } from './composables/useCallInfo.js'
import { useCallSession } from './composables/useCallSession.js'
import { useFollowEnd } from './composables/useFollowEnd.js'
import { usePageTitle } from './composables/usePageTitle.js'
import { useLongList } from './composables/useLongList.js'
import { usePostNotes } from './composables/usePostNotes.js'
import { useTranscriptFiles } from './composables/useTranscriptFiles.js'
import { NOBODY } from './talk/announcement.js'
import { findAudience, saveAudience } from './talk/audienceChoice.js'
import { findRecord } from './talk/callRecord.js'
import { sourceName } from './talk/callSourceNames.js'
import { findSources, isEncrypted } from './talk/callSources.js'
import { canTranscribe, isOneToOne, isPublic } from './talk/rooms.js'
import { Provider } from './utils/engineChoice.js'
import { announce } from './utils/announce.js'
import { packQuestion } from './utils/engineProblem.js'
import { focusOn, isNowhere } from './utils/focus.js'
import { warn } from './utils/logger.js'
import { platformName } from './utils/platform.js'
import { releaseFile } from './utils/releaseFile.js'
import { parseHeading } from './utils/transcriptDocument.js'

const props = defineProps({
    call: { type: Object, required: true },
    room: { type: Object, required: true },
    /** Scribe's places on the page of Talk */
    page: { type: Object, required: true },
})
/**
 * gone: there is nothing to show any more.
 * progress: state of the transcript, and the ID of its document.
 */
const emit = defineEmits(['gone', 'progress'])

const config = loadState('scribe', 'config', {})
const user = getCurrentUser()
const session = useCallSession({
    user,
    files: useTranscriptFiles({ userId: user.uid, folder: config.defaultFolder || '/Scribe' }),
    wsUrl: config.wsUrl,
    words: config.words,
})
const { notes, state, problem, step, file, provider, switchedFrom, isSilent, isBusy, time, seconds, startedAt, live, audience, hasAudienceFailed, isHelping, hasSaveFailed } = session
const { hasAi, summaryBot, transcript, isKnown, ask } = useCallInfo(props.call.token)

/** It took so long that somebody has to press a button again before anything begins */
const isConfirming = computed(() => state.value === 'connecting' && step.value === 'confirm')
const startButton = ref(null)
usePageTitle(() => isConfirming.value ? t('scribe', 'Speech recognition is ready') : null)
watch(isConfirming, (is) => {
    const button = is && startButton.value?.$el
    // Only from here: anywhere else in Talk the space bar switches the microphone
    if (button && props.page.tab.contains(document.activeElement) && isNowhere(button)) focusOn(button)
}, { flush: 'post' })

const startForm = ref(null)
/** Somebody presses the button above the call. If it does not run yet, whoever does not see the form gets to hear what is still missing. */
async function comeFromAbove() {
    const goesOn = !isBusy.value && !isWriting.value && canGoOn.value
    props.page.openTab()
    await nextTick()
    if (isConfirming.value) return focusOn(startButton.value?.$el)
    startForm.value?.focus()
    if (goesOn) start()
}
const plain = { escape: false, sanitize: false }

// A transcript of this call that can go on: interrupted, or just finished
const record = shallowRef(findRecord(user.uid, props.room))

// Where the text would come from
const captionLanguage = ['', 'detect_language'].includes(props.room.liveTranscriptionLanguageId ?? '') ? '' : props.room.liveTranscriptionLanguageId
const language = ref(record.value?.language || captionLanguage || config.language || 'en')
const sources = shallowRef([])
const isReady = ref(false)
watch(language, async (wanted) => {
    const found = await findSources(wanted, config)
    if (wanted !== language.value) return
    sources.value = found
    isReady.value = true
}, { immediate: true })

const wantsMore = ref(false)
watch(state, () => {
    record.value = findRecord(user.uid, props.room)
    wantsMore.value = false
})
/** Going on takes one click: the settings are known, and so is what happens. Unless the others have to be asked, that stands in the form. */
const canGoOn = computed(() => record.value !== null && sources.value.length > 0 && isKnown.value && !config.requireConsent)
/** The form takes the place of the result, which goes back into the list */
function startMore() {
    session.handOver()
    if (canGoOn.value) start()
    else wantsMore.value = true
}
/** Although somebody else writes down this call */
function startAsWell() {
    if (canGoOn.value) start()
    else wantsOwn.value = true
}
watch(transcript, () => { if (!transcript.value) wantsOwn.value = false })
watch([state, file, wantsMore], () => emit('progress', wantsMore.value ? 'idle' : state.value, file.value?.fileId ?? null), { immediate: true })

const container = ref(null)
const scroller = ref(null)
const { isAway, jumpToEnd } = useFollowEnd({ getScroller: () => scroller.value, content: container, isActive: isBusy })

// Who works on the notes as well
const canStart = canTranscribe(props.room) // others only come here to help
const isShared = computed(() => isHelping.value || audience.value !== NOBODY)
const wantedAudience = ref(findAudience(props.room.token))
function changeAudience(wanted) {
    wantedAudience.value = wanted
    saveAudience(props.room.token, wanted)
    session.setAudience(wanted)
}

function start() {
    saveAudience(props.room.token, wantedAudience.value)
    return session.start({
        call: props.call, sources: sources.value, language: language.value, container: container.value, record: record.value, audience: wantedAudience.value,
    })
}

// Somebody else writes down this call
const wantsOwn = ref(false)
const isInCall = ref(true)
const isOffered = computed(() => transcript.value !== null && !wantsOwn.value && isInCall.value
    && (['idle', 'failed'].includes(state.value) || (state.value === 'done' && isHelping.value)))
const helpProblem = computed(() => ({
    join: t('scribe', 'The overview could not be opened.'),
    rights: t('scribe', 'You are not allowed to edit this transcript. This is due to the rules for sharing in {platform}.', { platform: platformName() }, undefined, plain),
}[problem.value] ?? ''))
/** With a transcript of one's own it is a choice */
const joinsBySelf = computed(() => isOffered.value && transcript.value.canJoin && !helpProblem.value && !record.value)
const helped = ref('')
function join() {
    helped.value = transcript.value.by
    return session.join({ call: props.call, id: transcript.value.id, container: container.value })
}
watch(state, () => {
    if (state.value !== 'done' || !isHelping.value) return
    transcript.value = null // out of date
    ask()
})
const helpText = computed(() => notes.isRunning.value
    ? t('scribe', '{name} is writing along', { name: helped.value }, undefined, plain)
    : t('scribe', 'The transcript is finished'))

/** What is wrong with the text, or was wrong until the end */
const warning = computed(() => {
    const isRunning = state.value === 'recording' && notes.isRunning.value
    if (isRunning && isSilent.value) return t('scribe', 'People are speaking, but no text arrives. Scribe keeps trying.')
    if (!notes.isLate.value) return null
    return isRunning
        ? t('scribe', 'Speech recognition cannot keep up at the moment, the text comes late. What has not arrived when the call ends stays missing.')
        : t('scribe', 'Speech recognition could not keep up. The last part of the call is missing in the transcript.')
})

const isWriting = computed(() => ['recording', 'finishing'].includes(state.value) || (isOffered.value && transcript.value.canJoin))
const statusText = computed(() => {
    if (isHelping.value && state.value === 'recording') return helpText.value
    if (isHelping.value) return state.value === 'finishing' ? t('scribe', 'Saving …') : t('scribe', 'Getting ready …')
    if (state.value === 'recording') return t('scribe', 'Scribe is writing along')
    if (state.value === 'finishing') return t('scribe', 'Writing down the last words …')
    if (isConfirming.value) return t('scribe', 'Speech recognition is ready')
    if (step.value?.startsWith('language-pack')) {
        return packQuestion() ?? t('scribe', 'Downloading the language pack, 100 to 150 MB. With a slow connection this can take half an hour. It happens only once.')
    }
    return provider.value === Provider.TRANSFORMERS
        ? t('scribe', 'Loading speech recognition. The first time can take a minute.')
        : t('scribe', 'Getting ready …')
})

const canFinish = computed(() => state.value === 'recording' && !isHelping.value)
const finishLabel = computed(() => {
    if (canFinish.value) return t('scribe', 'Finish')
    if (state.value === 'connecting' && !isHelping.value) return t('scribe', 'Cancel')
    return state.value === 'recording' && !notes.isRunning.value ? t('scribe', 'Close') : ''
})
const resultText = computed(() => {
    if (!file.value) return t('scribe', 'Nothing was said, so there is no transcript.')
    return isHelping.value ? helpText.value : t('scribe', 'The transcript is finished')
})

/** For the slots about the finished transcript */
const result = computed(() => ({ file: file.value, isOwn: !isHelping.value, isRunning: isHelping.value && notes.isRunning.value, startedAt: startedAt.value, seconds: seconds.value }))
const isLongList = useLongList(() => state.value === 'done' ? notes.notes.value.length + notes.suggestions.value.length : null)

// Overview or full text
const view = ref('text')
const isClosing = ref(false) // asks for the chat before finishing
const views = computed(() => {
    const count = notes.suggestions.value.length
    return [
        { id: 'notes', label: t('scribe', 'Overview'), badge: count ? { icon: SuggestionIcon, title: t('scribe', 'Suggestions of the AI'), text: t('scribe', '{count} new', { count }) } : null },
        { id: 'text', label: t('scribe', 'Full text') },
    ]
})
/** Only whoever writes it down sees the last words arriving */
const showsText = computed(() => isBusy.value && (state.value === 'recording' ? view.value === 'text' : !isHelping.value || state.value === 'connecting'))
const isAiReading = computed(() => notes.hasAi.value && notes.aiState.value !== 'off')
async function switchAiOff() {
    notes.setAi(false)
    announce(t('scribe', 'Suggestions are switched off.'))
    await nextTick()
    // The sign is gone, and "m" would switch the microphone
    scroller.value?.focus({ preventScroll: true })
}
const notesView = ref(null)
const suggestions = ref(null) // of the AI, after the end
async function writeDown(kind) {
    view.value = 'notes'
    await nextTick()
    notesView.value.capture(kind)
}
/** What somebody was still typing when the transcript ended. It stays until it is saved or thrown away, also if the transcript goes on. */
const unsaved = shallowRef(null)
let unsavedIn = null // ID of the document
watch(state, (now, before) => {
    if (before !== 'recording') return
    const typed = notesView.value?.unsaved() ?? null
    if (typed || unsavedIn !== file.value?.fileId) unsaved.value = typed
    unsavedIn = file.value?.fileId
})
/** Everybody who has been in the call so far. Somebody who has left already may still have a task. */
const people = shallowRef([])
async function loadPeople() {
    await props.call.loadPeople().catch(err => warn('Could not load the names', err))
    people.value = [...new Map([...people.value, ...props.call.listPeople()].map(person => [person.key, person])).values()]
}
watch(view, () => { if (view.value === 'notes') loadPeople() })
/** Whoever presses "Overview, 4 new" wants to see these four */
async function showNew() {
    await nextTick()
    if (view.value === 'notes') notesView.value.showSuggestions()
}

/** The start tells who would work on it as well: those who are in the call right now. Many come a little later. */
const present = shallowRef(null)
const LOOK_AROUND_EVERY_S = 5
const tellsWhoHelps = () => startForm.value !== null && wantedAudience.value !== NOBODY
async function lookAround() {
    await loadPeople()
    present.value = props.call.listPresent()
}
watch(() => tellsWhoHelps(), (does) => { if (does) lookAround() }, { flush: 'post' })

/** Show what was said at the time of a note */
async function showPassage(at) {
    view.value = 'text'
    await nextTick()
    const heading = [...container.value.querySelectorAll('.ProseMirror > p')].findLast(({ textContent }) => parseHeading(textContent)?.start <= at)
    heading?.scrollIntoView({ block: 'start' })
    heading?.animate?.([{ background: 'var(--color-primary-element-light)' }, { background: 'transparent' }], 2500)
    scroller.value.focus({ preventScroll: true })
}

/** Recognition and AI run in the browser of whoever writes down the call */
async function askServer() {
    await ask()
    notes.hasAi.value = hasAi.value && !isHelping.value
}
watch(state, () => {
    isClosing.value = false
    if (state.value !== 'recording') return
    askServer()
    // After a reload there may be something already
    view.value = isHelping.value || notes.notes.value.length + notes.suggestions.value.length ? 'notes' : 'text'
}, { immediate: true })

// What was accepted goes into the chat
const { isPosting, hasPostFailed, isUnderWay, post, idle } = usePostNotes({
    session,
    conversation: props.call,
    async hasBot() {
        await askServer() // Somebody may have switched it on
        // It only listens during the call
        return summaryBot.value !== null && props.call.isActive()
    },
})

function finish() {
    if (state.value !== 'recording' || isHelping.value || !notes.unsent.value.length) return session.stop()
    isClosing.value = true
    view.value = 'notes'
}
async function postAndFinish(list) {
    await post(list)
    // A single note on its way is no reason to stop
    if (!list && isClosing.value && !hasPostFailed.value) session.stop()
}

// A focused button that disappears would send keyboard users back to the top of Talk. While speech recognition gets ready, buttons
// come and go with the step. Not to "Cancel": whoever still holds Enter would press it.
watch([state, step], async ([now], [before]) => {
    // Whoever has hung up without a mouse is nowhere: that button is gone as well, and here is what comes next
    const isNowhere = now === 'done' && before !== now && document.activeElement === document.body && props.page.isTabVisible()
    if (!isNowhere && !props.page.tab.contains(document.activeElement)) return
    await nextTick()
    if (props.page.tab.contains(document.activeElement)) return
    if (isConfirming.value) focusOn(startButton.value?.$el)
    else props.page.tab.focus({ preventScroll: true })
})

/** After a call between two people Talk shows another tab, whatever was open. That takes it a moment. */
const MOMENT_S = 3
let secondsLeft = 0
function stayOpen(isVisible) {
    if (isInCall.value) secondsLeft = isVisible ? MOMENT_S : 0
    else if (secondsLeft > 0) {
        secondsLeft = isVisible ? secondsLeft - 1 : 0
        if (!isVisible) props.page.returnToTab()
    }
}

const ASK_EVERY_S = 30
const showsHint = ref(false) // points to the tab from the bar above the call
let looks = 0
let glances = 0
function look() {
    props.page.sync()
    const isVisible = props.page.isTabVisible()
    isInCall.value = props.call.isActive()
    if (isInCall.value && !isBusy.value && ++looks % ASK_EVERY_S === 0) ask()
    // The document opens with the tab: it needs rights, and a lock on the file
    if (joinsBySelf.value && isVisible) join()
    if (tellsWhoHelps() && ++glances % LOOK_AROUND_EVERY_S === 0) lookAround()
    showsHint.value = props.page.hasTab() && !isVisible && (isConfirming.value || isBusy.value || isOffered.value ? isConfirming.value || isWriting.value : canStart && state.value !== 'done')

    // The result stays until the user goes to another conversation
    if (isBusy.value || state.value === 'done') return stayOpen(isVisible)
    if (!isInCall.value || (!canStart && isKnown.value && !transcript.value)) emit('gone')
}

const release = () => { if (file.value && (isBusy.value || hasSaveFailed.value)) releaseFile(file.value.fileId) }
let timer = null
onMounted(() => {
    ask()
    timer = setInterval(look, 1000)
    window.addEventListener('pagehide', release)
})
onBeforeUnmount(() => {
    clearInterval(timer)
    window.removeEventListener('pagehide', release)
})

defineExpose({
    /** Resolves when everything is written down and saved */
    stop: session.stop,
    /** Resolves when no message is on its way into the chat any more */
    idle,
})
</script>

<style scoped>
.talk__bar {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px 8px;
    color: var(--color-text-maxcontrast);
    font-variant-numeric: tabular-nums;
}
.talk__status {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0;
}
/* The sidebar is narrow: beside the text, the buttons were cut off. Whatever it says, they stay where they are. */
.talk__bar--loads {
    flex-wrap: wrap;
}
.talk__bar--loads .talk__status {
    flex: 1 1 100%;
    min-height: 7.5em; /* five lines, the longest text */
}
.talk__status > :first-child:not(:last-child) {
    flex: none;
}
.talk__other {
    flex: 1 1 100%;
}
.talk__dot {
    display: block;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--color-element-error, var(--color-error));
}
.talk__finish {
    flex: none;
    margin-inline-start: auto;
}
.talk__audience {
    min-width: 0;
    margin: 0;
    /* "With moderators" has to fit beside the clock and the button */
    padding-inline: 8px 24px;
    font-weight: normal;
    text-overflow: ellipsis;
}
.talk__skip {
    position: absolute;
    inset-block-end: 8px;
    inset-inline: 8px;
    margin: 0;
    opacity: 0;
    pointer-events: none;
}
.talk__skip:focus-visible {
    opacity: 1;
    pointer-events: auto;
}
.talk__views {
    flex: none;
    margin: 0 8px 12px;
}
.talk__document:focus-visible {
    /* Only with the keyboard: whoever has no mouse has to see where they are */
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
    border-radius: var(--border-radius-element, 8px);
}
.talk__document {
    flex: 1;
    min-height: 0;
    overflow-y: auto;
    padding: 0 8px 12px;
}
.talk__live {
    margin: 0;
    color: var(--color-text-maxcontrast);
}
.talk__live strong {
    display: block;
}
.talk__jump {
    position: sticky;
    bottom: 0;
    margin-inline: auto;
}
.talk__source {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 9px 8px 12px;
    border-top: 1px solid var(--color-border);
    color: var(--color-text-maxcontrast);
}
.talk__ai {
    align-self: flex-start;
}
.talk__source > p {
    margin: 0;
}
/* Enlarged pages: the text needs the room */
@media (max-height: 500px) {
    .talk__kinds {
        display: none;
    }
}
.talk__result {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 12px;
    padding: 12px 8px;
}
.talk__result h3,
.talk__result p {
    margin: 0;
}
.talk__result h3 {
    font-size: 1.2em;
}
/* Room for the text: the full editor with its tools opens from the chat */
.talk__editor :deep(.text-menubar),
.talk__editor :deep(.text-readonly-bar),
.talk__editor :deep(.floating-buttons),
.talk__editor :deep(.container-suggestions),
.talk__editor :deep(.editor__toc-container) {
    display: none;
}
.talk__editor :deep(.editor__content) {
    max-width: none;
    margin-inline: 0;
}
.talk__editor :deep(.ProseMirror) {
    padding: 0;
    min-height: 0;
}
.talk__editor :deep(h1) {
    margin-block: 0 4px;
    font-size: 1.2em;
    line-height: 1.3;
}
.talk__editor :deep([data-placeholder]::before) {
    content: none;
}
/* The line below the title counts as selected until somebody types */
.talk__editor :deep(.ProseMirror:not(:focus) .ProseMirror-selectednode) {
    outline: none;
}
</style>
