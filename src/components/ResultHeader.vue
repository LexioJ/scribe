<template>
    <header class="result">
        <NcNoteCard v-if="wasAlone" type="info">
            {{ t('scribe', 'Nobody has spoken or touched anything for a while. So Scribe has finished the recording, before {platform} signs you out.', { platform: platformName() }, undefined, { escape: false, sanitize: false }) }}
        </NcNoteCard>
        <NcEmptyContent
            v-if="!file && !audioFile && !isTextUnsaved && !isSoundUnsent"
            :name="audioFailed ? t('scribe', 'The recording could not be saved') : t('scribe', 'Nothing was saved')"
            :description="emptyText">
            <template #icon><TextIcon /></template>
            <template #action>
                <NcButton variant="primary" @click="$emit('new')">{{ t('scribe', 'New recording') }}</NcButton>
            </template>
        </NcEmptyContent>
        <template v-else>
            <p v-if="isNew && !isTextUnsaved" class="result__saved">
                <CheckIcon :size="20" />
                {{ savedText(folder) }}
            </p>
            <NcNoteCard v-if="isSoundUnsent" type="info">
                {{ t('scribe', 'The sound is still on this device. Scribe sends it as soon as there is a connection.') }}
            </NcNoteCard>
            <NcNoteCard v-else-if="audioFailed" type="error">
                {{ isTextUnsaved ? t('scribe', 'The recording could not be saved') : t('scribe', 'The text is saved, but the audio recording could not be stored.') }}
            </NcNoteCard>
            <NcNoteCard v-if="isTextUnsaved" :type="isKept && !isChangedElsewhere && storesUntil === null ? 'warning' : 'error'">
                <!-- Both may be true: what somebody can do about it, and until when -->
                {{ [isChangedElsewhere && changedElsewhereText(), storesUntil !== null ? lostText(storesUntil) : !isChangedElsewhere && (isKept ? keptText() : unsavedText()), isSignedOut && whySignedOut({ isSomebodyElse, userName })].filter(Boolean).join(' ') }}
                <NcButton v-if="isSignedOut" class="result__again" variant="secondary" :href="generateUrl('/login')" target="_blank">{{ t('scribe', 'Sign in') }}<span class="hidden-visually"> {{ t('scribe', '(new tab)') }}</span></NcButton>
                <NcButton v-else class="result__again" variant="secondary" @click="$emit('save')">{{ isChangedElsewhere ? t('scribe', 'Keep this text') : t('scribe', 'Try again') }}</NcButton>
            </NcNoteCard>
            <NcNoteCard v-else-if="hasOnlyText" type="warning">
                {{ t('scribe', 'Everything is saved. But the document “{title}” did not open, so you cannot change anything here until the page has been loaded again.', { title }, undefined, { escape: false, sanitize: false }) }}
                <NcButton v-if="canReload" class="result__again" variant="secondary" @click="$emit('reload')">{{ t('scribe', 'Reload the page') }}</NcButton>
            </NcNoteCard>
            <!-- Nothing is broken, but without this the page only said “saved” above no text at all -->
            <NcNoteCard v-if="silent" type="info">{{ silent }}</NcNoteCard>
            <NcNoteCard v-if="isTextIncomplete" type="warning">
                {{ t('scribe', 'Speech recognition was interrupted for a while. A part of the text may be missing.') }}
            </NcNoteCard>
            <!-- The Enter key also tells the change, and the cursor stays -->
            <form v-if="canChange" class="result__title" @submit.prevent>
                <div class="result__label">
                    <label for="scribe-title">{{ t('scribe', 'Title') }}</label>
                    <!-- Beside it, so that nothing moves. Always there: a screen reader only says what changes in it. -->
                    <span role="status" class="result__waits">{{ isTitleWaiting ? t('scribe', 'The file gets its new name as soon as you are done in the text.') : '' }}</span>
                </div>
                <input id="scribe-title" ref="titleField" v-model="draft" type="text" maxlength="150" @change="$emit('rename', draft)">
            </form>
            <div class="result__actions">
                <NcButton v-if="file && canShare && !isOnlyHere" variant="primary" @click="$emit('share')">
                    <template #icon><ShareIcon :size="20" /></template>
                    {{ t('scribe', 'Share') }}
                </NcButton>
                <!-- A dictation has nobody who decides something, so minutes make no sense, but there may be more to say -->
                <NcButton v-if="canChange && isDictation" variant="secondary" :disabled="!canCorrect" @click="$emit('go-on')">
                    <template #icon><MicrophoneIcon :size="20" /></template>
                    {{ t('scribe', 'Continue dictating') }}
                </NcButton>
                <!-- The same sign as for suggestions in a call: here an AI is at work -->
                <NcButton v-if="canChange && isDictation && hasAi" variant="secondary" :disabled="!canCorrect" @click="$emit('tidy')">
                    <template #icon><TidyIcon :size="20" /></template>
                    {{ t('scribe', 'Tidy up') }}<span class="hidden-visually"> {{ t('scribe', '(with AI)') }}</span>
                </NcButton>
                <!-- Until the text is there nobody knows which one it will be. The place stays, so that nothing moves. -->
                <NcButton v-if="file && !isDictation && !isOnlyHere" ref="minutesButton" variant="secondary" :class="{ 'result__later': isDictation === null }" @click="$emit('minutes')">
                    <template #icon><MinutesIcon :size="20" /></template>
                    {{ t('scribe', 'Create minutes') }}
                </NcButton>
                <NcButton v-if="canChange" variant="secondary" :disabled="!canCorrect" @click="$emit('correct')">
                    <template #icon><CorrectIcon :size="20" /></template>
                    {{ t('scribe', 'Correct a word') }}
                </NcButton>
                <NcButton v-if="canChange && (hasPeople || isDictation === null)" variant="secondary" :class="{ 'result__later': !hasPeople }" :disabled="!canCorrect" @click="$emit('person')">
                    <template #icon><PersonIcon :size="20" /></template>
                    {{ t('scribe', 'Check names') }}
                </NcButton>
                <NcButton v-if="file || isTextUnsaved" variant="secondary" @click="$emit('copy')">
                    <template #icon><CopyIcon :size="20" /></template>
                    {{ t('scribe', 'Copy text') }}
                </NcButton>
                <!-- Together, so that none of the two stands alone in the next line -->
                <div class="result__last">
                    <NcButton v-if="file || audioFile" variant="secondary" :href="fileUrl(file ?? audioFile)" target="_blank">
                        <template #icon><FolderIcon :size="20" /></template>
                        {{ t('scribe', 'Show in Files') }}<span class="hidden-visually"> {{ t('scribe', '(new tab)') }}</span>
                    </NcButton>
                    <!-- The button becomes the field, in its place. The room for that is always there, at the end, so nothing else moves. -->
                    <div v-if="file || isTextUnsaved" ref="searchPlace" class="result__search">
                        <NcButton v-if="!isSearching" ref="searchButton" variant="secondary" @click="$emit('search')">
                            <template #icon><SearchIcon :size="20" /></template>
                            {{ t('scribe', 'Search in the text') }}
                        </NcButton>
                    </div>
                </div>
            </div>
            <!-- Where they are grey: what the text below says about it was not read by whoever wondered -->
            <p v-if="canChange && hadToWait" class="result__wait" :class="{ 'result__later': canCorrect }">{{ waitText }}</p>
        </template>
    </header>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { NcButton, NcEmptyContent, NcNoteCard } from '@nextcloud/vue'
import CheckIcon from 'vue-material-design-icons/Check.vue'
import CopyIcon from 'vue-material-design-icons/ContentCopy.vue'
import MinutesIcon from 'vue-material-design-icons/FileDocumentEditOutline.vue'
import FolderIcon from 'vue-material-design-icons/FolderOutline.vue'
import MicrophoneIcon from 'vue-material-design-icons/MicrophoneOutline.vue'
import CorrectIcon from 'vue-material-design-icons/Spellcheck.vue'
import PersonIcon from 'vue-material-design-icons/AccountEditOutline.vue'
import ShareIcon from 'vue-material-design-icons/ShareVariant.vue'
import SearchIcon from 'vue-material-design-icons/TextSearch.vue'
import TidyIcon from 'vue-material-design-icons/CreationOutline.vue'
import TextIcon from 'vue-material-design-icons/TextBoxOutline.vue'
import { platformName } from '../utils/platform.js'
import { focusOn } from '../utils/focus.js'
import { fileUrl } from '../utils/fileUrl.js'
import { changedElsewhereText, savedText, unsavedText, keptText, lostText, whySignedOut } from '../utils/savedText.js'

const props = defineProps({
    title: { type: String, default: '' },
    /** The file still has the old one, because somebody has the cursor in the text */
    isTitleWaiting: { type: Boolean, default: false },
    file: { type: Object, default: null },
    audioFile: { type: Object, default: null },
    audioFailed: { type: Boolean, default: false },
    /** It is kept in the browser, see useUnsent() */
    isSoundUnsent: { type: Boolean, default: false },
    /** What could not be saved is on this device, see useKeptRecording() */
    isKept: { type: Boolean, default: false },
    /** See useSignedOut() */
    isSignedOut: { type: Boolean, default: false },
    isSomebodyElse: { type: Boolean, default: false },
    userName: { type: String, default: '' },
    isTextIncomplete: { type: Boolean, default: false },
    /** See silentText(): why there is no text. null: there is some, or something else is the reason */
    silent: { type: String, default: null },
    /** Something only stands on this page */
    isTextUnsaved: { type: Boolean, default: false },
    /** … because somebody else has written the file, see storeDocument() */
    isChangedElsewhere: { type: Boolean, default: false },
    /** The document did not open: there is only the text */
    hasOnlyText: { type: Boolean, default: false },
    /** Nothing is on its way to the server any more */
    canReload: { type: Boolean, default: true },
    folder: { type: String, required: true },
    /** Scribe has finished the recording by itself, see useNotIdle() */
    wasAlone: { type: Boolean, default: false },
    /** Until then Scribe tries to store what no copy is left of afterwards, in milliseconds. null: there is no such end. */
    storesUntil: { type: Number, default: null },
    isNew: { type: Boolean, default: false },
    /** Not while the more accurate text is on its way: a changed transcript is not replaced */
    canCorrect: { type: Boolean, default: true },
    /** Text without names; null: not known yet */
    isDictation: { type: Boolean, default: false },
    /** The text says who has said what */
    hasPeople: { type: Boolean, default: false },
    /** An AI is there that can tidy up a dictation */
    hasAi: { type: Boolean, default: false },
    /** The field stands in the place of its button, see App.vue */
    isSearching: { type: Boolean, default: false },
    /** The administrators allow it to this user */
    canShare: { type: Boolean, default: false },
})
defineEmits(['save', 'reload', 'rename', 'share', 'minutes', 'go-on', 'tidy', 'correct', 'person', 'copy', 'search', 'new'])

const minutesButton = ref(null)
const searchButton = ref(null)
const searchPlace = ref(null)
defineExpose({ searchPlace, focusMinutes: () => minutesButton.value?.$el.focus({ preventScroll: true }), focusSearch: () => focusOn(searchButton.value?.$el) })

/** The file is empty, or there is none */
const isOnlyHere = computed(() => props.isTextUnsaved && props.hasOnlyText)
const canChange = computed(() => Boolean(props.file) && !props.hasOnlyText)
const draft = ref(props.title)
const titleField = ref(null)
watch(() => props.title, (title, before) => {
    // The right signs of a title come with the document, and somebody may be typing a new one already
    if (document.activeElement === titleField.value && ![before, title].includes(draft.value.trim())) return
    draft.value = title
})

/** The line keeps its place when the buttons work again, otherwise everything below would move away from under the mouse */
const hadToWait = ref(false)
watch(() => props.canCorrect, (can) => { if (!can) hadToWait.value = true }, { immediate: true })
/** Which buttons are grey, and until when. A changed transcript would not be replaced by the more accurate text. */
const waitText = computed(() => {
    const names = [
        props.isDictation && t('scribe', 'Continue dictating'),
        props.isDictation && props.hasAi && t('scribe', 'Tidy up'),
        t('scribe', 'Correct a word'),
        props.hasPeople && t('scribe', 'Check names'),
    ].filter(Boolean).map(name => t('scribe', '“{quote}”', { quote: name }))
    const buttons = new Intl.ListFormat(document.documentElement.lang || undefined, { type: 'conjunction' }).format(names)
    return t('scribe', 'Available again as soon as Scribe is done with the text: {buttons}.', { buttons }, undefined, { escape: false, sanitize: false })
})

const emptyText = computed(() => props.audioFailed
    ? t('scribe', 'Please check whether your storage is full and try again.')
    : props.silent ?? t('scribe', 'No speech was recognized, or you chose not to keep the text.'))
</script>

<style scoped>
.result {
    padding: 16px 24px 16px 56px;
    border-bottom: 1px solid var(--color-border);
}
.result__saved {
    display: flex;
    align-items: center;
    gap: 6px;
    margin: 0 0 8px;
    font-weight: 600;
    color: var(--color-success-text, var(--color-main-text));
}
.result__again {
    margin-top: 8px;
}
.result__label {
    display: flex;
    gap: 12px;
    align-items: end;
    height: 1.5em;
    color: var(--color-text-maxcontrast);
}
/* Where it needs two lines, the first one stands in the free space above */
.result__waits {
    font-size: 13px;
    line-height: 1.25;
}
.result__title input {
    width: 100%;
    max-width: 560px;
    margin: 2px 0 0;
    font-size: 20px;
    font-weight: 600;
}
/* The end of the title is the time, and only that tells it from the one before */
@media (max-width: 480px) {
    .result__title input {
        font-size: 17px;
    }
}
.result__wait {
    margin: 6px 0 0;
    color: var(--color-text-maxcontrast);
}
.result__later {
    visibility: hidden;
}
.result__actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
}
.result__last {
    display: flex;
    flex: 1 0 min(470px, 100%);
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
}
/* On a phone two buttons fit into a line, and together these two would leave "Copy text" alone */
@media (max-width: 520px) {
    .result__last {
        display: contents;
    }
}
.result__search {
    display: flex;
    flex: 1 0 min(300px, 100%);
    min-width: 0;
    min-height: var(--default-clickable-area, 34px);
}
</style>
