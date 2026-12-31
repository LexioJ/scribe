<template>
    <NcContent app-name="scribe">
        <TranscriptList
            :files="files.files.value"
            :current-id="session.state.value === 'done' ? session.file.value?.fileId : null"
            :is-loading="files.isLoading.value"
            :has-failed="listFailed"
            :is-locked="session.isBusy.value"
            @new="leave"
            @open="openTranscript"
            @remove="removeTranscript"
            @retry="loadFiles" />

        <NcAppContent>
            <!-- Always there: a screen reader only reads what changes, not what appears together with its text -->
            <p class="hidden-visually" role="status">{{ announcement }}</p>
            <NcLoadingIcon v-if="isFollowingLink" class="opening" :size="44" :name="t('scribe', 'The transcript is being opened …')" />
            <StartView
                v-else-if="session.state.value === 'idle'"
                :can-import="config.improvesTranscripts"
                :improves="improves"
                @start="requestStart"
                @import="isImporting = true" />

            <ProblemView
                v-else-if="session.state.value === 'failed'"
                :problem="session.problem.value"
                @retry="retry"
                @back="session.giveUp" />

            <!-- One layout for all other states: the editor must stay mounted
                 from the first word to the finished transcript -->
            <div
                v-show="showsWorkspace"
                ref="workspace"
                role="group"
                :aria-label="workspaceLabel"
                class="workspace"
                :class="[{ 'workspace--finished': session.state.value === 'done', 'workspace--folded': isPanelHidden }, hasPanel && `workspace--${layout}`]"
                tabindex="-1">
                <!-- Only in sight for whoever gets here with the keyboard: otherwise the whole toolbar of the text lies in between -->
                <button v-if="session.state.value === 'done' && session.file.value && !session.hasOnlyText.value" type="button" class="workspace__skip" @click="skipToText">{{ t('scribe', 'Skip to the text') }}</button>
                <RecordingBar
                    v-if="session.isBusy.value"
                    :state="session.state.value"
                    :step="session.step.value"
                    :other="session.other.value"
                    :time="session.time.value"
                    :is-too-quiet="session.isTooQuiet.value"
                    :hearing="session.hearing.value"
                    :meter="hasMicrophone ? session.meter : null"
                    :is-server-away="session.isServerAway.value"
                    :is-overloaded="session.isOverloaded?.value"
                    :has-stopped="session.hasStopped.value"
                    :goes-on-with="session.goesOnWith.value"
                    :lacks-call="session.lacksCall.value"
                    :lost-microphone="session.lostMicrophone?.value"
                    :has-no-sound="session.hasNoSound?.value"
                    :can-go-on="session.isDictation.value === true"
                    :has-only-text="session.hasOnlyText.value"
                    :has-ai-on="isAiReading"
                    @ai-off="switchAiOff"
                    @cancel="session.cancelStart"
                    @use-other="session.useOther"
                    @start-now="session.startNow"
                    @pause="session.pause"
                    @resume="session.resume"
                    @stop="askToFinish" />
                <ResultHeader
                    v-else-if="session.state.value === 'done'"
                    ref="resultHeader"
                    :key="session.file.value?.fileId"
                    :title="session.title.value"
                    :is-title-waiting="session.isTitleComing.value && session.isWaitingForUser.value"
                    :file="session.file.value"
                    :audio-file="session.audioFile.value"
                    :audio-failed="session.audioFailed.value"
                    :is-text-incomplete="session.isTextIncomplete.value"
                    :is-text-unsaved="session.isTextUnsaved.value"
                    :has-only-text="session.hasOnlyText.value"
                    @save="saveAgain"
                    :can-reload="!session.soundsUnderWay.value"
                    @reload="loadAnew"
                    :folder="folder"
                    :is-new="session.purpose.value !== null"
                    @rename="rename"
                    :is-dictation="improvement.isImport.value ? false : session.isDictation.value"
                    @minutes="openMinutes"
                    @go-on="goOn"
                    :has-ai="hasAi"
                    @tidy="openTidy"
                    :can-correct="improvement.state.value !== 'working'"
                    :has-people="hasPeople"
                    :can-share="config.canShare"
                    @share="share(session.file.value, session.title.value)"
                    @correct="openCorrection"
                    @person="sectionPerson.open()"
                    @copy="copy"
                    @new="leave" />

                <ImprovementNote
                    v-if="session.state.value === 'done'"
                    :state="improvement.state.value"
                    :is-import="improvement.isImport.value"
                    :is-dictation="session.isDictation.value"
                    :seconds="improvement.seconds.value"
                    :is-waiting="session.isTextComing.value && session.isWaitingForUser.value"
                    :other-file="improvedFile"
                    @dismiss="improvement.dismiss"
                    @open="openTranscript" />

                <TranscriptOverview
                    v-if="session.state.value === 'done' && session.file.value"
                    :key="session.file.value.fileId"
                    :document="editorContainer"
                    :get-sections="session.getSections"
                    :get-element="session.getSectionElement"
                    :name-person="session.namePerson"
                    :known="enteredPeople"
                    :starts-open="callTranscripts.includes(session.file.value.fileId)"
                    :shows-times="config.showOverview"
                    :can-be-me="canBeMe"
                    :can-name="improvement.state.value !== 'working'"
                    @people="count => { hasPeople = count > 0 }" />

                <!-- Already during the recording: that is when people notice a wrong name -->
                <SectionPerson
                    v-if="session.file.value"
                    ref="sectionPerson"
                    :key="`person ${session.file.value.fileId}`"
                    :document="editorContainer"
                    :get-sections="session.getSections"
                    :get-element="session.getSectionElement"
                    :get-current="session.getCurrentSection"
                    :get-cuts="session.getCuts"
                    :name-person="session.namePerson"
                    :known="enteredPeople"
                    :can-be-me="canBeMe"
                    :can-name="improvement.state.value !== 'working'"
                    :can-undo="session.state.value === 'done'"
                    :is-away="session.isTextAway.value"
                    @done="isForMinutes && openMinutes()" />

                <!-- One of them at a time, where both do not fit beside each other -->
                <ChoiceBar v-if="hasPanel && layout === 'narrow'" v-model="view" class="workspace__views" :label="t('scribe', 'What to show')" :choices="views" @update:model-value="showNew" @again="showNew" />

                <div ref="workspaceBody" class="workspace__body">
                    <!-- The people stand on the left, or below their choice on the right. The page has the same order, otherwise nobody
                         gets from the choice to them with the Tab key. Moved, not made anew: somebody may be typing a name. -->
                    <div ref="peopleLeft" class="workspace__people" />
                    <Teleport v-if="hasPeoplePanel && peopleLeft" :to="sharesSide ? peopleRight : peopleLeft">
                        <PeoplePanel
                            ref="peoplePanel"
                            v-show="showsPeople"
                            :is-ready="session.state.value !== 'connecting'"
                            :people="session.speakers.value"
                            :selected-id="session.selectedSpeakerId.value"
                            :speaking-id="session.liveSpeaker.value?.id"
                            :level="session.level.value"
                            :detects-speakers="session.detectsSpeakers.value"
                            :will-detect="improves && session.goesOnWith.value === 'text'"
                            :has-lost-voices="session.hasLostVoices.value"
                            :said-by="session.saidBy.value"
                            @select="session.selectSpeaker"
                            :why-stays="session.whyStays"
                            @remove="removePerson"
                            @rename="renamePerson"
                            @me="nameMe"
                            @add="addPerson" />
                    </Teleport>
                    <CaptionView
                        v-if="session.isBusy.value && session.purpose.value === Purpose.CAPTIONS"
                        :segments="session.spokenSegments.value"
                        :live-text="session.liveText.value"
                        :is-kept="session.file.value !== null"
                        @keep="keepCaptions" />
                    <div
                        v-show="(session.file.value || session.hasOnlyText.value || session.expectsNotes.value) && !(isNarrow && view !== 'text')"
                        ref="workspaceDocument"
                        tabindex="-1"
                        class="workspace__document"
                        :class="{
                            // Whoever has read along in large letters goes on reading here, also when they come back
                            'workspace__document--large': readingSize || [Purpose.DICTATION, Purpose.CAPTIONS].includes(session.purpose.value),
                            'workspace__document--hidden': session.isBusy.value && session.purpose.value === Purpose.CAPTIONS,
                        }"
                        :style="readingSize && { '--reading-size': readingSize }">
                        <NcLoadingIcon v-if="session.isTextAway.value" class="opening" :size="44" :name="t('scribe', 'The text will be back in a moment …')" />
                        <div v-show="!session.hasOnlyText.value" ref="editorContainer" class="workspace__editor" :class="{ 'workspace__editor--editing': isEditing }" :style="{ '--edit-hint': editHint }" @click="startEditing" />
                        <!-- The document did not open. Always there, because useFollowEnd() looks at what is there in the beginning. -->
                        <div v-show="session.hasOnlyText.value" class="workspace__collected" role="region" :aria-label="t('scribe', 'Text of the transcript')" tabindex="0">
                            <p v-for="(paragraph, i) in session.collectedText.value.split('\n\n')" :key="i">{{ paragraph }}</p>
                        </div>
                        <div v-if="session.isBusy.value" class="workspace__live" :class="{ 'workspace__live--away': isAwayFromEnd }">
                            <NcButton v-if="isAwayFromEnd" class="workspace__jump" variant="primary" @click="jumpToEnd">
                                <template #icon><DownIcon :size="20" /></template>
                                {{ t('scribe', 'Go to the latest text') }}
                            </NcButton>
                            <LiveLine
                                :text="session.liveText.value"
                                :is-first="!session.spokenSegments.value.length"
                                :speaker="session.purpose.value === Purpose.MEETING ? session.liveSpeaker.value : null" />
                        </div>
                    </div>
                    <!-- Whoever only wants to write along makes room for the text -->
                    <button v-if="hasPanel && !isNarrow && isPanelHidden" ref="unfold" type="button" class="workspace__unfold" aria-expanded="false" :aria-label="unfoldLabel" :title="t('scribe', 'Show the overview')" @click="hidePanel(false)">
                        <ShowIcon :size="20" />
                        <span class="workspace__sideways">{{ t('scribe', 'Overview') }}</span>
                        <span v-if="noteCount" class="workspace__count">{{ noteCount }}</span>
                    </button>
                    <div v-if="sharesSide" class="workspace__side">
                        <ChoiceBar v-model="side" :label="t('scribe', 'What to show')" :choices="sides" @update:model-value="showNew" @again="showNew" />
                        <NcButton variant="tertiary" aria-expanded="true" :aria-label="t('scribe', 'Hide the overview')" :title="t('scribe', 'Hide the overview')" @click="hidePanel(true)">
                            <template #icon><HideIcon :size="20" /></template>
                        </NcButton>
                    </div>
                    <div ref="peopleRight" class="workspace__people" />
                    <!-- Kept while hidden: somebody may be writing there -->
                    <NotesPanel
                        v-if="session.hasNotes.value && hasPanel"
                        v-show="showsPanel"
                        ref="panel"
                        :key="`notes ${session.notesOf.value}`"
                        class="workspace__notes"
                        :file-id="session.notesOf.value"
                        :live="session.notes"
                        :title="session.title.value"
                        :people="notePeople"
                        :day="day"
                        :is-over="session.state.value === 'done'"
                        :is-readonly="session.isReadonly.value"
                        :is-shown="showsPanel"
                        :can-hide="layout !== 'narrow' && !sharesSide"
                        :draft="drafts.get(session.notesOf.value)"
                        @edit="loadPeople"
                        @goto="showPassage"
                        @hide="hidePanel(true)"
                        @minutes="openMinutes"
                        :can-look="hasAi && !isAiOff && !session.hasOnlyText.value"
                        :look="session.look.runs.get(session.notesOf.value)"
                        :is-text-coming="improvement.state.value === 'working'"
                        @read="session.readRest"
                        @look="session.lookThrough"
                        @look-cancel="session.look.cancel(session.notesOf.value)"
                        @leave="keepTyped" />
                    <!-- Until the document is there, nothing can be written down -->
                    <section v-else-if="hasPanel" v-show="showsPanel" class="workspace__notes workspace__notes--soon" :aria-label="t('scribe', 'Overview')">
                        <h3 v-if="layout !== 'narrow' && !sharesSide">{{ t('scribe', 'Overview') }}</h3>
                        <footer class="workspace__kinds">
                            <KindButtons :label="t('scribe', 'Write down the following:')" is-disabled />
                        </footer>
                    </section>
                    <!-- In the same place as below the overview: its name does not say that decisions and tasks are written down there -->
                    <footer v-if="sharesSide && side === 'people'" class="workspace__kinds">
                        <KindButtons :label="t('scribe', 'Write down the following:')" :is-disabled="!session.hasNotes.value" @choose="writeDown" />
                    </footer>
                </div>
                <footer v-if="isNarrow && session.isBusy.value && view !== 'notes'" class="workspace__kinds">
                    <KindButtons :label="t('scribe', 'Write down the following:')" :is-disabled="!session.hasNotes.value" @choose="writeDown" />
                </footer>
            </div>
        </NcAppContent>

        <MinutesDialog
            v-if="minutesText !== null"
            :file="session.file.value"
            :title="session.title.value"
            :text="minutesText"
            :can-share="config.canShare"
            :can-open="config.hasOffice"
            :can-name="improvement.state.value !== 'working' && !session.hasOnlyText.value"
            :is-from-captions="isFromCaptions"
            @name="nameForMinutes"
            @share="share"
            @close="closeMinutes" />
        <TidyDialog
            v-if="tidyText !== null"
            :file="session.file.value"
            :title="session.title.value"
            :text="tidyText"
            :create="files.create"
            @saved="showTidied"
            @close="tidyText = null" />
        <ShareDialog
            v-if="shared"
            :file="shared.file"
            :title="shared.title"
            :people="shared.people"
            @close="shared = null" />
        <CorrectionDialog
            v-if="selectedWord !== null"
            :selected="selectedWord"
            :count-word="session.countWord"
            @close="selectedWord = null"
            @correct="correctWord" />
        <ImportDialog
            v-if="isImporting"
            :language="config.language"
            :import-recording="importRecording"
            @close="isImporting = false"
            @done="showImport" />
        <KeysDialog v-if="showsKeys" :is-off="keysOff" :letters="letters" :works="works" @close="closeKeys" />
        <KeepDialog v-if="asksToKeep" @keep="answerToKeep(true)" @discard="answerToKeep(false)" @cancel="asksToKeep = false" />
        <ConsentModal :show="pendingStart !== null" :purpose="pendingStart?.purpose" :keeps-sound="improves && willImprove(pendingStart)" @confirm="confirmStart" @cancel="pendingStart = null" />
    </NcContent>
</template>

<script setup>
import { ref, computed, nextTick, onMounted, onBeforeUnmount, provide, shallowRef, watch } from 'vue'
import axios from '@nextcloud/axios'
import { loadState } from '@nextcloud/initial-state'
import { getCurrentUser, getRequestToken } from '@nextcloud/auth'
import { showConfirmation } from '@nextcloud/dialogs'
import '@nextcloud/dialogs/style.css'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { NcAppContent, NcButton, NcContent, NcLoadingIcon } from '@nextcloud/vue'
import PersonIcon from 'vue-material-design-icons/AccountOutline.vue'
import DownIcon from 'vue-material-design-icons/ArrowDown.vue'
import ShowIcon from 'vue-material-design-icons/ChevronLeft.vue'
import HideIcon from 'vue-material-design-icons/ChevronRight.vue'
import SuggestionIcon from 'vue-material-design-icons/CreationOutline.vue'
import CaptionView from './components/CaptionView.vue'
import KeepDialog from './components/KeepDialog.vue'
import ChoiceBar from './components/ChoiceBar.vue'
import ConsentModal from './components/ConsentModal.vue'
import CorrectionDialog from './components/CorrectionDialog.vue'
import ImportDialog from './components/ImportDialog.vue'
import ImprovementNote from './components/ImprovementNote.vue'
import KeysDialog from './components/KeysDialog.vue'
import KindButtons from './components/KindButtons.vue'
import LiveLine from './components/LiveLine.vue'
import MinutesDialog from './components/MinutesDialog.vue'
import NotesPanel from './components/NotesPanel.vue'
import PeoplePanel from './components/PeoplePanel.vue'
import ProblemView from './components/ProblemView.vue'
import RecordingBar from './components/RecordingBar.vue'
import ResultHeader from './components/ResultHeader.vue'
import SectionPerson from './components/SectionPerson.vue'
import ShareDialog from './components/ShareDialog.vue'
import StartView from './components/StartView.vue'
import TidyDialog from './components/TidyDialog.vue'
import TranscriptList from './components/TranscriptList.vue'
import TranscriptOverview from './components/TranscriptOverview.vue'
import { useFollowEnd } from './composables/useFollowEnd.js'
import { useImport } from './composables/useImport.js'
import { useImprovement } from './composables/useImprovement.js'
import { useLayout } from './composables/useLayout.js'
import { usePageTitle } from './composables/usePageTitle.js'
import { useSession } from './composables/useSession.js'
import { useTranscriptFiles } from './composables/useTranscriptFiles.js'
import { improvesLive } from './utils/engineChoice.js'
import { Purpose, PURPOSES } from './utils/purposes.js'
import { error } from './utils/logger.js'
import { dayOfTranscript } from './utils/recordingDay.js'
import { findPassage } from './utils/notes.js'
import { loadOwnWords } from './utils/ownWords.js'
import { releaseFile } from './utils/releaseFile.js'
import { isUnnamed } from './utils/overview.js'
import { readCaptionLook, rememberReadAlong, wasReadAlong } from './utils/captionLook.js'
import { replacedText } from './utils/replacedText.js'
import { highlightPassage } from './utils/showPassage.js'
import { currentPerson } from './utils/currentPerson.js'
import { personKey } from './utils/transcriptDocument.js'
import { areKeysOff, hasListOpen, isInText, isShortcut, isWithoutKeyboard, kindLetters, readKey } from './utils/shortcuts.js'
import { readStartChoice, soundToKeep } from './utils/startChoice.js'
import { savedText, unsavedText } from './utils/savedText.js'
import { readDictation } from './utils/tidyText.js'
import { announce, announcement } from './utils/announce.js'
import { hideMessages, offerUndo, tell, tellError, tellNews } from './utils/tell.js'

const config = loadState('scribe', 'config', {})
/** IDs of the user's own transcripts of calls in Talk */
const callTranscripts = loadState('scribe', 'callTranscripts', [])
/** An AI for texts is there, see TextService */
const hasAi = loadState('scribe', 'hasAi', false)
const user = getCurrentUser()
const folder = config.defaultFolder || '/Scribe'

const files = useTranscriptFiles({ userId: user.uid, folder })
let words = config.words ?? []
const improves = improvesLive(config)
const session = useSession({ user, files, improves, getWords: () => words, hasAi, onLooked: tellLooked, isNeeded: () => Boolean(panel.value?.unsaved()), isOccupied })
/**
 * Forms change the document, and dialogs know its file by the name it has now. The more accurate text does not wait for
 * dialogs: the one for the minutes waits for that text itself.
 */
function isOccupied(what) {
    // Sharing needs the name the file has now, and a title may come together with the text
    if (panel.value?.isEditing || shared.value !== null) return true
    return what === 'title' && (Boolean(sectionPerson.value?.isInUse()) || hasDialog())
}
const hasDialog = () => [minutesText.value, tidyText.value, selectedWord.value, shared.value].some(is => is !== null)

const editorContainer = ref(null)
const pendingStart = ref(null)
const listFailed = ref(false)
const minutesText = ref(null) // transcript of the open minutes dialog
const showsWorkspace = computed(() => !['idle', 'failed'].includes(session.state.value))
let lastStart = null

// Follow the text while recording. In narrow windows the area around the
// document scrolls instead of the document itself.
const workspace = ref(null)
const workspaceBody = ref(null)
const workspaceDocument = ref(null)
const { isAway: isAwayFromEnd, jumpToEnd } = useFollowEnd({
    getScroller: () => [workspaceDocument.value, workspaceBody.value]
        .find(element => element && getComputedStyle(element).overflowY === 'auto') ?? null,
    content: editorContainer,
    isActive: session.isBusy,
    // A name in the text can be corrected with a click, see SectionPerson
    isPointedAt: () => Boolean(sectionPerson.value?.isInUse()) || editorContainer.value.querySelector('.ProseMirror > p :is(strong, b, .mention):hover') !== null,
})

// Decisions, tasks, open questions and notes, beside the text or in its place
const { layout, isLow } = useLayout(workspace)
const panel = ref(null)
const unfold = ref(null)
/** Its place is there from the first moment, also while the document is still on its way. Otherwise the people stood on the left for a second, and what somebody typed there went into the text. */
const hasPanel = computed(() => session.hasNotes.value
    ? !session.isReadonly.value || session.notes.notes.value.length > 0
    : session.isBusy.value && session.expectsNotes.value)
const isNarrow = computed(() => hasPanel.value && layout.value === 'narrow')
const chosenView = ref('text') // narrow: 'text' | 'notes', and 'people' if the window is low
const side = ref('notes') // medium: 'notes' | 'people'
const peopleLeft = ref(null)
const peopleRight = ref(null)
const hasPeoplePanel = computed(() => session.isBusy.value && session.purpose.value === Purpose.MEETING)
const hasPeopleView = computed(() => isNarrow.value && isLow.value && hasPeoplePanel.value)
const view = computed({ get: () => chosenView.value === 'people' && !hasPeopleView.value ? 'text' : chosenView.value, set: (id) => { chosenView.value = id } })
const HIDDEN_KEY = 'scribe-overview-hidden'
const isPanelHidden = ref(readHidden())
function readHidden() {
    try {
        return localStorage.getItem(HIDDEN_KEY) === 'true'
    } catch {
        return false // without storage it is just not remembered
    }
}
async function hidePanel(is) {
    isPanelHidden.value = is
    try {
        localStorage.setItem(HIDDEN_KEY, is)
    } catch {
        // see readHidden()
    }
    await nextTick()
    is ? unfold.value?.focus({ preventScroll: true }) : panel.value?.focus()
}
const sharesSide = computed(() => hasPanel.value && layout.value === 'medium' && !isPanelHidden.value && hasPeoplePanel.value)
// The browser takes the focus away from whatever is moved in the page
let typedIn = null
watch(sharesSide, () => { typedIn = document.activeElement?.closest('.people') ? document.activeElement : null }, { flush: 'sync' })
watch(sharesSide, () => { if (typedIn?.isConnected) typedIn.focus({ preventScroll: true }) }, { flush: 'post' })
const showsPanel = computed(() => hasPanel.value && (isNarrow.value ? view.value === 'notes' : !isPanelHidden.value && (!sharesSide.value || side.value === 'notes')))
const showsPeople = computed(() => isNarrow.value ? view.value === (hasPeopleView.value ? 'people' : 'text') : !sharesSide.value || side.value === 'people')
/** Until the page is loaded again */
const isAiOff = ref(false)
/** It takes minutes, so most people are somewhere else by then */
function tellLooked({ title, state, count, isOff }) {
    const plain = { escape: false, sanitize: false }
    if (state === 'off' || isOff) {
        isAiOff.value = true
        tellError(t('scribe', 'The administrators have switched off the AI for texts.'))
    } else if (state === 'failed') tellError(t('scribe', 'The AI did not answer about “{title}”.', { title }, undefined, plain))
    else if (count === null) tellNews(t('scribe', 'The AI has read “{title}”. Its suggestions stand in the overview there.', { title }, undefined, plain))
    else tellNews(count === 0 ? t('scribe', 'The AI has found nothing new.') : t('scribe', 'New suggestions: {count}', { count }))
}
/** For every meeting, once somebody has switched it on. They have to see it wherever they are on the page. */
const isAiReading = computed(() => session.hasNotes.value && session.notes.hasAi.value && session.notes.aiState.value !== 'off')
async function switchAiOff() {
    session.notes.setAi(false)
    announce(t('scribe', 'Suggestions are switched off.'))
    await keepFocus()
}
const noteCount = computed(() => session.notes.notes.value.length)
const unfoldLabel = computed(() => t('scribe', 'Show the overview, entries: {count}', { count: noteCount.value }))

const notesChoice = computed(() => {
    const count = session.notes.suggestions.value.length
    return { id: 'notes', label: t('scribe', 'Overview'), badge: count ? { icon: SuggestionIcon, title: t('scribe', 'Suggestions of the AI'), text: t('scribe', '{count} new', { count }) } : null }
})
const peopleChoice = computed(() => {
    const count = session.speakers.value.filter(({ isNew }) => isNew).length
    return { id: 'people', label: t('scribe', 'People'), badge: count ? { icon: PersonIcon, title: t('scribe', 'Voices without a name'), text: t('scribe', '{count} new', { count }) } : null }
})
const views = computed(() => [{ id: 'text', label: t('scribe', 'Full text') }, notesChoice.value, ...(hasPeopleView.value ? [peopleChoice.value] : [])])
const sides = computed(() => [notesChoice.value, peopleChoice.value])
/** Whoever presses "Overview, 4 new" wants to see these four */
async function showNew() {
    await nextTick()
    if (showsPanel.value && session.state.value !== 'done') panel.value?.showSuggestions()
}
async function showNotes() {
    view.value = side.value = 'notes'
    await nextTick()
}
/** @param {HTMLElement|null} backTo see capture() in NotesView */
async function writeDown(kind, backTo = null) {
    await showNotes()
    panel.value.capture(kind, backTo)
}

/** What somebody was typing when they went to another transcript, by the ID of the file. Only as long as the page is open. */
const drafts = new Map()
const draftTitles = new Map()
function keepTyped(fileId, unsaved, title) {
    drafts.set(fileId, unsaved)
    draftTitles.set(fileId, title)
}
/** @returns {string|undefined} title of another transcript where something is not saved. For the open one, its form knows it. */
const findUnsaved = () => draftTitles.get([...drafts].find(([fileId, unsaved]) => unsaved && fileId !== session.notesOf.value)?.[0])
function showText() {
    view.value = 'text'
    side.value = 'notes'
}
watch(() => session.hasNotes.value && session.notesOf.value, (fileId) => {
    // Somebody may have chosen the people while the document was on its way
    if (!session.isBusy.value) showText()
    if (fileId) loadPeople()
}, { flush: 'sync' })
const notePeople = shallowRef([])
const loadPeople = () => { notePeople.value = session.listPeople() }
watch(session.speakers, () => { if (session.hasNotes.value) loadPeople() }, { deep: true, flush: 'post' })
/** For "bis Mittwoch": the day of the recording, not today */
const day = computed(() => {
    if (session.state.value !== 'done' || !session.isEditorReady.value) return null
    return dayOfTranscript(session.getText())
})

/** In a small window the overview may stand in its place, and nothing out of sight gets the cursor */
async function skipToText() {
    if (isNarrow.value) view.value = 'text'
    await nextTick()
    session.focusText({ fromBeginning: true })
}

/** Show what was said about an entry, and mark it */
async function showPassage(at, note) {
    const sections = session.getSections()
    const section = sections[findPassage({ ...note, at }, sections)]
    if (!section) return
    const comesFromPanel = isNarrow.value
    if (isNarrow.value) view.value = 'text'
    await nextTick()
    const quote = highlightPassage(session.getSectionElement(section), { ...note, at }, section)
    if (quote) announce(quote)
    // In a small window the button is gone. Beside the text somebody goes on with the overview.
    if (comesFromPanel) workspaceDocument.value.focus({ preventScroll: true })
}

/** The overview stands beside it, so the text begins with what was said */
function skipNotes() {
    const [first] = session.getSections()
    if (isNarrow.value || !showsPanel.value || !noteCount.value || !first) return
    const scroller = workspaceDocument.value
    const top = session.getSectionElement(first)?.getBoundingClientRect().top
    if (top !== undefined && getComputedStyle(scroller).overflowY === 'auto') scroller.scrollTop += top - scroller.getBoundingClientRect().top - SPACE_ABOVE_PX
}
const SPACE_ABOVE_PX = 60 // the tools of the editor stay at the top

async function loadFiles() {
    listFailed.value = false
    try {
        await files.load()
    } catch {
        listFailed.value = true
    }
}

function requestStart(options) {
    if (config.requireConsent && PURPOSES[options.purpose].needsConsent) {
        pendingStart.value = options
    } else {
        start(options)
    }
}

function confirmStart() {
    const options = pendingStart.value
    pendingStart.value = null
    start(options)
}

usePageTitle(() => session.step.value === 'confirm' ? t('scribe', 'Speech recognition is ready') : session.isBusy.value && session.lostMicrophone?.value ? t('scribe', 'The microphone is gone.') : null)

const hasMicrophone = ref(false)
function start(options) {
    lastStart = options
    hasMicrophone.value = options.source !== 'tab'
    showText()
    readWords()
    return session.start({ ...options, container: editorContainer.value })
}

/** More for a dictation that was finished, maybe days ago */
function goOn() {
    const { keep, language } = readStartChoice()
    return start({ purpose: Purpose.DICTATION, source: 'microphone', keep: soundToKeep(Purpose.DICTATION, keep), language, goesOn: true })
}

function retry() {
    return start(lastStart)
}

/** See the styles below */
const SMALL_PX = 600
const MAX_READING_PX = 48
const readingSize = ref(null)
function setReadingSize(isReadAlong) {
    readingSize.value = isReadAlong ? `${Math.min(readCaptionLook().size, MAX_READING_PX)}px` : null
}
/** Reading along keeps nothing by itself. Without this question a whole talk was gone with one click, and no way back. */
const asksToKeep = ref(false)
const isKeeping = ref(false) // pressed, but the file may not be there yet
const hasRead = () => session.spokenSegments.value.length > 0 || session.liveText.value.trim() !== ''
function askToFinish() {
    if (session.purpose.value !== Purpose.CAPTIONS || session.file.value || isKeeping.value || !hasRead()) return finish()
    asksToKeep.value = true
}
function answerToKeep(isWanted) {
    if (!asksToKeep.value) return // the second click of a double click
    asksToKeep.value = false
    // Nobody waits for the file here: stop() does, and keeps the text on the page if there is none
    if (isWanted) keepCaptions()
    return finish()
}
// The recording goes on behind the question, and may end without an answer
watch(session.isBusy, (isBusy) => { if (!isBusy) asksToKeep.value = isKeeping.value = false })
async function finish() {
    announcement.value = ''
    const isForReading = [Purpose.DICTATION, Purpose.CAPTIONS].includes(session.purpose.value)
    const isReadAlong = session.purpose.value === Purpose.CAPTIONS
    setReadingSize(isReadAlong)
    const isLonger = lastStart.goesOn
    await session.stop()
    if (session.hasLostText?.value) tellError(t('scribe', 'The recording could not be turned into text. Please try again or contact your administration.'))
    if (isReadAlong && session.file.value) rememberReadAlong(session.file.value.fileId)
    // Whoever has just finished goes through it: what is new stands at the end
    isLonger ? showEnd() : showBeginning()
    if (!isLonger) skipNotes()
    // On an enlarged page, title and buttons would be all there is to see
    if (isForReading && !isLonger && session.file.value && window.innerHeight <= SMALL_PX) {
        // Behind the title and the date, which are followed by a line
        const text = editorContainer.value.querySelector('.ProseMirror > hr')?.nextElementSibling ?? workspaceDocument.value
        workspace.value.scrollTop += text.getBoundingClientRect().top - workspace.value.getBoundingClientRect().top
        tell(resultText())
    } else announce(resultText())
    await loadFiles()
}

/** What the page shows after the end, see ResultHeader */
function resultText() {
    const [hasFile, hasSound, hasFailed] = [session.file.value, session.audioFile.value, session.audioFailed.value]
    if (session.isTextUnsaved.value) return unsavedText()
    if (!hasFile && !hasSound) return hasFailed ? t('scribe', 'The recording could not be saved') : t('scribe', 'Nothing was saved')
    return hasFailed ? t('scribe', 'The text is saved, but the audio recording could not be stored.') : savedText(folder)
}

/**
 * The tools of the editor only appear for whoever writes there. Before, they were the first thing above the text: nobody
 * needed them, and many wondered what they are for. In their place it says how to change the text, so nothing moves.
 */
const isEditing = ref(false)
const editHint = JSON.stringify(t('scribe', 'You can change the text directly.')) // for the styles below
function followFocus({ target }) {
    // Not the frame around it, which gets the focus with a click beside the text
    if (editorContainer.value?.contains(target)) isEditing.value = target.closest('.ProseMirror, .text-menubar') !== null
    // The menus of the editor open elsewhere on the page
    else if (target.closest?.('#content-vue')) isEditing.value = false
}
function startEditing({ target }) {
    if (!isEditing.value && target.closest('.text-menubar')) session.focusText()
}
onMounted(() => document.addEventListener('focusin', followFocus))
onBeforeUnmount(() => document.removeEventListener('focusin', followFocus))

/** What scrolls depends on the size of the window */
function showBeginning() {
    for (const { value } of [workspace, workspaceBody, workspaceDocument]) value.scrollTop = 0
}

function showEnd() {
    for (const { value } of [workspace, workspaceBody, workspaceDocument]) value.scrollTop = value.scrollHeight
}

/** @returns {Promise<boolean>} false if something would get lost, and somebody wants to stay */
let leaveCount = 0
async function leave() {
    leaveCount++
    // While somebody has waited, a recording may have begun
    if (await session.close() || session.isBusy.value) return !session.isBusy.value
    const isSure = await showConfirmation({
        name: t('scribe', 'Discard what is not saved?'),
        text: unsavedText(),
        labelConfirm: t('scribe', 'Discard'),
        labelReject: t('scribe', 'Cancel'),
    })
    if (isSure) await session.close({ isSure })
    return isSure
}
async function saveAgain() {
    await session.saveAgain()
    if (session.isTextUnsaved.value) tellError(t('scribe', 'The text could not be saved.'))
}
/** Whoever has pressed the button, or the page has tried again by itself */
watch(session.isTextUnsaved, (is) => {
    if (is || session.state.value !== 'done' || !session.file.value) return
    announce(savedText(folder))
    loadFiles()
})

/** @param {boolean} hasNoMouse whoever opens it with the keyboard or a screen reader wants to be there, not in the list */
async function openTranscript(file, hasNoMouse = false) {
    const isLeft = leave()
    const own = leaveCount
    // Closing may take a moment, and whoever has clicked something else meanwhile wants that
    if (!await isLeft || own !== leaveCount) return
    announcement.value = ''
    try {
        setReadingSize(wasReadAlong(file.fileId))
        await session.open(file, editorContainer.value)
        showBeginning()
        await nextTick()
        skipNotes()
        if (hasNoMouse) workspace.value.focus({ preventScroll: true })
        announce(t('scribe', '“{title}” is open', { title: file.title }, undefined, { escape: false, sanitize: false }))
    } catch (err) {
        error('Could not open transcript', err)
        // A page that is older than the Text app cannot open anything any more
        tellError(t('scribe', 'The transcript could not be opened. Reload the page and try again.'))
        await session.close({ isSure: true })
    }
}

// Let others read a transcript or its minutes: { file, title, people }
const shared = shallowRef(null)
function share(file, title) {
    minutesText.value = null
    const people = session.getSections().map(({ key, name, userId }) => [key, { key, name, userId }])
    shared.value = { file, title, people: [...new Map(people).values()] }
}

async function removeTranscript(file) {
    const plain = { escape: false, sanitize: false }
    const isSure = await showConfirmation({
        // Without the title: Nextcloud lays the X over a long one
        name: t('scribe', 'Delete this transcript?'),
        text: [
            config.hasTrash
                ? t('scribe', '“{title}” goes to the deleted files. You will find it there for a while, if you need it again after all.', { title: file.title }, undefined, plain)
                : t('scribe', '“{title}” cannot be brought back afterwards.', { title: file.title }, undefined, plain),
            t('scribe', 'Whoever you have shared it with cannot read it any more either.'),
            // It may as well belong to another recording of the same day
            file.hasSound && t('scribe', 'The sound recording with the same name stays in Files.'),
        ].filter(Boolean).join(' '),
        labelConfirm: t('scribe', 'Delete'),
        labelReject: t('scribe', 'Cancel'),
    })
    if (!isSure) return
    try {
        // Text keeps an open file locked. A title that has waited comes with close(), and then the file has another path.
        let now = file
        const stop = watch(session.file, (open) => { if (open?.fileId === file.fileId) now = { ...file, path: open.path } }, { immediate: true, flush: 'sync' })
        try {
            if (session.file.value?.fileId === file.fileId) await session.close({ isSure: true })
        } finally {
            stop()
        }
        await files.remove(now)
        // The new title has asked for the list as well, and that answer may still know this file
        if (now.path !== file.path) await loadFiles()
        drafts.delete(file.fileId)
        session.look.cancel(file.fileId)
        tell(t('scribe', '“{title}” is deleted', { title: file.title }, undefined, plain))
    } catch (err) {
        error('Could not delete a transcript', err)
        tellError(err.response?.status === 423
            ? t('scribe', '“{title}” is open in another window or at somebody else. Try again when it is closed.', { title: file.title }, undefined, plain)
            : t('scribe', '“{title}” could not be deleted.', { title: file.title }, undefined, plain))
    }
}

// More accurate text, written on the server after the recording
const improvedFile = ref(null) // second file, if the transcript had been changed
const finishedFileId = computed(() => session.state.value === 'done' ? session.file.value?.fileId ?? null : null)
const improvement = useImprovement(finishedFileId, useImprovedText, () => improving !== null && !improving.hasAsked)
watch(finishedFileId, () => { improvedFile.value = null })
/** The text that waits for the user: which files were there before, and the name of the transcript */
let improving = null
/** Somebody was writing for so long that the server has made a file of its own, see ReworkService */
watch(improvement.state, async (state) => {
    if (state !== 'gone' || !improving) return
    const { known, name, fileId } = improving
    await loadFiles()
    if (finishedFileId.value !== fileId || improvement.state.value !== 'gone') return
    const own = t('scribe', '%s (improved)').replace('%s', () => name)
    improvedFile.value = files.files.value.find(file => !known.has(file.fileId) && (file.title === own || file.title.startsWith(`${own} (`))) ?? null
})

/** The document is closed for a moment then. Nobody loses what they are typing in the overview: it waits for them. */
function untilFormIsClosed() {
    return new Promise((resolve) => {
        const stop = watch(() => Boolean(panel.value?.isEditing), (is) => {
            if (is) return
            resolve()
            nextTick(() => stop())
        }, { immediate: true })
    })
}

async function useImprovedText(id) {
    const { fileId, path } = session.file.value
    const own = improving = { fileId, known: new Set(files.files.value.map(file => file.fileId)), name: path?.split('/').pop().replace(/\.md$/i, '') ?? session.title.value, hasAsked: false }
    await untilFormIsClosed()
    if (session.file.value?.fileId !== fileId || session.state.value !== 'done') throw new Error('Another transcript is open')
    if (improvement.state.value === 'gone') throw new Error('It does not wait any more')
    const { data } = await session.replaceText(() => {
        own.hasAsked = true
        return axios.post(generateUrl('/apps/scribe/api/recordings/{id}/apply', { id }), { notify: document.hidden })
    }, () => improvement.state.value === 'working')
    if (data.isReplaced) {
        // The document cannot be shown here, so the page still has the text from the recording
        if (session.hasOnlyText.value) tell(t('scribe', 'The more accurate text is saved. Reload the page to see it.'))
        else tell(improvement.isImport.value ? t('scribe', 'The text is ready') : t('scribe', 'The text is now more accurate'))
        return
    }
    await loadFiles()
    improvedFile.value = files.files.value.find(file => file.fileId === data.fileId) ?? null
}

/** Only what ends up in a document is improved */
function willImprove(options) {
    return options !== null && options.keep !== 'audio' && PURPOSES[options.purpose].writesDocument
}

// Recordings made elsewhere
const isImporting = ref(false)
const { importRecording } = useImport(files)

async function showImport(file) {
    isImporting.value = false
    await loadFiles()
    await openTranscript(file)
}

// Correct a word everywhere, and in later recordings
const selectedWord = ref(null)
// … or who has said something
const sectionPerson = ref(null)
/** Everybody with a name in this recording, also those no voice was taken for. An older transcript has nothing to do with them. */
const enteredPeople = computed(() => session.purpose.value === null ? [] : session.speakers.value.filter(({ name }) => !isUnnamed(name)).map(({ name, assignedUser }) => ({ name, userId: assignedUser?.id ?? null })))
const resultHeader = ref(null)
let isForMinutes = false // back to them as soon as everybody has a name
/** Text may never answer. Somebody who has pressed a button waits for so long at most. */
const THERE_MS = 10_000
/**
 * With a new title or the more accurate text the document is closed for a moment. Until then there is no text to read.
 *
 * @returns {Promise<boolean>} false if it does not come back in time, or something else is shown by then
 */
async function isTextThere() {
    const fileId = session.file.value?.fileId
    const isAway = () => session.isTextAway.value && session.file.value?.fileId === fileId
    if (isAway()) {
        await new Promise((resolve) => {
            const timer = setTimeout(resolve, THERE_MS)
            const stop = watch(isAway, (is) => {
                if (is) return
                clearTimeout(timer)
                resolve()
                stop()
            }, { flush: 'sync' })
            setTimeout(stop, THERE_MS)
        })
    }
    return !session.isTextAway.value && session.file.value?.fileId === fileId && session.isEditorReady.value
}
const tellNotThere = () => tellError(t('scribe', 'The text is not there right now. Please try again in a moment.'))
async function openCorrection() {
    if (!await isTextThere()) return tellNotThere()
    selectedWord.value = session.getSelectedWord()
}
async function openMinutes() {
    if (!await isTextThere()) return tellNotThere()
    isForMinutes = false
    minutesText.value = session.getText({ isForMinutes: true })
}
/** Back to where people came from. After naming somebody, that button is long gone, and Tab would begin at the top of the page. */
async function closeMinutes() {
    minutesText.value = null
    await nextTick()
    await new Promise(resolve => setTimeout(resolve)) // the dialog gives the focus back itself, if it can
    if (isFocusLost()) resultHeader.value?.focusMinutes()
}
function nameForMinutes() {
    minutesText.value = null
    isForMinutes = true
    sectionPerson.value.openUnnamed()
}
const hasPeople = ref(false)
/** Together with all other buttons, and not a moment later: then everything below moved away from under the mouse */
watch(session.isDictation, (is) => { hasPeople.value = is === false && session.getSections().length > 0 }, { flush: 'sync' })
/** "That's me" makes sense: somebody has taken part, and may change it */
const canBeMe = computed(() => !session.isReadonly.value && readingSize.value === null && session.purpose.value !== Purpose.CAPTIONS)
/** Which source a call had is not stored. Whoever only allows this device never gets the captions of Talk. */
const isFromCaptions = computed(() => callTranscripts.includes(session.file.value?.fileId) && config.transcriptionMode !== 'offline')

/** Text of the dictation that is being tidied up, null if none is */
const tidyText = ref(null)
async function openTidy() {
    if (!await isTextThere()) return tellNotThere()
    const text = session.getText()
    if (readDictation(text, session.title.value).body) tidyText.value = text
    else tell(t('scribe', 'There is no text yet that could be tidied up.'))
}
/** What was told before is about something else, and lies over what has to be checked in the dialog */
watch(() => hasDialog() || isImporting.value, (is) => { if (is) hideMessages() }, { flush: 'sync' })
async function showTidied(file) {
    tidyText.value = null
    await loadFiles()
    await openTranscript(file)
    tell(t('scribe', '“{title}” is saved. Your dictation stays as it is.', { title: file.title }, undefined, { escape: false, sanitize: false }))
}

async function correctWord({ wrong, right, count, remembers, goesOn }) {
    if (!goesOn) selectedWord.value = null
    const takeBack = session.correctWord(wrong, right)
    if (!takeBack) {
        tellError(t('scribe', 'The text could not be changed.'))
        return
    }
    const remembered = remembers ? rememberWord(right, wrong) : null
    offerUndo(replacedText({ wrong, right, count, remembers }), async () => {
        if (!takeBack()) tellError(t('scribe', 'The text has been changed since. Use undo in the text instead.'))
        const before = await remembered
        if (before) await saveWords(before.before, before.words)
    }, { isSaid: goesOn })
}

/** Another tab may have entered some since this page was opened. The start does not wait for them. */
async function readWords() {
    const before = words
    const now = await loadOwnWords()
    if (now && words === before) words = now
}

/** @returns {Promise<{before: Array, words: Array}|null>} the own words before and after, null if it failed */
async function rememberWord(word, heard) {
    try {
        const { data } = await axios.post(generateUrl('/apps/scribe/api/words'), { word, heard })
        words = data.allWords
        return data
    } catch (err) {
        error('Could not remember a word', err)
        tellError(t('scribe', 'The word is corrected here, but could not be remembered for new recordings.'))
        return null
    }
}

async function saveWords(own, wordsBefore) {
    try {
        words = (await axios.put(generateUrl('/apps/scribe/api/settings'), { words: own, wordsBefore })).data.allWords
    } catch (err) {
        error('Could not restore the words', err)
        tellError(t('scribe', 'The change could not be saved.'))
    }
}

async function rename(title) {
    try {
        const isShown = await session.rename(title)
        await loadFiles()
        if (isShown) tell(t('scribe', 'Title changed'))
    } catch (err) {
        error('Could not rename transcript', err)
        tellError(t('scribe', 'The title could not be changed.'))
    }
}

async function keepCaptions() {
    isKeeping.value = true
    try {
        await session.keepCaptions()
    } catch {
        isKeeping.value = false
        tellError(t('scribe', 'The text could not be saved.'))
    }
}

function addPerson(name, assignedUser) {
    const { id } = session.addSpeaker({ name, user: assignedUser })
    // If the voices are told apart, everything would go to this person from now on
    if (!session.detectsSpeakers.value) session.selectSpeaker(id, { isClick: false })
    keepFocus()
}

function renamePerson(...person) {
    session.renameSpeaker(...person)
    keepFocus()
}

/** "That's me" at a voice: the same as choosing oneself in the list, and back */
function nameMe(id) {
    const { key, name: myName } = currentPerson()
    const listed = session.speakers.value
    const { name, isNew } = listed.find(speaker => speaker.id === id)
    const expected = listed.find(({ isExpected, assignedUser }) => isExpected && personKey({ userId: assignedUser?.id ?? null }) === key)
    // What was theirs already must not go back to the voice
    const ownTasks = session.notes.notes.value.filter(({ person }) => person === myName)
    renamePerson(id, myName, { id: user.uid, displayName: myName })
    offerUndo(t('scribe', '{old} is now {name}', { old: name, name: myName }, undefined, { escape: false, sanitize: false }), () => {
        const speaker = session.speakers.value.find(other => other.id === id)
        // Somebody may have given it another name since, or the recording is over
        if (!session.isBusy.value || speaker?.assignedUser?.id !== user.uid) return tellError(t('scribe', 'The name could not be changed.'))
        session.renameSpeaker(id, name)
        speaker.isNew = isNew
        if (expected) session.addSpeaker({ name: expected.name, user: expected.assignedUser })
        for (const task of ownTasks) {
            const renamed = session.notes.notes.value.find(({ text, at, person }) => text === task.text && at === task.at && person === name)
            if (renamed) session.notes.change(renamed, task)
        }
    })
}

/** What a screen reader says when the focus comes here. Without it, that is everything that stands here, in one go. */
const workspaceLabel = computed(() => ({
    connecting: t('scribe', 'Getting ready …'),
    recording: session.purpose.value === Purpose.CAPTIONS ? t('scribe', 'Read along') : t('scribe', 'The recording is running'),
    paused: t('scribe', 'Paused'),
    finishing: t('scribe', 'Writing down the last words …'),
}[session.state.value] ?? t('scribe', 'Transcript')))

/**
 * A focused button that disappears would send keyboard users back to the top
 * of the page. From here, Tab leads to the next button and the shortcuts work.
 */
const isFocusLost = () => !document.activeElement || document.activeElement === document.body
async function keepFocus() {
    await nextTick()
    if (isFocusLost() && showsWorkspace.value) workspace.value?.focus({ preventScroll: true })
}
watch(session.state, keepFocus)
// While speech recognition gets ready, buttons of the bar come and go as well. Whoever was on nothing before stays there.
watch([session.step, session.other], () => { if (!isFocusLost()) keepFocus() })

async function copy() {
    if (!await isTextThere()) return tellNotThere()
    try {
        // A dictation may be a letter: whoever copies it wants to send it, without a title and the time above it
        const text = session.getText()
        await navigator.clipboard.writeText(session.isDictation.value === true && readDictation(text, session.title.value).body || text)
        tell(t('scribe', 'Text copied'))
    } catch (err) {
        error('Copy failed', err)
        tellError(t('scribe', 'The text could not be copied.'))
    }
}

// Keys: a whole meeting without the mouse
const keysOff = areKeysOff()
const letters = kindLetters()
const showsKeys = ref(false)
const peoplePanel = ref(null)
provide('scribeKeys', isWithoutKeyboard() ? null : { letters, isOff: keysOff, show: () => { showsKeys.value = true } })
provide('scribeHasKeys', !keysOff)
/** What can be done with a key right now, for the keys and for the window that explains them. */
const works = computed(() => {
    const state = session.state.value
    // In a pause nobody is speaking. If the server tells the voices apart, everything would go to this person from then on.
    const choosesPeople = state === 'recording' && session.purpose.value === Purpose.MEETING && !session.detectsSpeakers.value
    const people = session.speakers.value.length
    const changesPeople = hasPeoplePanel.value && ['recording', 'paused'].includes(state)
    return {
        pause: { recording: 'pause', paused: 'resume' }[state] ?? null,
        people: choosesPeople ? people : 0,
        add: changesPeople,
        remove: changesPeople && people > (session.detectsSpeakers.value ? 0 : 1),
        // CaptionView looks after these itself
        lookBack: state !== 'done' && session.purpose.value === Purpose.CAPTIONS,
        // Also after the end, as long as the four buttons are there
        write: hasPanel.value && session.hasNotes.value && !session.isReadonly.value,
    }
})
const hasKeys = computed(() => !keysOff && showsWorkspace.value && (works.value.pause !== null || works.value.write))

/**
 * The key that has just done something, until it is let go. The browser repeats it to wherever the focus is by then: "ddd" took the
 * place of the proposal in the form that d had opened.
 */
let held = null
/**
 * … and when. A worn key bounces and sends itself twice, faster than any finger. No longer than that for a letter that opens a
 * form: “n” and then “nur” lost its first letter. What acts at once has more time: a hand that trembles presses twice within
 * 80 to 170 ms, and the space bar went on with a recording that somebody had just paused.
 */
let latest = { code: '', at: 0, ms: 0 }
const BOUNCE_MS = 40
const TREMBLE_MS = 200
function dropRepeated(event) {
    const isAgain = !event.repeat && event.code !== '' && event.code === latest.code && event.timeStamp - latest.at < latest.ms
    if (isAgain) {
        held = event.code
        // Maybe not for the last time
        latest.at = event.timeStamp
    } else if (!event.repeat) held = null
    if (held === null || event.code !== held) return
    event.preventDefault()
    event.stopPropagation()
}
const letGo = ({ code }) => { if (code === held) held = null }

function handleKeydown(event) {
    if (!hasKeys.value) return
    if (!isShortcut(event)) return
    const pressed = readKey(event, letters)
    // The space bar already presses a focused button
    if (!pressed || (pressed.name === 'pause' && event.target.closest?.('button, a, input'))) return
    const can = works.value
    const act = {
        pause: can.pause && (() => session[can.pause]()),
        choose: pressed.number <= can.people && (() => choosePerson(pressed.number)),
        add: can.add && addWithKey,
        remove: can.remove && removeLowest,
        write: can.write && (() => writeWithKey(pressed.kind)),
        help: () => { showsKeys.value = true },
    }[pressed.name]
    if (!act) return
    // Otherwise the letter would stand in the form it opens
    event.preventDefault()
    if (event.repeat) return
    held = event.code
    latest = { code: event.code, at: event.timeStamp, ms: pressed.name === 'write' ? BOUNCE_MS : TREMBLE_MS }
    act()
}

/**
 * In the text every key is a letter. Esc is the way out, and the keys work again. Text keeps this key for itself, so it is noticed
 * before Text gets it, and Text does first what it does with it. The first Esc is for a list it has opened, as behind an @.
 */
function leaveText(event) {
    if (event.key !== 'Escape' || event.isComposing || !hasKeys.value || !isInText(event) || !editorContainer.value?.contains(event.target) || hasListOpen()) return
    setTimeout(() => {
        if (editorContainer.value?.contains(document.activeElement)) workspace.value?.focus({ preventScroll: true })
    })
}

function choosePerson(number) {
    session.selectSpeaker(session.speakers.value[number - 1].id)
    // Otherwise the space bar would press the person clicked before
    workspace.value?.focus({ preventScroll: true })
}

/** Nobody sees from elsewhere that a form is open, and two of them at a time are one too many */
async function goOnTyping() {
    const form = peoplePanel.value?.findTyped()
    if (!form && !panel.value?.unsaved()) return false
    await (form ? showPeople() : unfoldNotes())
    form ? form.focus() : panel.value.goOn()
    return true
}
async function showPeople() {
    view.value = hasPeopleView.value ? 'people' : 'text'
    side.value = 'people'
    await nextTick()
}
/** Whoever has hidden the overview does not want to write blindly */
async function unfoldNotes() {
    if (!isNarrow.value) isPanelHidden.value = false
    await showNotes()
}
async function writeWithKey(kind) {
    // An entry that only waits for the end of its sentence is written down by capture()
    if (peoplePanel.value?.findTyped()) return goOnTyping()
    // Whoever is in the overview stays there. From elsewhere they come back to where the space bar means the recording.
    const backTo = panel.value.hasFocus() ? null : workspace.value
    await unfoldNotes()
    panel.value.capture(kind, backTo)
}
async function addWithKey() {
    if (await goOnTyping()) return
    await showPeople()
    peoplePanel.value?.startAdding(workspace.value)
}
/** Somebody was added by mistake. Nobody loses a word: whoever has said something stays. */
function removeLowest() {
    // A name that is just being typed would go with the person
    if (peoplePanel.value?.findTyped()) return goOnTyping()
    removePerson(session.speakers.value.at(-1).id)
    keepFocus()
}
function removePerson(id) {
    const { name } = session.speakers.value.find(speaker => speaker.id === id)
    const plain = { escape: false, sanitize: false }
    const takeBack = session.removeSpeaker(id)
    if (!takeBack) return tellNews(t('scribe', '“{name}” stays: there is text from this person already, or it may still arrive.', { name }, undefined, plain))
    offerUndo(t('scribe', '“{name}” is removed', { name }, undefined, plain), () => {
        if (!takeBack()) tellError(t('scribe', 'The recording is over. Nobody can be brought back any more.'))
    })
}

/** The dialog gives the focus back to the button that has opened it, but not to the page itself */
async function closeKeys() {
    showsKeys.value = false
    await nextTick()
    setTimeout(keepFocus)
}

/** Closing the tab mid-recording would lose the last words. */
function warnBeforeLeaving(event) {
    const elsewhere = findUnsaved()
    // Whoever stays has to know where: the form is not in sight. While the browser asks, the page stands still.
    if (elsewhere !== undefined) setTimeout(() => tellNews(t('scribe', 'An entry in the overview of “{title}” is not saved yet.', { title: elsewhere }, undefined, { escape: false, sanitize: false })))
    if (session.isBusy.value || session.isTextUnsaved.value || session.soundsUnderWay.value || session.isTitleComing.value || panel.value?.unsaved() || elsewhere !== undefined) event.preventDefault()
    // Chrome does not always deliver a beacon sent on pagehide when reloading
    else release()
}

/** The document did not open. The text is in its file by now, and an entry that is not saved yet lets the browser ask. */
function loadAnew() {
    window.location.hash = `transcript=${session.file.value.fileId}`
    window.location.reload()
}

function release() {
    if (session.file.value) releaseFile(session.file.value.fileId)
}

/** Somebody may have deleted or added something in Files meanwhile */
function lookAgain() {
    if (!document.hidden && !session.isBusy.value) loadFiles()
}

/** Open the transcript of a call from Talk: #transcript=7&minutes */
const readLink = () => new URLSearchParams(window.location.hash.slice(1))
/** Until then no start page: people believed to be in the wrong place */
const isFollowingLink = ref(readLink().has('transcript'))
async function openFromLink() {
    const link = readLink()
    if (!link.has('transcript')) return
    // Reloading the page must not open it again
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
    const file = files.files.value.find(({ fileId }) => fileId === Number(link.get('transcript')))
    if (!file) {
        tellError(t('scribe', 'The transcript could not be opened.'))
        return
    }
    await openTranscript(file)
    if (link.has('minutes') && session.state.value === 'done') minutesText.value = session.getText({ isForMinutes: true })
}

onMounted(() => {
    loadFiles().then(openFromLink).finally(() => { isFollowingLink.value = false })
    window.addEventListener('pagehide', release)
    document.addEventListener('visibilitychange', lookAgain)
    document.addEventListener('keydown', dropRepeated, true)
    document.addEventListener('keyup', letGo, true)
    document.addEventListener('keydown', leaveText, true)
    document.addEventListener('keydown', handleKeydown)
    window.addEventListener('beforeunload', warnBeforeLeaving)
})
onBeforeUnmount(() => {
    window.removeEventListener('pagehide', release)
    document.removeEventListener('visibilitychange', lookAgain)
    document.removeEventListener('keydown', dropRepeated, true)
    document.removeEventListener('keyup', letGo, true)
    document.removeEventListener('keydown', leaveText, true)
    document.removeEventListener('keydown', handleKeydown)
    window.removeEventListener('beforeunload', warnBeforeLeaving)
})
</script>

<style scoped>
.opening {
    margin-top: 20vh;
}
.workspace .opening {
    margin-top: 48px;
}
.workspace {
    position: relative; /* for the skip link, otherwise the bar of Nextcloud covers it */
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
}
.workspace:focus {
    outline: none;
}
.workspace__skip {
    position: absolute;
    z-index: 1;
    inset-block-start: 8px;
    inset-inline-start: 56px;
    margin: 0;
    opacity: 0;
    pointer-events: none;
}
.workspace__skip:focus-visible {
    opacity: 1;
    pointer-events: auto;
}
.workspace__body {
    display: flex;
    flex: 1;
    min-height: 0;
}
/* An open timeline needs much room. In a small window nothing would be left of the text, so everything scrolls there. */
.workspace--finished {
    overflow-y: auto;
}
.workspace--finished .workspace__body {
    min-height: 300px;
}
.workspace__document {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
}
.workspace__collected {
    flex: 1 0 auto;
    width: calc(100% - 32px);
    max-width: 720px;
    margin: 0 auto;
    padding: 16px;
    white-space: pre-wrap;
    user-select: text;
}
.workspace__collected p {
    margin: 0 0 1em;
}
.workspace__collected p:first-child {
    font-size: 1.4em;
    font-weight: 600;
}
.workspace__collected:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
}
.workspace__document--hidden {
    display: none;
}
.workspace__document:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
}

/* The overview: beside people and text, beside the text only, or in its place. See useLayout(). */
.workspace__views {
    flex: none;
    margin: 8px 16px;
}
.workspace__kinds {
    flex: none;
    padding: 9px 12px 12px;
    border-top: 1px solid var(--color-border);
}
.workspace__notes {
    flex: none;
    width: clamp(360px, 30%, 420px);
    border-inline-start: 1px solid var(--color-border);
}
.workspace__notes--soon {
    display: flex;
    flex-direction: column;
    justify-content: flex-end;
}
.workspace__notes--soon h3 {
    margin: 0 0 auto;
    padding: 19px 12px;
    font-size: 16px;
}
.workspace--finished:is(.workspace--wide, .workspace--medium):not(.workspace--folded) .workspace__body {
    min-height: 460px;
}
/* With an open timeline the end of the page may be below the edge. The four buttons stay in sight all the same, as long as
   something of the list above them does as well. */
@media (min-height: 760px) {
    .workspace--finished:is(.workspace--wide, .workspace--medium) .workspace__notes :deep(.notes__footer) {
        position: sticky;
        z-index: 1;
        inset-block-end: 0;
        background: var(--color-main-background);
    }
}
.workspace--medium:not(.workspace--folded) .workspace__body {
    display: grid;
    grid-template: auto minmax(0, 1fr) auto / minmax(0, 1fr) 360px;
}
.workspace--medium:not(.workspace--folded) .workspace__document {
    grid-area: 1 / 1 / 4 / 2;
    border-inline-end: 1px solid var(--color-border);
}
/* Only a place in the page, see PeoplePanel above */
.workspace__people {
    display: contents;
}
.workspace__side {
    display: flex;
    grid-area: 1 / 2;
    align-items: center;
    gap: 4px;
    padding: 8px 8px 8px 12px;
}
.workspace__side > :first-child {
    flex: 1;
}
.workspace--medium:not(.workspace--folded) .workspace__kinds {
    grid-area: 3 / 2;
}
.workspace--medium:not(.workspace--folded) .workspace__notes {
    grid-area: 2 / 2 / 4 / 3;
    width: auto;
    border: 0;
}
.workspace--medium:not(.workspace--folded) .workspace__body :deep(.people) {
    grid-area: 2 / 2;
    width: auto;
    border: 0;
}
.workspace__unfold {
    display: flex;
    flex: none;
    flex-direction: column;
    align-items: center;
    gap: 8px;
    width: 44px;
    margin: 0;
    padding: 16px 0;
    border: 0;
    border-inline-start: 1px solid var(--color-border);
    border-radius: 0;
    background: var(--color-main-background);
    color: var(--color-main-text);
    font-weight: 600;
}
.workspace__unfold:hover {
    background: var(--color-background-hover);
}
.workspace__unfold:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
}
.workspace__sideways {
    writing-mode: vertical-rl;
}
.workspace__count {
    min-width: 24px;
    padding: 2px 4px;
    border-radius: var(--border-radius-pill, 100px);
    background: var(--color-primary-element-light);
    color: var(--color-primary-element-light-text);
    font-size: .9em;
}
.workspace--narrow .workspace__body {
    flex-direction: column;
    overflow-y: auto;
}
.workspace--narrow .workspace__document {
    flex: 1 0 auto;
    overflow-y: visible;
}
.workspace--narrow .workspace__body :deep(.people) {
    width: auto;
    overflow: visible;
    border-inline-end: 0;
    border-bottom: 1px solid var(--color-border);
}
.workspace--narrow .workspace__notes {
    flex: 1;
    width: auto;
    border: 0;
}
.workspace__editor {
    flex: 1;
}
.workspace__live {
    position: sticky;
    bottom: 0;
    z-index: 1;
    display: flex;
    flex-direction: column;
}
.workspace__jump {
    align-self: center;
    margin-bottom: 8px;
}
/* The tools of the editor, see startEditing(). Their place stays, otherwise the text would move away from under the mouse. */
.workspace__editor:not(.workspace__editor--editing) :deep(.text-menubar) {
    visibility: hidden !important; /* Text shows it with a strong rule of its own */
}
.workspace__editor:not(.workspace__editor--editing) :deep(.text-menubar)::before {
    content: var(--edit-hint);
    visibility: visible;
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    /* In one line with the text below */
    padding-inline-start: calc(max(0px, (100% - var(--text-editor-max-width, 100%)) / 2) + 14px);
    background: var(--color-main-background);
    color: var(--color-text-maxcontrast);
    cursor: text;
}
/* "Start writing or type '/' to add": it looks like the last sentence of the transcript */
.workspace__editor:not(.workspace__editor--editing) :deep(.ProseMirror .is-empty)::before {
    content: none !important;
}
/* A click on a name says who it was, see SectionPerson. The pen shows it, also where nobody has a mouse to try.
   The editor sometimes puts an invisible picture in front of a mention, for the cursor. */
.workspace__editor :deep(.ProseMirror > p > :is(strong, b, .mention):is(:first-child, .ProseMirror-separator:first-child + *):has(+ em)) {
    border-radius: 4px;
    cursor: pointer;
}
.workspace__editor :deep(.ProseMirror > p > :is(strong, b, .mention):is(:first-child, .ProseMirror-separator:first-child + *):has(+ em)):hover {
    text-decoration: underline;
}
.workspace__editor :deep(.ProseMirror > p > :is(strong, b, .mention):is(:first-child, .ProseMirror-separator:first-child + *):has(+ em))::after {
    content: '';
    display: inline-block;
    width: 15px;
    height: 15px;
    margin-inline-start: 5px;
    background: var(--color-text-maxcontrast);
    mask: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M14.06,9L15,9.94L5.92,19H5V18.08L14.06,9M17.66,3C17.41,3 17.15,3.1 16.96,3.29L15.13,5.12L18.88,8.87L20.71,7.04C21.1,6.65 21.1,6 20.71,5.63L18.37,3.29C18.17,3.09 17.92,3 17.66,3M14.06,6.19L3,17.25V21H6.75L17.81,9.94L14.06,6.19Z'/%3E%3C/svg%3E") center / contain no-repeat;
    vertical-align: -2px;
}
.workspace__document--large :deep(.ProseMirror) {
    font-size: var(--reading-size, 1.3em);
    line-height: 1.6;
}
/* Only what was said has to be that large, not the date and the times */
.workspace__document--large :deep(.ProseMirror > p:has(> em:last-child)) {
    font-size: 16px;
}
@media (max-width: 720px) {
    .workspace__body {
        flex-direction: column;
        overflow-y: auto;
    }
    .workspace__document {
        overflow-y: visible;
    }
}
/* Enlarged pages: title and buttons scroll away with the text, otherwise only a third of the window is left for reading */
@media (max-height: 600px) {
    /* … and the tools would lie over the text */
    .workspace__editor:not(.workspace__editor--editing) :deep(.text-menubar)::before {
        content: none;
    }
    .workspace--finished .workspace__body {
        flex: none;
        min-height: 0;
        overflow: visible;
    }
    .workspace--finished .workspace__document {
        overflow: visible;
        /* The button for the list of transcripts lies over the text that scrolls by */
        padding-inline-start: 36px;
    }
    /* Beside a text that scrolls with the page, the overview stays in sight */
    .workspace--finished:is(.workspace--wide, .workspace--medium) .workspace__notes {
        position: sticky;
        inset-block-start: 0;
        height: calc(100vh - 60px);
    }
    /* Whoever has no mouse has to see where they are: the browser scrolls there, and the buttons would lie over it */
    .workspace--finished.workspace--narrow {
        scroll-padding-block: 8px var(--kinds-height, 60px);
    }
    /* In its place, it scrolls with the page as well. Its buttons stay. */
    .workspace--finished.workspace--narrow .workspace__notes :deep(:is(.notes, .notes__list)) {
        flex: none;
        overflow: visible;
    }
    .workspace--finished.workspace--narrow .workspace__notes :deep(.notes__footer) {
        position: sticky;
        inset-block-end: 0;
        background: var(--color-main-background);
    }
    .workspace--finished .workspace__views {
        margin-inline-start: 56px;
    }
    .workspace--finished.workspace--narrow .workspace__notes {
        padding-inline-start: 36px;
    }
}
/* Whoever has scrolled up there reads something else, and the newest line would lie over half of it. Its place stays, otherwise the end of the text would jump. */
@media (max-height: 600px) {
    /* The empty space below the text of the editor would be all there is to see above the newest line */
    .workspace:not(.workspace--finished) .workspace__editor :deep(.ProseMirror) {
        padding-block-end: 8px !important;
    }
    .workspace:not(.workspace--finished) .workspace__editor:not(.workspace__editor--editing) :deep(.ProseMirror > p:last-child:has(> .ProseMirror-trailingBreak:only-child)) {
        display: none;
    }
    .workspace__live--away {
        pointer-events: none;
    }
    .workspace__live--away :deep(.live) {
        visibility: hidden;
    }
    .workspace__live--away .workspace__jump {
        position: absolute;
        inset-block-end: 0;
        inset-inline-end: 12px;
        pointer-events: auto;
    }
}
@media (max-height: 500px) {
    .workspace__kinds,
    .workspace__notes :deep(.notes__footer) {
        padding-block: 4px;
    }
    /* Whoever does not see it still hears it */
    /* Without its line of text, the small button for the keys stands beside the four */
    .workspace :deep(.kinds) {
        display: flex;
        align-items: center;
        gap: 8px;
    }
    .workspace :deep(.kinds__label) {
        margin: 0;
    }
    .workspace :deep(.kinds__buttons) {
        flex: 1;
    }
    .workspace :deep(.kinds p) {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
    }
    .workspace__views {
        margin-block: 2px 4px;
    }
}
</style>

<style>
/* The messages of Nextcloud would lie over the title and the buttons, which people often need next */
@media (min-height: 600px) {
    body:has(.workspace--finished):not(:has(.modal-mask)) .toastify.dialogs.toastify-top {
        margin-top: 185px;
    }
}
/* In a small window there is no free place. There they lie over the bar of Nextcloud, not over the text. */
@media (max-height: 599px) {
    .toastify.dialogs.toastify-top {
        margin-top: -15px;
    }
}
/*
 * During a recording neither, however large the window is: "Pause" and "Finish" have to be free at any time. One below the
 * other they would reach down to the buttons, so only the latest is in sight, and an error before everything else.
 */
body:has(.bar__actions) .toastify.dialogs.toastify-top {
    top: 0 !important; /* the library sets it at the element */
    margin-top: 0;
    max-width: calc(100vw - 20px);
    max-height: calc(var(--header-height, 50px) + 5px);
    overflow-y: auto;
}
/* The buttons stand in a second row there, and the message needs one as well */
@media (max-width: 400px) and (min-height: 500px) {
    body:has(.bar__actions) .toastify.dialogs.toastify-top {
        max-height: calc(var(--header-height, 50px) + 50px);
    }
}
body:has(.bar__actions) .toastify.dialogs.toastify-top ~ .toastify.dialogs.toastify-top,
body:has(.bar__actions):has(.toast-error) .toastify.dialogs.toastify-top:not(.toast-error) {
    visibility: hidden;
}
body:has(.bar__actions) .toastify.dialogs.toastify-top.toast-error:not(.toast-error ~ .toast-error) {
    visibility: visible;
}
/* Nextcloud cuts it off if the message is long: "Rückgängig mac" */
.toastify.dialogs .toast-undo-button {
    flex: none;
}
</style>
