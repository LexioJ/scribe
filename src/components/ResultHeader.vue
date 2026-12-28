<template>
    <header class="result">
        <NcEmptyContent
            v-if="!file && !audioFile && !isTextUnsaved"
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
            <NcNoteCard v-if="audioFailed" type="error">
                {{ isTextUnsaved ? t('scribe', 'The recording could not be saved') : t('scribe', 'The text is saved, but the audio recording could not be stored.') }}
            </NcNoteCard>
            <NcNoteCard v-if="isTextUnsaved" type="error">
                {{ unsavedText() }}
                <NcButton class="result__again" variant="secondary" @click="$emit('save')">{{ t('scribe', 'Try again') }}</NcButton>
            </NcNoteCard>
            <NcNoteCard v-else-if="hasOnlyText" type="warning">
                {{ t('scribe', 'The document does not open, so nothing can be changed here. Reload the page, then you find the text in the list.') }}
            </NcNoteCard>
            <NcNoteCard v-if="isTextIncomplete" type="warning">
                {{ t('scribe', 'Speech recognition was interrupted for a while. A part of the text may be missing.') }}
            </NcNoteCard>
            <!-- The Enter key also tells the change, and the cursor stays -->
            <form v-if="canChange" class="result__title" @submit.prevent>
                <label for="scribe-title">{{ t('scribe', 'Title') }}</label>
                <input id="scribe-title" v-model="draft" type="text" maxlength="150" @change="$emit('rename', draft)">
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
                <!-- Until the text is there nobody knows which one it will be. The place stays, so that nothing moves. -->
                <NcButton v-if="file && !isDictation && !isOnlyHere" variant="secondary" :class="{ 'result__later': isDictation === null }" @click="$emit('minutes')">
                    <template #icon><MinutesIcon :size="20" /></template>
                    {{ t('scribe', 'Create minutes') }}
                </NcButton>
                <NcButton v-if="canChange" variant="secondary" :disabled="!canCorrect" @click="$emit('correct')">
                    <template #icon><CorrectIcon :size="20" /></template>
                    {{ t('scribe', 'Correct a word') }}
                </NcButton>
                <NcButton v-if="canChange && hasPeople" variant="secondary" :disabled="!canCorrect" @click="$emit('person')">
                    <template #icon><PersonIcon :size="20" /></template>
                    {{ t('scribe', 'Check names') }}
                </NcButton>
                <NcButton v-if="file || isTextUnsaved" variant="secondary" @click="$emit('copy')">
                    <template #icon><CopyIcon :size="20" /></template>
                    {{ t('scribe', 'Copy text') }}
                </NcButton>
                <NcButton v-if="file || audioFile" variant="secondary" :href="fileUrl(file ?? audioFile)" target="_blank">
                    <template #icon><FolderIcon :size="20" /></template>
                    {{ t('scribe', 'Show in Files') }}<span class="hidden-visually"> {{ t('scribe', '(new tab)') }}</span>
                </NcButton>
                <NcButton v-if="file && audioFile" variant="secondary" :href="fileUrl(audioFile)" target="_blank">
                    <template #icon><PlayIcon :size="20" /></template>
                    {{ t('scribe', 'Audio recording') }}<span class="hidden-visually"> {{ t('scribe', '(new tab)') }}</span>
                </NcButton>
            </div>
        </template>
    </header>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcEmptyContent, NcNoteCard } from '@nextcloud/vue'
import CheckIcon from 'vue-material-design-icons/Check.vue'
import CopyIcon from 'vue-material-design-icons/ContentCopy.vue'
import MinutesIcon from 'vue-material-design-icons/FileDocumentEditOutline.vue'
import FolderIcon from 'vue-material-design-icons/FolderOutline.vue'
import MicrophoneIcon from 'vue-material-design-icons/MicrophoneOutline.vue'
import PlayIcon from 'vue-material-design-icons/Play.vue'
import CorrectIcon from 'vue-material-design-icons/Spellcheck.vue'
import PersonIcon from 'vue-material-design-icons/AccountEditOutline.vue'
import ShareIcon from 'vue-material-design-icons/ShareVariant.vue'
import TextIcon from 'vue-material-design-icons/TextBoxOutline.vue'
import { fileUrl } from '../utils/fileUrl.js'
import { savedText, unsavedText } from '../utils/savedText.js'

const props = defineProps({
    title: { type: String, default: '' },
    file: { type: Object, default: null },
    audioFile: { type: Object, default: null },
    audioFailed: { type: Boolean, default: false },
    isTextIncomplete: { type: Boolean, default: false },
    /** Something only stands on this page */
    isTextUnsaved: { type: Boolean, default: false },
    /** The document did not open: there is only the text */
    hasOnlyText: { type: Boolean, default: false },
    folder: { type: String, required: true },
    isNew: { type: Boolean, default: false },
    /** Not while the more accurate text is on its way: a changed transcript is not replaced */
    canCorrect: { type: Boolean, default: true },
    /** Text without names; null: not known yet */
    isDictation: { type: Boolean, default: false },
    /** The text says who has said what */
    hasPeople: { type: Boolean, default: false },
    /** The administrators allow it to this user */
    canShare: { type: Boolean, default: false },
})
defineEmits(['save', 'rename', 'share', 'minutes', 'go-on', 'correct', 'person', 'copy', 'new'])


/** The file is empty, or there is none */
const isOnlyHere = computed(() => props.isTextUnsaved && props.hasOnlyText)
const canChange = computed(() => Boolean(props.file) && !props.hasOnlyText)
const draft = ref(props.title)
watch(() => props.title, (title) => { draft.value = title })

const emptyText = computed(() => props.audioFailed
    ? t('scribe', 'Please check whether your storage is full and try again.')
    : t('scribe', 'No speech was recognized, or you chose not to keep the text.'))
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
.result__title label {
    display: block;
    color: var(--color-text-maxcontrast);
}
.result__title input {
    width: 100%;
    max-width: 560px;
    margin: 2px 0 0;
    font-size: 20px;
    font-weight: 600;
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
</style>
