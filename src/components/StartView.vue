<template>
    <div class="start">
        <h2>{{ t('scribe', 'What would you like to record?') }}</h2>
        <p class="start__privacy">
            {{ improves
                ? t('scribe', 'For the live text, your voice stays on this device or on your organization\'s server. Afterwards, the speech service chosen by your administration writes a more accurate text.')
                : t('scribe', 'Your voice stays on this device or on your organization\'s server.') }}
        </p>

        <div class="start__cards">
            <button
                v-for="card in cards"
                :key="card.purpose"
                type="button"
                class="card"
                :class="{ 'card--main': card.isMain }"
                @click="start(card.purpose)">
                <component :is="card.icon" :size="card.isMain ? 44 : 32" class="card__icon" />
                <span>
                    <strong>{{ card.name }}</strong>
                    <span class="card__text">{{ card.text }}</span>
                </span>
            </button>
        </div>

        <div class="start__options">
            <label>
                {{ t('scribe', 'Sound:') }}
                <select v-model="choice.source">
                    <option value="microphone">{{ t('scribe', 'Microphone') }}</option>
                    <option v-if="canShareTab" value="tab">{{ t('scribe', 'Browser tab or video call') }}</option>
                    <option v-if="canShareTab" value="both">{{ t('scribe', 'Microphone and video call') }}</option>
                </select>
            </label>
            <label>
                {{ t('scribe', 'Keep:') }}
                <select v-model="choice.keep">
                    <option value="text">{{ t('scribe', 'Text only') }}</option>
                    <option value="text-audio">{{ t('scribe', 'Text and audio recording') }}</option>
                    <option value="audio">{{ t('scribe', 'Audio recording only') }}</option>
                </select>
            </label>
            <label>
                {{ t('scribe', 'Language:') }}
                <select v-model="choice.language">
                    <option v-for="language in languages" :key="language.code" :value="language.code">
                        {{ language.name }}
                    </option>
                </select>
            </label>
        </div>
        <p v-if="choice.source !== 'microphone'" class="start__hint">
            {{ t('scribe', 'Your browser will ask what to share. Choose the tab and turn on "Share tab audio".') }}
        </p>

        <p v-if="canImport" class="start__import">
            {{ t('scribe', 'Already have a recording?') }}
            <NcButton variant="tertiary" @click="$emit('import')">
                <template #icon><UploadIcon :size="20" /></template>
                {{ t('scribe', 'Turn a recording into text') }}
            </NcButton>
        </p>
    </div>
</template>

<script setup>
import { computed, reactive, watch } from 'vue'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import AccountGroupIcon from 'vue-material-design-icons/AccountGroupOutline.vue'
import CaptionIcon from 'vue-material-design-icons/ClosedCaptionOutline.vue'
import UploadIcon from 'vue-material-design-icons/FileUploadOutline.vue'
import MicrophoneIcon from 'vue-material-design-icons/MicrophoneOutline.vue'
import { Purpose, purposeLabel } from '../utils/purposes.js'
import { LANGUAGE_CODES, languageName } from '../utils/languages.js'

defineProps({
    /** Only with a service that turns recordings into text */
    canImport: { type: Boolean, default: false },
    /** Such a service also gets the sound of live recordings. It may be anywhere. */
    improves: { type: Boolean, default: false },
})
const emit = defineEmits(['start', 'import'])

const STORAGE_KEY = 'scribe_start_options'
const canShareTab = typeof navigator.mediaDevices?.getDisplayMedia === 'function'

const cards = computed(() => [
    {
        purpose: Purpose.MEETING,
        icon: AccountGroupIcon,
        isMain: true,
        name: purposeLabel(Purpose.MEETING),
        text: t('scribe', 'Several people speak. You get minutes with their names.'),
    },
    {
        purpose: Purpose.DICTATION,
        icon: MicrophoneIcon,
        name: purposeLabel(Purpose.DICTATION),
        text: t('scribe', 'Only you speak, the text writes itself.'),
    },
    {
        purpose: Purpose.CAPTIONS,
        icon: CaptionIcon,
        name: purposeLabel(Purpose.CAPTIONS),
        text: t('scribe', 'Large text for people who are hard of hearing. Only what you keep is saved.'),
    },
])

const languages = LANGUAGE_CODES
    .map(code => ({ code, name: languageName(code) }))
    .sort((a, b) => a.name.localeCompare(b.name))

const choice = reactive({ source: 'microphone', keep: 'text', language: defaultLanguage(), ...storedChoice() })
if (!canShareTab) choice.source = 'microphone'
watch(choice, () => {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...choice, defaultLanguage: defaultLanguage() }))
    } catch { /* private mode: simply not remembered */ }
})

function defaultLanguage() {
    const code = (loadState('scribe', 'config', {}).language || 'en').toLowerCase().split(/[-_]/)[0]
    return LANGUAGE_CODES.includes(code) ? code : 'en'
}

function storedChoice() {
    try {
        const stored = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {}
        const valid = {}
        if (['microphone', 'tab', 'both'].includes(stored.source)) valid.source = stored.source
        if (['text', 'text-audio', 'audio'].includes(stored.keep)) valid.keep = stored.keep
        // Changing the default in the settings overrides the last choice made here
        if (LANGUAGE_CODES.includes(stored.language) && stored.defaultLanguage === defaultLanguage()) valid.language = stored.language
        return valid
    } catch {
        return {}
    }
}

function start(purpose) {
    // Captions and dictation are about text; "audio only" makes sense for meetings
    const keep = purpose !== Purpose.MEETING && choice.keep === 'audio' ? 'text-audio' : choice.keep
    emit('start', { purpose, ...choice, keep })
}
</script>

<style scoped>
.start {
    max-width: 900px;
    margin: 0 auto;
    padding: clamp(24px, 8vh, 96px) 24px 32px;
}
.start h2 {
    font-size: 28px;
    line-height: 1.25;
    margin: 0 0 6px;
    text-wrap: balance;
}
.start__privacy,
.start__hint {
    color: var(--color-text-maxcontrast);
}
.start__cards {
    display: grid;
    grid-template-columns: 1.25fr 1fr;
    gap: 12px;
    margin: 28px 0 24px;
}
.card {
    display: flex;
    align-items: center;
    gap: 16px;
    margin: 0;
    padding: 18px;
    text-align: start;
    white-space: normal;
    font-weight: normal;
    color: var(--color-main-text);
    background: var(--color-main-background);
    border: 2px solid var(--color-border-maxcontrast);
    border-radius: var(--border-radius-container, 12px);
}
.card:hover {
    border-color: var(--color-primary-element);
    background: var(--color-primary-element-light);
    color: var(--color-primary-element-light-text);
}
.card:focus-visible {
    outline: 3px solid var(--color-main-text);
    outline-offset: 2px;
}
.card strong {
    display: block;
    font-size: 18px;
}
.card__text {
    display: block;
    line-height: 1.4;
}
.card__icon {
    display: flex;
    color: var(--color-primary-element);
}
.card--main {
    grid-row: span 2;
    flex-direction: column;
    align-items: flex-start;
    justify-content: flex-end;
    min-height: 232px;
    padding: 24px;
    color: var(--color-primary-element-text);
    background: var(--color-primary-element);
    border-color: var(--color-primary-element);
}
.card--main:hover {
    color: var(--color-primary-element-text);
    background: var(--color-primary-element-hover);
}
.card--main .card__icon {
    align-self: flex-start;
    color: inherit;
}
.card--main strong {
    font-size: 24px;
}
.start__import {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    margin-top: 24px;
}
.start__options {
    display: flex;
    flex-wrap: wrap;
    gap: 8px 20px;
}
.start__options label {
    display: flex;
    align-items: center;
    gap: 8px;
}
.start__options select {
    width: auto;
    margin: 0;
    max-width: 220px;
}
/* All three are in sight at once, also with 200 % */
@media (max-width: 720px) {
    .start {
        padding: 12px 16px 24px;
    }
    .start h2 {
        /* Beside the button of the navigation */
        padding-inline-start: 36px;
        font-size: 22px;
    }
    .start__cards {
        grid-template-columns: 1fr;
        gap: 8px;
        margin: 12px 0 16px;
    }
    .card,
    .card--main {
        flex-direction: row;
        grid-row: auto;
        align-items: center;
        justify-content: flex-start;
        min-height: 0;
        padding: 10px 14px;
    }
    .card--main .card__icon {
        align-self: center;
    }
    .card--main strong {
        font-size: 18px;
    }
    .card__icon :deep(svg) {
        width: 32px;
        height: 32px;
    }
}
</style>
