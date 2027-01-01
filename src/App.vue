<template>
    <NcContent app-name="scribe">
        <TranscriptList
            :files="files.files.value"
            :current-id="session.state.value === 'done' ? session.file.value?.fileId : null"
            :is-loading="files.isLoading.value"
            :has-failed="listFailed && !keptPage.isAway.value"
            :is-offline="listFailed && keptPage.isAway.value"
            :is-locked="session.isBusy.value"
            @new="leave"
            @open="openTranscript"
            @remove="removeTranscript"
            :can-search-text="canSearch"
            @search="startSearch"
            @retry="loadFiles" />

        <NcAppContent>
            <!-- Always there: a screen reader only reads what changes, not what appears together with its text -->
            <p class="hidden-visually" role="status">{{ announcement }}</p>
            <NcLoadingIcon v-if="isFollowingLink" class="opening" :size="44" :name="t('scribe', 'The transcript is being opened …')" />
            <StartView
                v-else-if="session.state.value === 'idle'"
                :can-import="place.improvesTranscripts"
                :improves="improves"
                :chosen="chosen"
                :unsent="unsent.waiting.value"
                :owner="keptPage.isAway.value ? user.displayName : ''"
                :is-gateway="keptPage.isGateway.value"
                @start="requestStart"
                @read="readUnsent"
                @import="choice => { importing = choice }" />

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
                    :is-offline="isOffline || keptPage.isAway.value"
                    :is-gateway="isGateway || (keptPage.isAway.value && keptPage.isGateway.value)"
                    :is-signed-out="signedOut.isSignedOut.value"
                    :is-somebody-else="signedOut.isSomebodyElse.value"
                    :user-name="user.displayName"
                    :is-kept="session.isKept?.value"
                    :is-overloaded="session.isOverloaded?.value"
                    :has-stopped="session.hasStopped.value"
                    :goes-on-with="session.goesOnWith.value"
                    :lacks-call="session.lacksCall.value"
                    :lost-microphone="session.lostMicrophone?.value"
                    :lost-share="session.lostShare?.value"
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
                    :is-sound-unsent="session.isSoundUnsent?.value"
                    :is-kept="session.isKept?.value"
                    :is-signed-out="signedOut.isSignedOut.value"
                    :is-somebody-else="signedOut.isSomebodyElse.value"
                    :user-name="user.displayName"
                    :is-text-incomplete="session.isTextIncomplete.value"
                    :was-alone="notIdle.hasFinished.value"
                    :stores-until="session.isKept?.value && !forgetsWithSignOut() ? null : notIdle.storesUntil.value"
                    :silent="silent"
                    :is-text-unsaved="session.isTextUnsaved.value"
                    :is-changed-elsewhere="session.isChangedElsewhere?.value"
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
                    :is-searching="searchFor !== null && canSearch"
                    @search="startSearch()"
                    @new="leave" />

                <ImprovementNote
                    v-if="session.state.value === 'done'"
                    :state="improvement.state.value"
                    :is-import="improvement.isImport.value"
                    :is-dictation="session.isDictation.value"
                    :seconds="improvement.seconds.value"
                    :has-no-voice="improvement.hasNoVoice.value"
                    :is-off="improvement.isOff.value"
                    :is-sent-anyway="improvement.isSentAnyway.value"
                    :has-text="improvement.hasText?.value"
                    :is-waiting="session.isTextComing.value && session.isWaitingForUser.value"
                    :other-file="improvedFile"
                    @dismiss="improvement.dismiss"
                    @open="openTranscript" />

                <SoundPlayer
                    v-if="session.state.value === 'done' && playback.sounds.value.length"
                    ref="soundPlayer"
                    :playback="playback"
                    :speaker="heard?.name"
                    :expected-seconds="textSeconds"
                    :title="session.title.value"
                    :keys="soundKeys"
                    :is-tip-shown="showsSoundTip && searchFor === null"
                    :scale="timelineScale?.seconds"
                    :indent="timelineScale?.indent"
                    :has-two-lines="timelineScale?.isNarrow"
                    @got-tip="rememberSoundKeys"
                    @moved="comeBack" />

                <!-- Where the search goes as soon as its place above has scrolled away. It lies over the text, so that nothing moves. -->
                <div ref="searchBar" class="workspace__search" />

                <TranscriptOverview
                    v-if="session.state.value === 'done' && session.file.value"
                    ref="timeline"
                    :key="session.file.value.fileId"
                    :document="editorContainer"
                    :get-sections="session.getSections"
                    :get-element="session.getSectionElement"
                    :get-place="session.getTopicPlace"
                    :add-topic-at="session.isReadonly.value ? null : session.addTopicAt"
                    :name-person="session.namePerson"
                    :get-topics="session.getTopics"
                    :get-choices="session.getTopicChoices"
                    :change-topic="session.isReadonly.value ? null : session.changeTopic"
                    :move-topic="session.moveTopic"
                    :get-reach="session.getTopicReach"
                    :known="enteredPeople"
                    :starts-open="callTranscripts.includes(session.file.value.fileId)"
                    :shows-times="config.showOverview"
                    :can-be-me="canBeMe"
                    :can-name="improvement.state.value !== 'working'"
                    :heard="heard"
                    :is-away="session.isTextAway.value"
                    :track="soundPlayer?.track"
                    :indent="timelineScale?.indent"
                    @scale="scale => { timelineScale = scale }"
                    @seek="seekSection"
                    @people="count => { hasPeople = count > 0 }" />

                <!-- In the place of its button. Moved, not made anew. -->
                <Teleport v-if="searchFor !== null && canSearch && searchPlace" :to="searchPlace">
                    <SearchLine
                        ref="searchLine"
                        :key="`search ${session.file.value?.fileId}`"
                        :content="workspaceDocument"
                        :get-text="findText"
                        :starts-with="searchFor"
                        @go="goToFound"
                        @close="endSearch" />
                </Teleport>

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
                    :count-theirs="session.countTheirs"
                    :name-person="session.namePerson"
                    :known="enteredPeople"
                    :can-be-me="canBeMe"
                    :can-name="improvement.state.value !== 'working'"
                    :can-undo="session.state.value === 'done'"
                    :is-away="session.isTextAway.value"
                    @seek="seekSection"
                    @done="isForMinutes && openMinutes()" />

                <PersonCard
                    v-if="session.file.value"
                    ref="personCard"
                    :key="`card ${session.file.value.fileId}`"
                    :document="editorContainer"
                    :get-mention="session.getMention"
                    :show-next="session.showNextPlace"
                    :count-places="session.countPlaces"
                    :forget-mention="session.state.value === 'done' && !session.isReadonly.value && improvement.state.value !== 'working' ? session.forgetMention : null"
                    :focus-text="session.focusText"
                    :notes="session.notes.notes.value"
                    :people="notePeople"
                    :has-form="improvement.state.value !== 'working' && !session.isReadonly.value"
                    @tasks="showTasks"
                    @heading="({ pos }) => sectionPerson.openAt(pos - 1)" />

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
                        :live-text="session.calmText.value"
                        :new-text="session.liveText.value"
                        :is-new-sentence="session.isNewSentence.value"
                        :speaker="session.liveSpeaker.value?.id"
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
                        <!-- Behind the section that is heard. Not in the document: only this page shows it. -->
                        <div v-if="heardBlock" class="workspace__now" :class="{ 'workspace__now--moving': heardBlock.isMoving }" aria-hidden="true" :style="{ top: `${heardBlock.top}px`, left: `${heardBlock.left}px`, width: `${heardBlock.width}px`, height: `${heardBlock.height}px` }" />
                        <div v-show="!session.hasOnlyText.value" ref="editorContainer" class="workspace__editor" :class="{ 'workspace__editor--editing': isEditing, 'workspace__editor--heard': playback.hasTimes.value, 'workspace__editor--titled': session.state.value === 'done' && isTitleHidden }" :style="{ '--edit-hint': editHint }" @click="startEditing" />
                        <!-- The document did not open. Always there, because useFollowEnd() looks at what is there in the beginning. -->
                        <div v-show="session.hasOnlyText.value" class="workspace__collected" role="region" :aria-label="t('scribe', 'Text of the transcript')" tabindex="0">
                            <p v-for="(paragraph, i) in session.collectedText.value.split('\n\n')" :key="i">{{ paragraph }}</p>
                        </div>
                        <TopicHere
                            v-if="session.state.value === 'done' && session.file.value && !session.isReadonly.value && editorContainer"
                            ref="topicHere"
                            :key="`topic ${session.file.value.fileId}`"
                            :document="editorContainer"
                            :holder="workspaceDocument"
                            :can-begin="improvement.state.value !== 'working' && !session.isTextAway.value"
                            :get-place="session.getTopicPlace"
                            :get-topic="session.getTopicAtCursor"
                            :timeline="timeline"
                            :to-topic="session.toTopic"
                            :to-spoken="session.toSpoken"
                            :get-rect="session.getPlaceRect"
                            :get-topics="session.getTopics"
                            :get-choices="session.getTopicChoices"
                            :add-topic="session.addTopicAt"
                            :focus-text="session.focusText"
                            @place="isThere => { hasTopicPlace = isThere }" />
                        <div v-if="session.isBusy.value" class="workspace__live" :class="{ 'workspace__live--away': isAwayFromEnd }">
                            <NcButton v-if="isAwayFromEnd" class="workspace__jump" variant="primary" @click="jumpToEnd">
                                <template #icon><DownIcon :size="20" /></template>
                                {{ t('scribe', 'Go to the latest text') }}
                            </NcButton>
                            <LiveLine
                                :text="session.calmText.value"
                                :is-first="!session.spokenSegments.value.length"
                                :speaker="session.purpose.value === Purpose.MEETING ? session.liveSpeaker.value : null" />
                        </div>
                        <div v-else class="workspace__back">
                            <NcButton v-if="isAwayFromSound" variant="primary" @mousedown.prevent @click="readAlong">{{ t('scribe', 'Go to what you hear') }}</NcButton>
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
            ref="minutesDialog"
            :file="session.file.value"
            :title="session.title.value"
            :text="minutesText"
            :can-share="config.canShare"
            :can-open="config.hasOffice"
            :can-name="improvement.state.value !== 'working' && !session.hasOnlyText.value"
            :is-from-captions="isFromCaptions"
            :changes="session.notes.changes.value"
            @remove="session.notes.remove"
            @correct="session.notes.correct"
            @leave="session.notes.leaveAsIs"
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
            @close="closeShare" />
        <CorrectionDialog
            v-if="selectedWord !== null"
            :selected="selectedWord"
            :count-word="session.countWord"
            :find-place="findPlace"
            @close="selectedWord = null"
            @correct="correctWord" />
        <ImportDialog
            v-if="importing"
            :language="config.language"
            :import-recording="importRecording"
            :import-text="importWithWords"
            :download="files.download"
            :can-import-sound="Boolean(place.improvesTranscripts)"
            :starts-with-text="importing.isText"
            :dropped="importing.files"
            @close="importing = null"
            @done="showImport" />
        <KeysDialog v-if="showsKeys" :is-off="keysOff" :letters="letters" :works="works" @close="closeKeys" />
        <UnsentDialog v-if="unsentText" :title="unsentText.title" :text="unsentText.text" @close="unsentText = null" />
        <DeleteDialog v-if="deletion" :text="deletion.text" :sounds="deletion.sounds" @answer="deletion.answer" />
        <KeepDialog v-if="asksToKeep" @keep="answerToKeep(true)" @discard="answerToKeep(false)" @cancel="asksToKeep = false" />
        <ConsentModal :show="pendingStart !== null" :purpose="pendingStart?.purpose" :keeps-sound="improves && willImprove(pendingStart)" @confirm="confirmStart" @cancel="pendingStart = null" />
    </NcContent>
</template>

<script setup>
import { ref, computed, nextTick, onMounted, onBeforeUnmount, provide, reactive, shallowRef, watch } from 'vue'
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
import DeleteDialog from './components/DeleteDialog.vue'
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
import PersonCard from './components/PersonCard.vue'
import PeoplePanel from './components/PeoplePanel.vue'
import ProblemView from './components/ProblemView.vue'
import RecordingBar from './components/RecordingBar.vue'
import ResultHeader from './components/ResultHeader.vue'
import SectionPerson from './components/SectionPerson.vue'
import SoundPlayer from './components/SoundPlayer.vue'
import ShareDialog from './components/ShareDialog.vue'
import StartView from './components/StartView.vue'
import TidyDialog from './components/TidyDialog.vue'
import SearchLine from './components/SearchLine.vue'
import TranscriptList from './components/TranscriptList.vue'
import UnsentDialog from './components/UnsentDialog.vue'
import TopicHere from './components/TopicHere.vue'
import TranscriptOverview from './components/TranscriptOverview.vue'
import { useConnection } from './composables/useConnection.js'
import { useDocumentTitle } from './composables/useDocumentTitle.js'
import { useFollowEnd } from './composables/useFollowEnd.js'
import { useFollowSound } from './composables/useFollowSound.js'
import { BACK_S, usePlayback } from './composables/usePlayback.js'
import { useSoundKeys } from './composables/useSoundKeys.js'
import { useImport } from './composables/useImport.js'
import { useImprovement } from './composables/useImprovement.js'
import { useKeptPage } from './composables/useKeptPage.js'
import { keepForOffline } from './utils/offlineStart.js'
import { useLayout } from './composables/useLayout.js'
import { usePageTitle } from './composables/usePageTitle.js'
import { useRecordingBadge } from './composables/useRecordingBadge.js'
import { useSession } from './composables/useSession.js'
import { useNotIdle } from './composables/useNotIdle.js'
import { useSignedOut } from './composables/useSignedOut.js'
import { useUnsent } from './composables/useUnsent.js'
import { useTranscriptFiles } from './composables/useTranscriptFiles.js'
import { useWakeLock } from './composables/useWakeLock.js'
import { improvesLive } from './utils/engineChoice.js'
import { Purpose, PURPOSES } from './utils/purposes.js'
import { soundKeyNames } from './utils/soundKeys.js'
import { NO_CHOICES, proposalOf } from './utils/topics.js'
import { quietWhile } from './utils/quiet.js'
import { createCorrection } from './utils/words.js'
import { findWordPlace } from './utils/wordPlace.js'
import { reloadOnce } from './utils/session.js'
import { limited } from './utils/limited.js'
import { shortMomentOf } from './utils/moment.js'
import { error, warn } from './utils/logger.js'
import { dayOfTranscript } from './utils/recordingDay.js'
import { findPassage } from './utils/notes.js'
import { isOwnWindow, listenToLaunches } from './utils/ownWindow.js'
import { askSettings, settingsForSound } from './utils/settingsNow.js'
import { releaseFile } from './utils/releaseFile.js'
import { isUnnamed } from './utils/overview.js'
import { readCaptionLook, rememberReadAlong, wasReadAlong } from './utils/captionLook.js'
import { replacedText } from './utils/replacedText.js'
import { clearMark, highlightPassage, markFound } from './utils/showPassage.js'
import { focusOn, isWithMouse } from './utils/focus.js'
import { currentPerson } from './utils/currentPerson.js'
import { isTextFile } from './utils/subtitles.js'
import { personKey } from './utils/transcriptDocument.js'
import { areKeysOff, hasListOpen, isInText, isShortcut, isWithoutKeyboard, kindLetters, readKey, topicLetter } from './utils/shortcuts.js'
import { readStartChoice, soundToKeep } from './utils/startChoice.js'
import { forgetsWithSignOut, savedText, silentText, unsavedText, SECOND_MS, secondText, whySignedOut } from './utils/savedText.js'
import { readDictation } from './utils/tidyText.js'
import { announce, announcement } from './utils/announce.js'
import { shortTime } from './utils/transcriptDocument.js'
import { tellStep, whyNoStep } from './utils/topicMoveWords.js'
import { tellLooked } from './utils/tellLooked.js'
import { Direction, LIMIT } from './utils/topicSteps.js'
import { cleanTitle } from './utils/agendaDocument.js'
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
/** Where sound may go: as the page was opened, and as it was chosen since then, maybe in another tab */
const place = shallowRef({ improvesTranscripts: config.improvesTranscripts, transcriptionMode: config.transcriptionMode })
const improves = computed(() => improvesLive(place.value))
/** @returns {boolean} whether the sound of a recording that begins now may go to the service */
function learnPlace(now) {
    const next = { improvesTranscripts: now.improvesTranscripts ?? place.value.improvesTranscripts, transcriptionMode: now.transcriptionMode ?? place.value.transcriptionMode }
    // Somebody is reading right now to what they shall agree. Nothing is added to that.
    if (pendingStart.value === null || !improvesLive(next)) place.value = next
    return improvesLive(next)
}
/** Fails as long as the server does not say. Then the sound waits on this page. */
async function mayImprove() {
    const now = await settingsForSound()
    if (!now) throw new Error('The server does not say what is chosen')
    return learnPlace(now)
}
const session = useSession({ user, files, improves: () => improves.value, mayImprove, getWords: () => words, hasAi, onLooked, onLeft: () => unsent.send(), isNeeded: () => Boolean(panel.value?.unsaved()), isOccupied })
/**
 * Forms change the document, and dialogs know its file by the name it has now. The more accurate text does not wait for
 * dialogs: the one for the minutes waits for that text itself.
 */
function isOccupied(what) {
    // Sharing needs the name the file has now, and a title may come together with the text
    if (panel.value?.isEditing || shared.value !== null) return true
    return what === 'title' && (Boolean(sectionPerson.value?.isInUse()) || Boolean(personCard.value?.isInUse()) || hasDialog())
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
    isPointedAt: () => Boolean(sectionPerson.value?.isInUse()) || Boolean(personCard.value?.isInUse()) || editorContainer.value.querySelector('.ProseMirror > p :is(strong, b, .mention):hover') !== null,
})

// Listen to what was recorded, while reading it
const playback = usePlayback(files)
provide('scribePlayback', playback)
provide('scribeAccounts', session.notes)
const { now: heard, block: heardBlock, measure: measureHeard, isAway: isAwayFromSound, goToNow, comeBack, choose: chooseSection, leave: leaveSound } = useFollowSound({
    playback,
    content: editorContainer,
    holder: workspaceDocument,
    page: workspace,
    getSections: session.getSections,
    getElement: session.getSectionElement,
})
/** It stands in the field above the text, and not a second time in it */
const { isHidden: isTitleHidden } = useDocumentTitle({
    content: editorContainer,
    isActive: computed(() => session.state.value === 'done' && session.file.value !== null && session.isEditorReady.value && !session.isTextAway.value && !session.hasOnlyText.value),
    title: session.title,
    fileId: computed(() => session.state.value === 'done' ? session.file.value?.fileId ?? null : null),
    getTitle: session.getTitle,
    keepOut: session.keepOutOfTitle,
})
/** { seconds, indent, isNarrow }: the slider of the player stands exactly above the timeline. null: there is none */
const timelineScale = ref(null)
/** How long the recording is, as long as its file is not loaded. While the document is closed for a moment, that stays. */
const textSeconds = computed(before => session.isTextAway.value && before ? before : playback.sounds.value.length === 1 && session.isEditorReady.value ? session.getSections().at(-1)?.end ?? 0 : 0)
const isOver = () => session.state.value === 'done' && session.file.value !== null
watch(() => isOver() ? session.file.value.fileId : null, fileId => fileId === null ? playback.close() : playback.open(fileId))
watch(session.soundsLinked, () => { if (isOver()) playback.refresh() })
// A new title is that of the sound as well
watch(() => session.file.value?.path, (path, before) => { if (path && before && isOver()) playback.refresh() })
// At once: nothing may still play when the microphone opens
watch(session.isBusy, (is) => { if (is) playback.close() }, { flush: 'sync' })
quietWhile(session.isBusy)
/** The button goes with the click. With the mouse the cursor stays in the text, and without one the focus would be gone. */
function readAlong() {
    if (document.activeElement?.closest('.workspace__back')) workspaceDocument.value?.focus({ preventScroll: true })
    goToNow()
}
// One mark at a time: a word somebody has found would stay behind while the sound goes on
watch(playback.isPlaying, (is) => { if (is) clearMark() })
/** It plays on from there if it was playing. Otherwise it waits: nothing plays by itself. */
function seekSection(start, index = -1) {
    if (!playback.hasTimes.value) return
    playback.seekSection(start)
    chooseSection(start, index)
}

// Search in the text that is open. What is typed there, or null if the line is closed.
const resultHeader = ref(null)
const searchFor = ref(null)
const searchLine = ref(null)
const canSearch = computed(() => session.state.value === 'done' && Boolean(session.file.value || session.isTextUnsaved.value))
watch(() => canSearch.value && session.file.value?.fileId, () => { searchFor.value = null }, { flush: 'sync' })
const findText = () => session.hasOnlyText.value ? workspaceDocument.value?.querySelector('.workspace__collected') : editorContainer.value?.querySelector('.ProseMirror')
/**
 * What sticks at the top of an enlarged page stands below each other: first the player, then the search if its own place has scrolled
 * away, then the tools of the text. Each of them may have a second line.
 */
const soundPlayer = ref(null)
const searchBar = ref(null)
const isHeaderInSight = ref(true)
const searchPlace = computed(() => searchFor.value === null ? null : isHeaderInSight.value ? resultHeader.value?.searchPlace : searchBar.value)
const sight = window.IntersectionObserver && new IntersectionObserver(entries => { isHeaderInSight.value = entries.at(-1).intersectionRatio > .5 }, { threshold: [0, .5, .6, 1] })
watch(() => resultHeader.value?.searchPlace, (element) => {
    sight?.disconnect()
    isHeaderInSight.value = true
    if (element) sight?.observe(element)
}, { flush: 'post' })
onBeforeUnmount(() => sight?.disconnect())
// The browser takes the focus away from whatever is moved in the page
let wasInSearch = false
watch(searchPlace, () => { wasInSearch = searchLine.value?.hasFocus() ?? false }, { flush: 'sync' })
watch(searchPlace, () => { if (wasInSearch) searchLine.value?.focus() }, { flush: 'post' })
function measureTop() {
    const search = searchPlace.value === searchBar.value ? searchLine.value?.$el.offsetHeight : 0
    for (const [name, height] of [['--player-height', soundPlayer.value?.$el.offsetHeight], ['--search-height', search]]) workspace.value?.style.setProperty(name, `${height ?? 0}px`)
    measureHeard()
}
const topSizes = window.ResizeObserver && new ResizeObserver(measureTop)
watch([soundPlayer, searchLine, searchPlace], ([player, search]) => {
    topSizes?.disconnect()
    for (const part of [player, search]) if (part) topSizes?.observe(part.$el)
    measureTop()
}, { flush: 'post' })
onBeforeUnmount(() => topSizes?.disconnect())
async function startSearch(words = '') {
    if (isNarrow.value) view.value = 'text'
    await nextTick() // nothing out of sight gets the cursor
    if (searchFor.value !== null) return searchLine.value?.start(words)
    searchFor.value = words
}
/** The sound goes there as well, and plays on only if it was playing. The text stays at the hit, not at the beginning of the section. */
function goToFound({ start, isStep }) {
    if (start !== null && playback.hasTimes.value && (isStep || !playback.isPlaying.value)) seekSection(start)
    leaveSound()
}
async function endSearch(range) {
    const isKey = !isWithMouse()
    searchFor.value = null
    if (range) markFound(range, findText())
    await nextTick()
    if (!range) return resultHeader.value?.focusSearch()
    // With the mouse the cursor stays out of the text: on a phone, the keyboard would cover it
    if (isKey && !session.isReadonly.value && !session.hasOnlyText.value) session.placeCursor(range)
    else workspaceDocument.value?.focus({ preventScroll: true })
}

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
function onLooked(run) {
    if (run.state === 'off' || run.isOff) isAiOff.value = true
    tellLooked(run)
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
/** Those of one person, see PersonCard */
async function showTasks([first]) {
    if (!hasPanel.value) return
    if (isPanelHidden.value) await hidePanel(false)
    await showNotes()
    panel.value.showNote(first)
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
    const index = findPassage({ ...note, at }, sections)
    const section = sections[index]
    if (!section) return
    const comesFromPanel = isNarrow.value
    if (isNarrow.value) view.value = 'text'
    await nextTick()
    const quote = highlightPassage(session.getSectionElement(section), { ...note, at }, section, { look: !playback.hasTimes.value ? 'marker' : playback.isPlaying.value ? 'none' : 'said' })
    if (quote) announce(quote)
    if (playback.hasTimes.value) {
        playback.seekSection(note?.at >= section.start && note.at <= section.end ? note.at : section.start)
        chooseSection(section.start, index)
    }
    // In a small window the button is gone. Beside the text somebody goes on with the overview.
    if (comesFromPanel) workspaceDocument.value.focus({ preventScroll: true })
}

/** After a recording: the overview stands beside it, so the text begins with what was said */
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
        readSettings()
    } else {
        start(options)
    }
}

function confirmStart() {
    const options = pendingStart.value
    pendingStart.value = null
    start(options)
}

const isRecording = computed(() => session.state.value === 'recording')
/** For the tab, and for the window of the installed app: what goes on there, also from another program */
// There it is a program and not a page of the platform
if (isOwnWindow()) document.title = 'Scribe'
/** What an earlier page could not store: the connection was gone, or the browser */
const unsent = useUnsent({
    files,
    readChoice: askSettings,
    onExpired: beganAt => tellError(t('scribe', 'Your recording of {time} could not be stored for 30 days. It has been deleted from this device.', { time: shortMomentOf(new Date(beganAt)) })),
    isOpen: fileId => session.file.value?.fileId === fileId,
    onStored({ fileId, title, besides, isShared }) {
        if (besides) tellNews(secondText(besides, title, isShared), SECOND_MS)
        else tellNews(t('scribe', 'Now everything of your recording is stored: {title}', { title }, undefined, { escape: false, sanitize: false }))
        if (session.hasArrived(fileId)) improvement.look()
        loadFiles()
    },
})
/** Whoever opens a transcript waits so long at most */
const UNSENT_MS = 5000

/** One of them to read: { title, text } */
const unsentText = shallowRef(null)
async function readUnsent(id) {
    unsentText.value = await unsent.read(id)
    if (!unsentText.value) tellError(t('scribe', 'This text can be read as soon as there is a connection.'))
}
/** Scribe opens without a connection, and that page gives way to a new one later */
/** #offline, from the button in the settings: this page is the one that can fetch it */
async function fetchForOffline() {
    tell(t('scribe', 'Scribe is getting ready to open without a connection …'))
    const isReady = await keepForOffline({ isAsked: true })
    if (isReady) tell(t('scribe', 'Ready. In this browser, Scribe now opens without a connection as well.'))
    else tellError(t('scribe', 'That did not work. Try again later.'))
}
const keptPage = useKeptPage({
    isBusy: () => session.isBusy.value,
    // Without signing in, what waits here would wait for ever
    isFree: isSame => session.state.value === 'idle' && !hasDialog() && importing.value === null && !unsentText.value && !(isSame && unsent.waiting.value.length),
    async onBack() {
        await loadFiles()
        if (session.isTextUnsaved.value) await session.saveAgain()
        await unsent.send()
    },
})

const SETTLE_COPY_MS = 10_000
/** The page stays where something would be lost, and stores everything as soon as somebody has signed in again */
const wouldLose = () => session.isBusy.value || session.isTextUnsaved.value
const signedOut = useSignedOut(wouldLose, {
    onSignedOut: session.letGoOfDocument,
    onBack() {
        if (session.isTextUnsaved.value) session.saveAgain()
        unsent.send()
    },
    // This page still shows what belongs to somebody else. A new one is that of whoever is signed in, or the login.
    async onLeft() {
        // The last piece of a recording may still be on its way to this device
        await limited(session.settleCopy(), SETTLE_COPY_MS).catch(() => {})
        if (!reloadOnce()) tellError(whySignedOut({ isSomebodyElse: signedOut.isSomebodyElse.value, userName: user.displayName }))
    },
})
const isAnythingUnstored = () => session.isTextUnsaved.value || session.soundsUnderWay?.value > 0 || session.isSoundUnsent?.value === true
const notIdle = useNotIdle({
    heardAt: session.heardAt ?? (() => 0),
    isRunning: () => ['recording', 'paused'].includes(session.state.value),
    isUnstored: () => session.state.value === 'finishing' || isAnythingUnstored(),
    finish: () => finish(),
    isAway: () => signedOut.isSignedOut.value,
})
// It stands on the page as long as that transcript does
watch(session.state, (state) => { if (state === 'idle' || state === 'connecting') notIdle.hasFinished.value = false })
usePageTitle(() => {
    if (session.step.value === 'confirm') return t('scribe', 'Speech recognition is ready')
    if (session.isBusy.value && session.lostMicrophone?.value) return t('scribe', 'The microphone is gone.')
    if (session.isBusy.value && session.lostShare?.value) return t('scribe', 'Sharing has ended.')
    // The time first: a tab shows only the beginning
    if (isRecording.value) return `● ${session.time.value} ${t('scribe', 'Recording')}`
    if (session.state.value === 'paused') return `❚❚ ${session.time.value} ${t('scribe', 'Paused')}`
    if (session.state.value === 'finishing') return t('scribe', 'Writing down the last words …')
    if (session.state.value !== 'done' || !notIdle.hasFinished.value) return null
    return isAnythingUnstored() ? t('scribe', 'Not stored yet') : `✓ ${t('scribe', 'Recording finished')}`
}, { isAlone: isOwnWindow() })
/** Reading along sends nothing */
const { isOffline, isGateway } = useConnection(() => ['recording', 'paused', 'finishing'].includes(session.state.value) && !(session.purpose.value === Purpose.CAPTIONS && !session.file.value))
// Only then a copy of the recording can be opened without the server, see journal.js
watch(() => (isOffline.value || keptPage.isAway.value) && !signedOut.isSignedOut.value, is => session.setOffline?.(is), { immediate: true })
useWakeLock(() => isRecording.value)
useRecordingBadge(() => isRecording.value)

const hasMicrophone = ref(false)
function start(options) {
    lastStart = options
    chosen.value = null
    hasMicrophone.value = options.source !== 'tab'
    showText()
    readSettings()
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
    // Nobody has to press Enter first, and it can be changed in the timeline
    if (hasTypedTopic()) session.keepTopic(topicForm.value.title, topicForm.value.at)
    topicForm.value = null
    const isForReading = [Purpose.DICTATION, Purpose.CAPTIONS].includes(session.purpose.value)
    const isReadAlong = session.purpose.value === Purpose.CAPTIONS
    setReadingSize(isReadAlong)
    const isLonger = lastStart?.goesOn === true
    await session.stop()
    // The page may be gone by then
    if (!workspace.value) return
    for (const title of session.unwrittenTopics?.value ?? []) tellError(t('scribe', 'The topic “{title}” does not stand in the text yet. Scribe tries it again.', { title }, undefined, { escape: false, sanitize: false }))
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

const silent = computed(() => session.hasNoWords?.value ? silentText({ hasHeardVoice: session.hasHeardVoice.value, hasFile: session.file.value !== null, hasSound: session.audioFile.value !== null, hasMicrophone: hasMicrophone.value }) : null)
/** What the page shows after the end, see ResultHeader */
function resultText() {
    const [hasFile, hasSound, hasFailed] = [session.file.value, session.audioFile.value, session.audioFailed.value]
    if (session.isTextUnsaved.value) return unsavedText()
    if (silent.value && !hasFailed) return silent.value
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
    // They have read what is lost then
    await (session.isChangedElsewhere?.value ? session.keepThisText() : session.saveAgain())
    if (session.isTextUnsaved.value) tellError(t('scribe', 'The text could not be saved.'))
}
/** Whoever has pressed the button, or the page has tried again by itself */
watch(session.isTextUnsaved, (is) => {
    if (is || session.state.value !== 'done' || !session.file.value) return
    announce(savedText(folder))
    loadFiles()
})

/**
 * A chosen transcript stands at its very beginning, also with an overview above what was said. As soon as the page is there and
 * not when everything has loaded: whoever scrolls or clicks meanwhile stays there.
 */
let opening = 0
watch(session.state, (state) => { if (opening && state === 'done') showBeginning() }, { flush: 'post' })

/** @param {boolean} hasNoMouse whoever opens it with the keyboard or a screen reader wants to be there, not in the list */
async function openTranscript(file, hasNoMouse = false) {
    const isLeft = leave()
    const own = leaveCount
    // Closing may take a moment, and whoever has clicked something else meanwhile wants that
    if (!await isLeft || own !== leaveCount) return
    announcement.value = ''
    // What an earlier page could not store may belong into this one, and Text keeps a file that is open
    await limited(unsent.whenSent(), UNSENT_MS).catch(() => {})
    if (own !== leaveCount || session.isBusy.value) return
    opening++
    try {
        setReadingSize(wasReadAlong(file.fileId))
        await session.open(file, editorContainer.value)
        await nextTick()
        if (hasNoMouse) workspace.value.focus({ preventScroll: true })
        announce(t('scribe', '“{title}” is open', { title: file.title }, undefined, { escape: false, sanitize: false }))
    } catch (err) {
        error('Could not open transcript', err)
        // A page that is older than the Text app cannot open anything any more
        tellError(t('scribe', 'The transcript could not be opened. Reload the page and try again.'))
        await session.close({ isSure: true })
    } finally {
        opening--
    }
}

// Let others read a transcript or its minutes: { file, title, people }
const shared = shallowRef(null)
let sharedFrom = null
function share(file, title) {
    sharedFrom = document.activeElement
    minutesText.value = null
    const people = session.getSections().map(({ key, name, userId }) => [key, { key, name, userId }])
    shared.value = { file, title, people: [...new Map(people).values()] }
}

/** Back to the button. The one in the dialog for the minutes is gone, so it is the one for them then. */
async function closeShare() {
    shared.value = null
    await nextTick()
    await new Promise(resolve => setTimeout(resolve)) // the dialog gives the focus back itself, if it can
    if (!isFocusLost()) return
    if (sharedFrom?.isConnected && sharedFrom !== document.body) focusOn(sharedFrom)
    // Not every browser gives a button the focus with the mouse, then nothing was lost
    else if (sharedFrom !== document.body) resultHeader.value?.focusMinutes()
}

/** Nobody waits longer for the question before deleting, because of the sound */
const SOUNDS_MS = 3000
/** The question whether the sound shall go as well: { text, sounds, answer } */
const deletion = shallowRef(null)
const askWithSound = (text, sounds) => new Promise((resolve) => {
    deletion.value = { text, sounds, answer: resolve }
}).finally(() => { deletion.value = null })

let isDeleting = false
async function removeTranscript(file) {
    // Looking for the sound takes a moment, and somebody may click twice
    if (isDeleting) return
    isDeleting = true
    await askAndRemove(file).finally(() => { isDeleting = false })
}
async function askAndRemove(file) {
    const plain = { escape: false, sanitize: false }
    const sounds = await limited(files.findSounds(file), SOUNDS_MS).catch((err) => {
        warn('Could not look for the sound of a transcript', err)
        return []
    })
    const nameOf = ({ path }) => path.split('/').pop()
    const own = sounds.filter(({ mayDelete }) => mayDelete)
    const text = [
        config.hasTrash
            ? t('scribe', '“{title}” goes to the deleted files. You will find it there for a while, if you need it again after all.', { title: file.title }, undefined, plain)
            : t('scribe', '“{title}” cannot be brought back afterwards.', { title: file.title }, undefined, plain),
        t('scribe', 'Whoever you have shared it with cannot read it any more either.'),
        // A file of their own Scribe has made this transcript from, or there is a second transcript of it
        ...sounds.filter(({ mayDelete }) => !mayDelete).map(sound => t('scribe', 'The recording “{name}” stays in Files.', { name: nameOf(sound) }, undefined, plain)),
        // It may as well belong to another recording of the same day
        !sounds.length && file.hasSound && t('scribe', 'The sound recording with the same name stays in Files.'),
    ].filter(Boolean).join(' ')
    const answer = own.length
        ? await askWithSound(text, own.map(nameOf))
        // Without the title: Nextcloud lays the X over a long one
        : await showConfirmation({ name: t('scribe', 'Delete this transcript?'), text, labelConfirm: t('scribe', 'Delete'), labelReject: t('scribe', 'Cancel') })
    if (!answer) return
    try {
        // Text keeps an open file locked. A title that has waited comes with close(), and then the file has another path.
        let now = file
        const stop = watch(session.file, (open) => { if (open?.fileId === file.fileId) now = { ...file, path: open.path } }, { immediate: true, flush: 'sync' })
        try {
            if (session.file.value?.fileId === file.fileId) await session.close({ isSure: true })
        } finally {
            stop()
        }
        // By now the sound may have the new title as well, and without the transcript nobody could find it any more
        const going = answer.withSound ? await limited(files.findSounds(file)).catch(() => null) : []
        await files.remove(now)
        // The new title has asked for the list as well, and that answer may still know this file
        if (now.path !== file.path) await loadFiles()
        drafts.delete(file.fileId)
        session.look.cancel(file.fileId)
        // Meanwhile one of them may have got a second transcript. Then it stays.
        const chosen = going?.filter(sound => own.some(({ fileId }) => fileId === sound.fileId)) ?? []
        const isGone = going !== null && await limited(files.removeSounds(chosen.filter(({ mayDelete }) => mayDelete))).then(() => chosen.every(({ mayDelete }) => mayDelete), (err) => {
            error('Could not delete the sound of a transcript', err)
            return false
        })
        if (!isGone) tellError(t('scribe', '“{title}” is deleted, but its sound recording is still in Files. You can delete it there.', { title: file.title }, undefined, plain))
        else if (answer.withSound) tell(t('scribe', '“{title}” and its sound are deleted', { title: file.title }, undefined, plain))
        else tell(t('scribe', '“{title}” is deleted', { title: file.title }, undefined, plain))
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

// Recordings made elsewhere, and transcripts of other programs
/** What the dialog begins with: { isText, files } */
const importing = shallowRef(null)
const { importRecording, importText } = useImport(files)
const importWithWords = (options) => importText({ ...options, correct: createCorrection(words) })

async function showImport(file) {
    importing.value = null
    await loadFiles()
    await openTranscript(file)
    if (file.lacksSound) tellError(t('scribe', 'The transcript is there, but the recording could not be stored beside it.'))
}

// Correct a word everywhere, and in later recordings
const selectedWord = ref(null)
// … or who has said something
const sectionPerson = ref(null)
const personCard = ref(null)
/** Everybody with a name in this recording, also those no voice was taken for. An older transcript has nothing to do with them. */
const enteredPeople = computed(() => session.purpose.value === null ? [] : session.speakers.value.filter(({ name }) => !isUnnamed(name)).map(({ name, assignedUser }) => ({ name, userId: assignedUser?.id ?? null })))
let isForMinutes = false // back to them as soon as everybody has a name
/** Text may never answer. Somebody who has pressed a button waits for so long at most. */
const THERE_MS = 10_000
/**
 * With a new title or the more accurate text the document is closed for a moment, and a link may ask for something while it is
 * still opening. Until then there is no text to read.
 *
 * @returns {Promise<boolean>} false if it does not come back in time, or something else is shown by then
 */
async function isTextThere() {
    const fileId = session.file.value?.fileId
    const isAway = () => (session.isTextAway.value || !session.isEditorReady.value) && session.file.value?.fileId === fileId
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
    marked = selectedWord.value ? session.getCurrentSection() : -1
}
let marked = -1 // the section with the word somebody has marked
const findPlace = (word) => findWordPlace(session.getSections(), word, word === selectedWord.value ? marked : -1)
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
const isFromCaptions = computed(() => callTranscripts.includes(session.file.value?.fileId) && place.value.transcriptionMode !== 'offline')

/** Text of the dictation that is being tidied up, null if none is */
const tidyText = ref(null)
async function openTidy() {
    if (!await isTextThere()) return tellNotThere()
    const text = session.getText()
    if (readDictation(text, session.title.value).body) tidyText.value = text
    else tell(t('scribe', 'There is no text yet that could be tidied up.'))
}
/** What was told before is about something else, and lies over what has to be checked in the dialog */
watch(() => hasDialog() || importing.value !== null, (is) => { if (is) hideMessages() }, { flush: 'sync' })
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

/** In another tab somebody may have entered own words since this page was opened, or chosen “Only on this device”. The start does not wait for that. */
async function readSettings() {
    const before = words
    const now = await askSettings()
    if (!now) return
    learnPlace(now)
    if (Array.isArray(now.allWords) && words === before) words = now.allWords
}
/** Whoever comes back from the settings reads the right thing */
function readWhenBack() {
    if (!document.hidden && !session.isBusy.value) readSettings()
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
letters.topic = topicLetter(letters)
const showsKeys = ref(false)
const topicHere = ref(null)
/** What can be done with a topic is done there, also from the text */
const timeline = ref(null)
const hasTopicPlace = ref(false)
const peoplePanel = ref(null)
provide('scribeKeys', isWithoutKeyboard() ? null : { letters, isOff: keysOff, show: () => { showsKeys.value = true } })
provide('scribeHasKeys', !keysOff)
/**
 * A new topic of the meeting. It stands in the transcript and nowhere else, so it is no entry of the overview. After the end the
 * timeline is the place for it.
 */
const hasTopics = computed(() => hasPanel.value && !session.isReadonly.value && ['connecting', 'recording', 'paused'].includes(session.state.value))
/** { title, choices, isProposed, at, takesFocus, backTo }, see TopicField. In every place with the four buttons it is the same one: people may go from the text to the overview. */
const topicForm = ref(null)
function beginTopicForm(at, backTo) {
    // Read once: nothing changes under the mouse while the form is open
    const choices = session.getTopicChoices?.() ?? NO_CHOICES
    topicForm.value = { title: proposalOf(choices), choices, isProposed: true, at, takesFocus: true, backTo }
}
/** What Scribe has proposed itself is nothing anybody could lose */
const hasTypedTopic = () => Boolean(topicForm.value?.title.trim()) && !topicForm.value.isProposed
/**
 * People say first what comes next, and then press the key. So the topic that was just begun can go up by a sentence, see
 * topicSteps.js. Only for a minute after the last click: later nobody means that one, and the line belongs to its title.
 */
const topicSteps = ref(null) // { title, canGoBack, isLimit }
const STEPS_MS = 60_000
let stepsTimer = null
function offerSteps(steps) {
    clearTimeout(stepsTimer)
    topicSteps.value = steps
    if (steps) stepsTimer = setTimeout(endSteps, STEPS_MS)
}
/** Not away from under the mouse or the focus of whoever is still at it: “New topic” takes their place */
function endSteps() {
    if (document.activeElement?.closest('[data-steps]') || findTopic('[data-steps]')?.matches(':hover')) offerSteps(topicSteps.value)
    else topicSteps.value = null
}
let isMovingTopic = false
async function moveTopic(direction) {
    if (!topicSteps.value || isMovingTopic) return
    const { title, canGoBack } = topicSteps.value
    isMovingTopic = true
    const step = await session.moveTopic({ own: title }, direction).finally(() => { isMovingTopic = false })
    // Another one was begun while others were asked for their news
    if (topicSteps.value?.title !== title) return
    if (typeof step === 'string') {
        offerSteps({ title, canGoBack, isLimit: step === LIMIT && direction === Direction.EARLIER })
        return tellError(whyNoStep(step))
    }
    offerSteps({ title, canGoBack: step.canGoBack, isLimit: false })
    // The button back goes with the last step, and with it the focus
    if (!step.canGoBack && document.activeElement?.matches('[data-step="later"]')) nextTick(() => focusOn(findTopic('[data-step="earlier"]')))
    offerUndo(tellStep(title, step), () => {
        if (topicSteps.value?.title === title) moveTopic(direction === Direction.EARLIER ? Direction.LATER : Direction.EARLIER)
        else tellError(t('scribe', 'The text has been changed since. Use undo in the text instead.'))
    })
}
// The recording is over, or the document was given up, see letGo() in useTextEditor
watch(() => hasTopics.value && !session.hasOnlyText.value, (is) => { if (!is) offerSteps(null) })
// Somebody has changed or removed it in the text, or begun another one there
watch(() => session.topic?.value, (latest) => { if (topicSteps.value && !latest?.endsWith(topicSteps.value.title)) offerSteps(null) })
onBeforeUnmount(() => clearTimeout(stepsTimer))
provide('scribeTopics', reactive({ isActive: hasTopics, latest: computed(() => session.topic?.value ?? null), form: topicForm, open: () => openTopic(), save: saveTopic, cancel: closeTopic, steps: topicSteps, move: moveTopic }))
/** @param {HTMLElement|null} backTo where the space bar means the recording, for whoever has opened it with a key. null: back to its button */
function openTopic(backTo = null) {
    offerSteps(null)
    // It begins now, not when it is stored
    beginTopicForm(session.beginTopic(), backTo)
}
/** The one in sight. Several places have the same buttons. */
const findTopic = (what) => [...workspace.value.querySelectorAll(what)].find(element => element.checkVisibility?.({ visibilityProperty: true }) ?? true)
async function closeTopic() {
    const { backTo } = topicForm.value ?? {}
    topicForm.value = null
    await nextTick()
    const next = backTo ?? findTopic('[data-topic]') ?? workspace.value
    next?.focus({ preventScroll: true })
}
function saveTopic() {
    if (!topicForm.value) return // the second click of a double click
    const { title, at } = topicForm.value
    // Nothing is stored without a title, as with Esc
    if (!title.trim()) return closeTopic()
    // While its connection is lost, Text takes no changes. What was typed stays.
    const takeBack = session.notes.canWrite() && session.addTopic(title, at)
    if (!takeBack) return tellError(t('scribe', 'This did not work just now. Nothing was changed.'))
    offerUndo(t('scribe', 'Topic “{title}” from {time}', { title: title.trim(), time: shortTime(at) }, undefined, { escape: false, sanitize: false }), () => {
        offerSteps(null)
        if (!takeBack()) tellError(t('scribe', 'The text has been changed since. Use undo in the text instead.'))
    })
    if (!session.hasOnlyText.value) offerSteps({ title: cleanTitle(title), canGoBack: false, isLimit: false })
    return closeTopic()
}
const goOnWithTopic = () => findTopic('.topic input')?.focus({ preventScroll: true })
watch(session.isBusy, (is) => { if (!is) topicForm.value = null })

// Listen while writing. "?" and the letters rest in the text, these two do not.
const canHear = computed(() => session.state.value === 'done' && playback.sounds.value.length > 0)
useSoundKeys({
    isActive: computed(() => canHear.value && !keysOff),
    play: () => useSoundKey(playback.toggle),
    back: () => useSoundKey(() => playback.skip(-BACK_S)),
})
function useSoundKey(act) {
    act()
    comeBack()
    rememberSoundKeys()
}
const soundKeys = keysOff || isWithoutKeyboard() ? null : soundKeyNames()
const SOUND_KEYS_KEY = `scribe-sound-keys ${user.uid}`
const knowsSoundKeys = ref(readKnowsSoundKeys())
function readKnowsSoundKeys() {
    try {
        return localStorage.getItem(SOUND_KEYS_KEY) === 'known'
    } catch {
        return false
    }
}
/** It comes when somebody begins to write, and stays until it is answered: without a mouse nobody could get to it otherwise */
const showsSoundTip = ref(false)
watch([isEditing, canHear], ([is, can]) => { showsSoundTip.value = can && !knowsSoundKeys.value && (is || showsSoundTip.value) })
/** Not again with every transcript, and not for somebody who uses the keys already */
function rememberSoundKeys() {
    if (knowsSoundKeys.value) return
    showsSoundTip.value = false
    knowsSoundKeys.value = true
    try {
        localStorage.setItem(SOUND_KEYS_KEY, 'known')
    } catch { /* without storage it comes again with the next page */ }
}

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
        // Afterwards it begins where the cursor was in the text
        topic: (hasTopics.value && session.hasNotes.value) || (state === 'done' && hasTopicPlace.value),
        sound: canHear.value,
        who: state === 'done' && notePeople.value.some(({ user: account }) => account),
    }
})
const hasKeys = computed(() => !keysOff && showsWorkspace.value && (works.value.pause !== null || works.value.write || works.value.sound))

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
    // Its form is there, but has not got the focus yet: the next letter belongs to the title, and must not open anything else
    if (topicHere.value?.isInUse()) return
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
        topic: can.topic && topicWithKey,
        help: () => { showsKeys.value = true },
    }[pressed.name]
    if (!act) return
    // Otherwise the letter would stand in the form it opens
    event.preventDefault()
    if (event.repeat) return
    held = event.code
    latest = { code: event.code, at: event.timeStamp, ms: ['write', 'topic'].includes(pressed.name) ? BOUNCE_MS : TREMBLE_MS }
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
    if (!form && !panel.value?.unsaved()) {
        if (!hasTypedTopic()) return false
        await showTopicForm()
        goOnWithTopic()
        return true
    }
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
    if (peoplePanel.value?.findTyped() || hasTypedTopic()) return goOnTyping()
    topicForm.value = null
    // Whoever is in the overview stays there. From elsewhere they come back to where the space bar means the recording.
    const backTo = panel.value.hasFocus() ? null : workspace.value
    await unfoldNotes()
    panel.value.capture(kind, backTo)
}
/** Its form stands below the text, the people and the overview, so nobody has to leave them */
async function showTopicForm() {
    if (panel.value?.isEditing || (!isNarrow.value && isPanelHidden.value)) await unfoldNotes()
}
async function topicWithKey() {
    if (session.state.value === 'done') return topicHere.value?.open()
    if (topicForm.value || await goOnTyping()) return goOnWithTopic()
    const backTo = panel.value?.hasFocus() ? null : workspace.value
    const at = session.beginTopic()
    // The four buttons make room for the form of an entry. Nothing was typed there, see goOnTyping().
    panel.value?.leave()
    offerSteps(null)
    beginTopicForm(at, backTo)
    await showTopicForm()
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
    // Nobody is there to answer, and the administrators want this page to be signed out. What is missing lies on this device, if the browser keeps it: see SETTINGS_GUIDE.
    if (notIdle.hasGivenUp.value) return release()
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
const readLink = (address = window.location.href) => new URLSearchParams(new URL(address).hash.slice(1))
/** What somebody has chosen at the icon of the installed app: { purpose }, for the start page */
const chosen = shallowRef(null)
const minutesDialog = ref(null)
/** A dialog belongs to the transcript below it. That for the minutes only keeps its draft if it closes itself; tidying up keeps every step, see keptDrafts.js. */
function closeDialogs() {
    minutesDialog.value?.close()
    showsKeys.value = false
    // Nobody has agreed yet
    pendingStart.value = null
    minutesText.value = tidyText.value = selectedWord.value = shared.value = null
}
async function choose(purpose) {
    if (!Object.hasOwn(PURPOSES, purpose)) return
    closeDialogs()
    if (session.state.value !== 'idle' && !await leave()) return
    chosen.value = { purpose }
}
async function openLinked(fileId, wantsMinutes) {
    const isOpen = () => session.state.value === 'done' && session.file.value?.fileId === fileId
    if (!isOpen()) {
        const file = files.files.value.find(entry => entry.fileId === fileId)
        if (!file) return tellError(t('scribe', 'The transcript could not be opened.'))
        closeDialogs()
        await openTranscript(file)
    }
    if (!wantsMinutes || !isOpen()) return
    const isThere = await isTextThere()
    // Something else was chosen meanwhile
    if (!isOpen() || minutesText.value !== null) return
    if (!isThere) return tellNotThere()
    minutesText.value = session.getText({ isForMinutes: true })
}

/**
 * What an address asks for: #start=dictation from a shortcut, #transcript=7&minutes from a call in Talk. It comes with the page,
 * or into one that is open already: then the browser of an installed app only hands over the address, and loads nothing.
 */
let linkCount = 0
async function follow(link) {
    if (!link.has('start') && !link.has('transcript')) return
    const own = ++linkCount
    if (session.isBusy.value) return tellNews(t('scribe', 'A recording is running. Finish it first.'))
    // An import may be on its way, or somebody has pasted a text there
    if (importing.value !== null || deletion.value) return tellNews(t('scribe', 'Close the open dialog first.'))
    if (link.has('start')) return choose(link.get('start'))
    // It may be newer than the list
    await loadFiles()
    // The latest link counts, also if its list was faster
    if (own !== linkCount || session.isBusy.value) return
    await openLinked(Number(link.get('transcript')), link.has('minutes'))
}
/** … or files of the computer. As if somebody had dropped them on the start page: nothing is sent before they press the button. */
function openFiles(chosenFiles) {
    if (session.isBusy.value) return tellNews(t('scribe', 'A recording is running. Finish it first.'))
    if (importing.value !== null || deletion.value) return tellNews(t('scribe', 'Close the open dialog first.'))
    closeDialogs()
    importing.value = { isText: chosenFiles.some(isTextFile), files: chosenFiles }
}
function followAddress() {
    const link = readLink()
    // Reloading the page must not do it again
    if (link.has('start') || link.has('transcript') || link.has('offline')) window.history.replaceState(null, '', window.location.pathname + window.location.search)
    if (link.has('offline')) fetchForOffline()
    return follow(link)
}
/** Until then no start page: people believed to be in the wrong place */
const isFollowingLink = ref(readLink().has('transcript'))

/**
 * Signing out: Edge and Firefox delete everything of this page then, also what waits here. In the menu of the platform, so
 * that nobody has to find out later.
 */
async function askBeforeSignOut(event) {
    const link = event.target.closest?.('a[href*="/logout"]')
    if (!link || !(unsent.waiting.value.length || session.isSoundUnsent.value || (session.isTextUnsaved.value && session.isKept.value))) return
    event.preventDefault()
    event.stopImmediatePropagation()
    const isSure = await showConfirmation({
        name: t('scribe', 'Sign out all the same?'),
        text: t('scribe', 'A recording is not stored yet and only lies on this device. Some browsers delete it when you sign out.'),
        labelConfirm: t('scribe', 'Sign out'),
        labelReject: t('scribe', 'Cancel'),
    })
    if (isSure) window.location.assign(link.href)
}

onMounted(() => {
    document.addEventListener('click', askBeforeSignOut, true)
    const isListed = isFollowingLink.value
    // The browser also tells the address with which this page was opened
    let own = window.location.href
    unsent.send()
    followAddress().finally(() => { isFollowingLink.value = false })
    window.addEventListener('hashchange', followAddress)
    listenToLaunches((address) => {
        if (address !== own) follow(readLink(address))
        own = null
    }, openFiles)
    if (!isListed) loadFiles()
    window.addEventListener('pagehide', release)
    document.addEventListener('visibilitychange', lookAgain)
    document.addEventListener('visibilitychange', readWhenBack)
    document.addEventListener('keydown', dropRepeated, true)
    document.addEventListener('keyup', letGo, true)
    document.addEventListener('keydown', leaveText, true)
    document.addEventListener('keydown', handleKeydown)
    window.addEventListener('beforeunload', warnBeforeLeaving)
})
onBeforeUnmount(() => {
    document.removeEventListener('click', askBeforeSignOut, true)
    window.removeEventListener('pagehide', release)
    window.removeEventListener('hashchange', followAddress)
    document.removeEventListener('visibilitychange', lookAgain)
    document.removeEventListener('visibilitychange', readWhenBack)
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
/* Whatever is brought into sight must not lie below what sticks there, see bringUp(): the player, and the search in the text */
.workspace--finished {
    scroll-padding-block-start: calc(var(--player-height, 0px) + var(--search-height, 0px));
}
/* In the text itself, the line with the tools stays at the top: a chosen heading was half below it where there is little room */
@media (min-height: 601px) {
    /* On a phone the part around it scrolls */
    .workspace--finished :is(.workspace__body, .workspace__document) {
        scroll-padding-block-start: 44px;
    }
}
.workspace__search {
    position: sticky;
    inset-block-start: var(--player-height, 0px);
    z-index: 10030; /* above the tools of the text editor */
    flex: none;
    height: 0;
}
.workspace__search > :deep(.search) {
    padding: 6px 24px 6px 56px;
    border-block-end: 1px solid var(--color-border);
    background: var(--color-main-background);
}
/* An open timeline needs much room. In a small window nothing would be left of the text, so everything scrolls there. */
.workspace--finished {
    overflow-y: auto;
}
.workspace--finished .workspace__body {
    min-height: 300px;
}
.workspace__document {
    position: relative;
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
/* It takes no room, and lies over the text only while the sound is somewhere else */
.workspace__back {
    position: sticky;
    bottom: 12px;
    z-index: 1;
    display: flex;
    flex: none;
    align-items: flex-end;
    justify-content: center;
    height: 0;
}
/* The title, see useDocumentTitle(). Out of sight and not read aloud, but it is there: the outline of Text leads to it. */
.workspace__editor--titled :deep(.ProseMirror > h1:is(:first-child, .ProseMirror-widget:first-child + *)) {
    visibility: hidden;
    height: 0;
    min-height: 0;
    margin: 0;
    padding: 0;
    overflow: hidden;
}
/* A quiet ground, and a bar for whoever hardly sees the ground. Text has two grounds of its own in front of it. */
.workspace__now {
    position: absolute;
    box-sizing: border-box;
    border-inline-start: 4px solid var(--color-primary-element);
    border-radius: 4px;
    background: color-mix(in srgb, var(--color-primary-element) 12%, var(--color-main-background));
    pointer-events: none;
}
.workspace__now--moving {
    transition: top .25s ease, height .25s ease;
}
@media (prefers-reduced-motion: reduce) {
    .workspace__now--moving {
        transition: none;
    }
}
@media (forced-colors: active) {
    .workspace__now {
        border-color: Highlight;
    }
}
.workspace__editor--heard :deep(:is(.text-editor, .editor)) {
    background: transparent;
}
/* With a sound, the times lead to that place in it */
.workspace__editor--heard :deep(.ProseMirror > p > :is(em, i):last-child):not(:only-child) {
    border-radius: 4px;
    cursor: pointer;
}
.workspace__editor--heard :deep(.ProseMirror > p > :is(em, i):last-child):not(:only-child):hover {
    text-decoration: underline;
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
    /* The player sticks at the same edge */
    .workspace--finished .workspace__editor--editing :deep(.text-menubar) {
        inset-block-start: calc(var(--player-height, 0px) + var(--search-height, 0px)) !important;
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
    .workspace--finished {
        scroll-padding-block-start: calc(var(--player-height, 0px) + var(--search-height, 0px) + 8px);
    }
    .workspace--finished.workspace--narrow {
        scroll-padding-block-end: var(--kinds-height, 60px);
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
    .workspace :deep(.kinds__place) {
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
/*
 * At a finished transcript they lie over the bar of Nextcloud, whatever the size of the window: below it are the title and the buttons,
 * the player with its slider and the speed, and the text, and people need all of that right after a message. One at a time, as below.
 */
body:has(.workspace--finished):not(:has(.modal-mask)) .toastify.dialogs.toastify-top {
    top: 0 !important; /* the library sets it at the element */
    margin-top: 2px;
    max-width: min(900px, calc(100vw - 20px)); /* in one line: the player may stick right below the bar */
}
/* In a small window there is no free place anywhere else either. */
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
:is(body:has(.bar__actions), body:has(.workspace--finished):not(:has(.modal-mask))) .toastify.dialogs.toastify-top ~ .toastify.dialogs.toastify-top,
:is(body:has(.bar__actions), body:has(.workspace--finished):not(:has(.modal-mask))):has(.toast-error) .toastify.dialogs.toastify-top:not(.toast-error) {
    visibility: hidden;
}
:is(body:has(.bar__actions), body:has(.workspace--finished):not(:has(.modal-mask))) .toastify.dialogs.toastify-top.toast-error:not(.toast-error ~ .toast-error) {
    visibility: visible;
}
/* Nextcloud cuts it off if the message is long: "Rückgängig mac" */
.toastify.dialogs .toast-undo-button {
    flex: none;
}
</style>
