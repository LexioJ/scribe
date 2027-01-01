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
        :opens-all="changesSettings"
        :problem="helpProblem ? null : problem"
        :is-server-only="isServerOnly"
        @start="start" />

    <div v-else-if="state === 'done'" class="talk__result">
        <h3 role="status">{{ resultText }}</h3>
        <template v-if="file">
            <SaveWarning v-if="hasSaveFailed" :save-again="session.saveAgain" :get-text="session.getText" />
            <NcNoteCard v-if="warning" type="warning" role="alert">{{ warning }}</NcNoteCard>
            <!-- Its documents, as in the list of all transcripts -->
            <slot name="result" v-bind="result" />
            <!-- One click goes on: what the form would say stands below the button -->
            <div v-if="isInCall && canStart" class="talk__more">
                <NcButton class="talk__go-on" wide :aria-describedby="record ? 'scribe-talk-more' : undefined" @click="startMore">
                    <template #icon><span class="scribe-talk-icon" aria-hidden="true" /></template>
                    {{ record ? t('scribe', 'Continue transcript') : t('scribe', 'Start transcript') }}
                </NcButton>
                <template v-if="record">
                    <p id="scribe-talk-more">{{ t('scribe', 'What is said in between will be missing.') }}<template v-if="config.requireConsent">{{ ' ' }}{{ t('scribe', 'Ask them briefly: “Scribe is writing along here. Does everyone agree?”') }}</template></p>
                    <button type="button" class="talk__settings" @click="changeSettings">{{ t('scribe', 'Change settings') }}</button>
                </template>
            </div>
            <NotesList
                ref="list"
                :notes="notes.notes.value"
                :people="people"
                :day="new Date(startedAt)"
                :unsaved="unsaved?.suggestion ? null : unsaved"
                :open-count="suggestions?.isShown ? suggestions.count : null"
                :others="isShared ? notes.others.value : null"
                :waiting="notes.waitingFor.value"
                :lost="notes.lost.value"
                @writing="notes.tellWriting"
                :chat-state="notes.chatState"
                :is-under-way="isUnderWay"
                :has-failed="hasPostFailed"
                :amend="session.amend"
                :later="later"
                @update:unsaved="unsaved = $event"
                @review="suggestions.show()"
                @edit="people.length || loadPeople()"
                @post="post" />
            <OpenSuggestions
                ref="suggestions"
                :suggestions="notes.suggestions.value"
                :held-count="notes.heldCount.value"
                :show-held="notes.showHeld"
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
                :later="later"
                :is-looked-through="reading?.state === 'done'"
                :unsaved="unsaved?.suggestion ? unsaved : null"
                @update:unsaved="unsaved = $event"
                @edit="people.length || loadPeople()"
                @read="session.readRest"
                @skip="notes.skipRest" />
            <LookThrough
                v-if="canLook && notes.aiState.value !== 'working' && !notes.hasRest.value"
                in-talk
                :run="reading"
                :has-title="!suggestions?.isShown"
                :hint-count="notes.entryChanges.value.length"
                :is-shared="isShared"
                @start="session.lookThrough"
                @cancel="session.look.cancel(file.fileId)"
                @show-hint="list.showHint($event)"
                @shown="suggestions.show()" />
            <slot v-if="isLongList" name="next" v-bind="result" />
        </template>
        <NcButton v-if="isInCall && canStart && !file" @click="startMore">{{ record ? t('scribe', 'Continue transcript') : t('scribe', 'Start transcript') }}</NcButton>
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
        <AgendaLine v-if="shownAgenda && !isLow" :items="shownAgenda" :word="agendaTitle" :seconds="seconds" />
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
            <!-- At 200 % there is no room for a line of its own -->
            <template v-if="isLow && hasPlan" #label><AgendaLine class="talk__agenda talk__agenda--low" :items="shownAgenda" :word="agendaTitle" :seconds="seconds" /></template>
            <!-- As below, for whoever goes backwards from here: every entry above has up to three buttons -->
            <template #way-out><button v-if="isInCall" type="button" class="talk__skip" @click="page.focusCall">{{ t('scribe', 'Go to the buttons of the call') }}</button></template>
        </NotesView>
    </template>

    <PersonCard
        v-if="container && state === 'recording'"
        :document="container"
        :get-mention="session.getMention"
        :show-next="session.showNextPlace"
        :count-places="session.countPlaces"
        :focus-text="session.focusText"
        :notes="notes.notes.value"
        :people="people"
        :has-form="false"
        @tasks="showTasks" />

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
        <AgendaLine v-else-if="shownAgenda && isLow && !switchedFrom" class="talk__agenda" :items="shownAgenda" :word="agendaTitle" :seconds="seconds" />
        <template v-else-if="!isHelping">
            <p v-if="switchedFrom" role="status">
                {{ t('scribe', 'No text arrived from “{source}”. Scribe now uses “{other}”.', { source: sourceName(switchedFrom), other: sourceName(provider) }) }}
            </p>
            <p v-else>{{ t('scribe', 'Speech recognition:') }} {{ sourceName(provider) }}</p>
        </template>
        <!-- Whoever has switched it on once has it on in every call, and maybe only looks at the text -->
        <AiSign v-if="isAiReading" class="talk__ai" in-call @off="switchAiOff" />
        <!-- In the same place as below the overview: its name does not say that decisions and tasks are written down there -->
        <KindButtons class="talk__kinds" :label="t('scribe', 'Write down the following:')" @choose="kind => writeDown(kind)" />
    </footer>

    <KeysDialog v-if="showsKeys" is-in-talk :is-off="keysOff" :letters="letters" :works="{ write: true, topic: true }" @close="showsKeys = false" />

    <!-- Only in sight for whoever gets here with the keyboard. It lies over the rest, so that nothing moves. -->
    <button v-if="isInCall" type="button" class="talk__skip" @click="page.focusCall">{{ t('scribe', 'Go to the buttons of the call') }}</button>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, provide, reactive, ref, shallowRef, watch } from 'vue'
import { getCurrentUser } from '@nextcloud/auth'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import CheckIcon from 'vue-material-design-icons/Check.vue'
import { NcButton, NcLoadingIcon, NcNoteCard } from '@nextcloud/vue'
import SuggestionIcon from 'vue-material-design-icons/CreationOutline.vue'
import AgendaLine from './components/AgendaLine.vue'
import AiSign from './components/AiSign.vue'
import AudienceSelect from './components/AudienceSelect.vue'
import ChoiceBar from './components/ChoiceBar.vue'
import NotesView from './components/NotesView.vue'
import OpenSuggestions from './components/OpenSuggestions.vue'
import PersonCard from './components/PersonCard.vue'
import SaveWarning from './components/SaveWarning.vue'
import SourceWarning from './components/SourceWarning.vue'
import TalkStart from './components/TalkStart.vue'
import KeysDialog from './components/KeysDialog.vue'
import KindButtons from './components/KindButtons.vue'
import LookThrough from './components/LookThrough.vue'
import NotesList from './components/NotesList.vue'
import { askAgenda, useAgendaDone } from './composables/useAgendaDone.js'
import { useCallInfo } from './composables/useCallInfo.js'
import { useCallSession } from './composables/useCallSession.js'
import { useCallTopics } from './composables/useCallTopics.js'
import { useNotIdle } from './composables/useNotIdle.js'
import { useFollowEnd } from './composables/useFollowEnd.js'
import { usePageTitle } from './composables/usePageTitle.js'
import { useLongList } from './composables/useLongList.js'
import { usePostNotes } from './composables/usePostNotes.js'
import { useTranscriptFiles } from './composables/useTranscriptFiles.js'
import { findPresent, timeOf } from './talk/agendaTime.js'
import { NOBODY } from './talk/announcement.js'
import { findAudience, saveAudience } from './talk/audienceChoice.js'
import { findRecord } from './talk/callRecord.js'
import { sourceName } from './talk/callSourceNames.js'
import { findSources, isEncrypted } from './talk/callSources.js'
import { canModerate, canTranscribe, isOneToOne, isPublic } from './talk/rooms.js'
import { Provider } from './utils/engineChoice.js'
import { announce } from './utils/announce.js'
import { packQuestion } from './utils/engineProblem.js'
import { focusOn, isNowhere } from './utils/focus.js'
import { tellNews } from './utils/tell.js'
import { warn } from './utils/logger.js'
import { findPassage } from './utils/notes.js'
import { askSettings, placeOf } from './utils/settingsNow.js'
import { platformName } from './utils/platform.js'
import { releaseFile } from './utils/releaseFile.js'
import { areKeysOff, isWithoutKeyboard, lettersForTalk } from './utils/shortcuts.js'
import { highlightPassage } from './utils/showPassage.js'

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
let words = config.words ?? []
/** Where speech may go: as the page was opened, and with every start as it is then, see settingsNow.js */
let place = config
const session = useCallSession({
    user,
    files: useTranscriptFiles({ userId: user.uid, folder: config.defaultFolder || '/Scribe' }),
    // Somebody may have chosen “Only on this device” meanwhile
    mayUseServer: () => place.transcriptionMode !== 'offline',
    getWsUrl: () => place.transcriptionMode === 'offline' ? '' : place.wsUrl ?? '',
    findSources: lookAgain,
    getWords: () => words,
})
const { notes, state, problem, step, file, provider, switchedFrom, isSilent, isBusy, time, seconds, startedAt, live, agenda, agendaTitle, audience, hasAudienceFailed, isHelping, hasSaveFailed } = session
// Whoever is heard is there. A quiet call is not ended for whoever sits still: only a recording in Scribe is, see useNotIdle().
useNotIdle({ heardAt: session.heardAt ?? (() => 0), isRunning: () => state.value === 'recording' && !isHelping.value })
/** What was settled later than it stands in an entry */
const later = { of: notes.changeOf, correct: session.correct, leave: notes.leaveAsIs }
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
const WHERE = ['transcriptionMode', 'wsUrl', 'provider']
let lookedAt = place // for `sources`
const isServerOnly = ref(config.transcriptionMode === 'server')
watch(language, async (wanted) => {
    lookedAt = place
    const found = await findSources(wanted, place)
    if (wanted !== language.value) return
    sources.value = found
    isReady.value = true
}, { immediate: true })

const wantsMore = ref(false)
const changesSettings = ref(false)
watch(state, () => {
    record.value = findRecord(user.uid, props.room)
    wantsMore.value = changesSettings.value = false
})
/** Going on takes one click: the settings are known, and so is what happens */
const isReadyToGoOn = computed(() => record.value !== null && sources.value.length > 0 && isKnown.value)
/** … also from above the call, unless the others have to be asked: that stands in the tab */
const canGoOn = computed(() => isReadyToGoOn.value && !config.requireConsent)
/** Somebody is writing below the finished transcript. That would be gone with its form. */
function isStillWriting() {
    const open = [list.value, suggestions.value].find(own => own?.isEditing)
    if (!open) return false
    tellNews(t('scribe', 'You are still writing something here. Save it first, or cancel it.'))
    focusOn(props.page.tab.querySelector('form.note textarea'))
    return true
}
/** The form takes the place of the result, which goes back into the list. Only if it is not known yet with what it can go on. */
function startMore() {
    if (isStillWriting()) return
    session.handOver()
    if (isReadyToGoOn.value) start()
    else wantsMore.value = true
}
function changeSettings() {
    if (isStillWriting()) return
    session.handOver()
    wantsMore.value = changesSettings.value = true
    nextTick(() => startForm.value?.focus())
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

/**
 * Since the page was opened, somebody may have entered own words or chosen “Only on this device”, and the administrators may have chosen
 * another server. Nobody waits for that here: useCallSession() does, before any sound goes to a server, and everybody sees that it begins.
 */
async function readSettings() {
    const now = await askSettings()
    place = placeOf(place, now)
    if (Array.isArray(now?.allWords)) words = now.allWords
}

/** @returns {Promise<string[]|null>} where the text can come from now, null if nothing was changed since the last look */
async function lookAgain() {
    if (WHERE.every(key => (place[key] || null) === (lookedAt[key] || null))) return null
    lookedAt = place
    isServerOnly.value = place.transcriptionMode === 'server'
    sources.value = await findSources(language.value, place)
    return sources.value
}

function start() {
    readSettings()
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
const list = ref(null) // what was written down, after the end
/** The AI may read all of it afterwards, above all if nobody has switched on the suggestions. Only for whoever wrote it down. */
const reading = computed(() => file.value ? session.look.runs.get(file.value.fileId) ?? null : null)
const canLook = computed(() => notes.hasAi.value && !isHelping.value && reading.value?.state !== 'off')
/** @param {HTMLElement|null} backTo see capture() in NotesView */
async function writeDown(kind, backTo = null) {
    // A title nobody has saved yet
    if (topics.isTyping()) return topics.goOn()
    topics.leave()
    view.value = 'notes'
    await nextTick()
    notesView.value.capture(kind, backTo)
}

const topics = useCallTopics({ session, isActive: computed(() => isWritable.value), getTab: () => props.page.tab, showTopic })
/** So long a topic that was moved stays in sight, if the text had to go back for it */
const SHOWN_MS = 5000
let goingOn = null
/**
 * Whoever moves it wants to see where it stands now. Going back means for useFollowEnd() that somebody is reading there, so the text
 * would not follow the newest words any more: it does so again after a moment, unless somebody has scrolled, clicked into it, has the
 * mouse there to click something, or looks at the card of a person.
 */
function showTopic(title) {
    if (view.value !== 'text') return
    const hasFollowed = !isAway.value || goingOn !== null
    clearTimeout(goingOn)
    goingOn = null
    const { scrollTop } = scroller.value
    session.getTopicElement?.(title)?.scrollIntoView?.({ block: 'nearest' })
    const shown = scroller.value.scrollTop
    if (!hasFollowed || (shown === scrollTop && !isAway.value)) return
    goingOn = setTimeout(() => {
        goingOn = null
        const isReading = !scroller.value || Math.abs(scroller.value.scrollTop - shown) > 1 || container.value?.contains(document.activeElement)
            || scroller.value.matches(':hover') || document.querySelector('.person-card') !== null
        if (!isReading) jumpToEnd()
    }, SHOWN_MS)
}
onBeforeUnmount(() => clearTimeout(goingOn))
async function topicWithKey(backTo) {
    // The form of an entry has the place of these buttons, and an enlarged page has them only in the overview
    if (view.value === 'notes' && notesView.value.unsaved()) return notesView.value.goOn()
    if (view.value === 'notes') notesView.value.leave()
    else if (isLow.value) view.value = 'notes'
    await nextTick()
    topics.open(backTo)
}

// One letter for each kind, and one for a new topic. What else is pressed on this page is up to createTalkKeys().
const letters = lettersForTalk()
const keysOff = areKeysOff()
const showsKeys = ref(false)
const isWritable = computed(() => state.value === 'recording' && notes.isRunning.value && !isClosing.value)
provide('scribeAccounts', notes)
provide('scribeKeys', isWithoutKeyboard() ? null : reactive({ letters, isOff: keysOff, isInTalk: true, isActive: isWritable, show: () => { showsKeys.value = true } }))
if (!keysOff) {
    props.page.keys.listen({
        letters,
        canWrite: () => isWritable.value && props.page.isTabVisible(),
        // Whoever is in the overview stays there. All others are at the tab afterwards, where the next letter works.
        write(kind) {
            const backTo = view.value === 'notes' && notesView.value.hasFocus() ? null : props.page.tab
            return kind === 'topic' ? topicWithKey(backTo) : writeDown(kind, backTo)
        },
    })
}
onBeforeUnmount(() => props.page.keys.listen(null))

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
async function showTasks([first]) {
    view.value = 'notes'
    await nextTick()
    notesView.value.showNote(first)
}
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

/** Show what was said about a note, and mark it. As in the app. */
async function showPassage(at, note) {
    view.value = 'text'
    await nextTick()
    const sections = session.getSections()
    const section = sections[findPassage({ ...note, at }, sections)]
    const quote = section && highlightPassage(session.getSectionElement(section), { ...note, at }, section)
    if (quote) announce(quote)
    scroller.value.focus({ preventScroll: true })
}

/** The line with the present item, null without an agenda */
const shownAgenda = shallowRef(null)
/** At 200 %, a line of its own left no text in sight. There it takes the place of the least important line: in the overview, of the words above the four buttons, and only if there is a planned time. */
const lowWindow = window.matchMedia?.('(max-height: 500px)')
const isLow = ref(lowWindow?.matches === true)
const measure = () => { isLow.value = lowWindow.matches }
lowWindow?.addEventListener('change', measure)
onBeforeUnmount(() => lowWindow?.removeEventListener('change', measure))
/** It moves everything below it, so it only comes and goes while nobody has the mouse there. In the first seconds nobody has aimed at anything yet. */
const SETTLING_S = 5
function followAgenda() {
    const items = state.value === 'recording' && agenda.value?.length ? agenda.value : null
    const isMoving = Boolean(items) !== Boolean(shownAgenda.value)
    if (!isMoving || state.value !== 'recording' || seconds.value < SETTLING_S || !props.page.tab.matches(':hover')) shownAgenda.value = items
}
watch([agenda, state], followAgenda)
const hasPlan = computed(() => shownAgenda.value?.some(({ planned }) => planned) ?? false)
/** Titles whose time was over. A screen reader says it once for each, and not after a reload: it speaks while others do. */
const told = new Set()
const presentItem = computed(() => findPresent(shownAgenda.value))
watch(() => [presentItem.value?.title, presentItem.value && timeOf(presentItem.value, seconds.value)?.isOver === true], ([title, isOver], [before, wasOver]) => {
    if (!isOver || wasOver || title !== before || told.has(title)) return
    told.add(title)
    announce(t('scribe', 'The planned time for “{title}” is over.', { title }, undefined, plain))
})
/** For the agenda above the page, see AgendaLook: everybody may read it */
provide('scribeAskAgenda', () => askAgenda(props.call.token))
/** The tick and the list beside the line. Whoever helps may lead the meeting as well. */
if (canModerate(props.room)) {
    provide('scribeAgendaLead', reactive(useAgendaDone({
        token: props.call.token,
        getItems: () => shownAgenda.value,
        getSeconds: () => seconds.value,
        sendMessage: props.call.sendMessage,
        onClick: () => session.goOnAgenda?.(),
        // Whoever does not see the line gets to know what it says now
        onDone: () => { nextTick(() => announce(props.page.tab.querySelector('.agenda__text')?.textContent ?? '')) },
    })))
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
    followAgenda()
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
    z-index: 2; /* above the four buttons */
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
.talk__agenda.talk__agenda.talk__agenda {
    margin: 0;
}
/* As high as the words in whose place it stands */
.talk__agenda--low.talk__agenda--low.talk__agenda--low {
    flex: 1 1 auto;
    min-width: 0;
    height: 24px;
    margin-block: -2px;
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
.talk__more {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 12px;
    align-self: stretch;
}
.talk__more p {
    flex: 1 1 60%;
    color: var(--color-text-maxcontrast);
}
.talk__settings {
    min-height: 24px;
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    color: var(--color-main-text);
    font-weight: normal;
    text-decoration: underline;
}
.talk__settings:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: 2px;
}
/* Room for the text: the full editor with its tools opens from the chat */
.talk__editor :deep(.text-menubar),
.talk__editor :deep(.text-readonly-bar),
.talk__editor :deep(.floating-buttons),
.talk__editor :deep(.container-suggestions),
.talk__editor :deep(.editor__toc-container) {
    display: none;
}
/* Text gives every heading a link to itself. Here it leads nowhere, and without a mouse each topic was one more stop nobody sees. */
.talk__editor :deep(.heading-anchor) {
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
