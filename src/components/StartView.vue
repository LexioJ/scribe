<template>
    <!-- A file from another program, or a recording: dropped here, it opens the same dialog as the buttons below -->
    <div class="start" @dragover.prevent @drop.prevent="drop">
        <h2>{{ t('scribe', 'What would you like to record?') }}</h2>
        <p class="start__privacy">
            {{ improves
                ? t('scribe', 'For the live text, your voice stays on this device or on your organization\'s server. Afterwards, the speech service chosen by your administration writes a more accurate text.')
                : t('scribe', 'While you record, your voice stays on this device or on your organization\'s server.') }}
        </p>

        <!-- Above the pack: this is about something people have said already -->
        <p v-if="owner" class="start__pack">
            <InfoIcon :size="20" />
            <span>{{ isGateway
                ? t('scribe', '{platform} cannot be reached at the moment. What you record now goes to the account of {name}.', { platform: platformName(), name: owner }, undefined, { escape: false, sanitize: false })
                : t('scribe', 'There is no connection. What you record now goes to the account of {name}.', { name: owner }, undefined, { escape: false, sanitize: false }) }}</span>
        </p>
        <p v-if="unsent.length" class="start__pack" role="status">
            <InfoIcon :size="20" />
            <span>
                {{ unsentText }}
                <!-- Without a connection there is no other way to look something up -->
                <button v-for="{ id, beganAt } in unsent.filter(entry => !entry.isLocked)" :key="id" type="button" class="start__read" @click="$emit('read', id)">{{ unsent.length === 1 ? t('scribe', 'Read the text') : t('scribe', 'Read the text of {time}', { time: shortMomentOf(new Date(beganAt)) }) }}</button>
            </span>
        </p>

        <!-- There from the beginning, so nothing moves when the pack has come -->
        <p v-if="isPackAwaited" class="start__pack" role="status">
            <InfoIcon :size="20" />
            {{ packText(pack?.state) }}
        </p>

        <div ref="cardsElement" class="start__cards">
            <button
                v-for="card in cards"
                :key="card.purpose"
                type="button"
                class="card"
                :data-purpose="card.purpose"
                :class="{ 'card--main': card.isMain, 'card--chosen': card.purpose === chosen?.purpose }"
                @click="start(card.purpose)">
                <component :is="card.icon" :size="card.isMain ? 44 : 32" class="card__icon" />
                <span>
                    <strong>{{ card.name }}</strong>
                    <span class="card__text">{{ card.text }}</span>
                    <!-- From a shortcut at the icon of the app. Nothing begins by itself: the people present may not have been asked yet. -->
                    <span v-if="card.purpose === chosen?.purpose" class="card__begin">{{ t('scribe', 'Press here to start.') }}</span>
                </span>
            </button>
        </div>

        <div class="start__options">
            <div class="start__fields">
                <label>
                    {{ t('scribe', 'Sound:') }}
                    <select v-model="choice.source">
                        <option value="microphone">{{ t('scribe', 'Microphone') }}</option>
                        <option v-if="canShareTab" value="tab">{{ t('scribe', 'Browser tab or video call') }}</option>
                        <option v-if="canShareTab" value="both">{{ t('scribe', 'Microphone and video call') }}</option>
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
                <label>
                    <!-- Not for reading along, which keeps nothing by itself. Its card says so; a screen reader may come here without having read it. -->
                    {{ t('scribe', 'Keep:') }}
                    <select v-model="choice.keep" :aria-label="t('scribe', 'Keep from a meeting or dictation:')">
                        <option value="text">{{ t('scribe', 'Text only') }}</option>
                        <option value="text-audio">{{ t('scribe', 'Text and audio recording') }}</option>
                        <option value="audio">{{ t('scribe', 'Audio recording only') }}</option>
                    </select>
                </label>
            </div>
        </div>
        <!-- Both lie in the same place, so nothing moves when it turns out that it does not work -->
        <div v-if="choice.source !== 'microphone'" class="start__sharing">
            <p class="start__hint" :class="{ 'start__hint--away': obstacle }">
                {{ t('scribe', 'Your browser will ask what to share. Choose the tab and turn on "Share with tab audio".') }}
                <template v-if="computer">
                    {{ isGoogleChrome() ? t('scribe', 'Is the meeting in an app on your computer? Then choose "Entire Screen" and turn on "Share with system audio". Scribe then hears everything your computer plays, also other programs.') : t('scribe', 'Is the meeting in an app on your computer? Then share the whole screen together with the sound of the computer, if your browser offers that. Scribe then hears everything your computer plays, also other programs.') }}
                    <template v-if="computer === 'macOS'">{{ t('scribe', 'The first time, macOS may ask for a permission.') }}</template>
                </template>
                <template v-else>{{ t('scribe', 'Is the meeting in an app on your computer, for example Teams? Then open it in the browser, or choose the microphone and let it listen to the loudspeakers.') }}</template>
            </p>
            <!-- Always there: a screen reader only reads what changes in it -->
            <div class="start__obstacle" :class="{ 'start__hint--away': !obstacle }" role="status">
                <div v-if="obstacle" ref="obstacleHint" class="start__reason" role="group" :aria-label="obstacleText" tabindex="-1">
                    <InfoIcon :size="20" />
                    <span>
                        {{ obstacleText }}
                        <a v-if="obstacleLink" :href="obstacleLink.url">{{ obstacleLink.label }}</a>
                    </span>
                </div>
            </div>
        </div>

        <p v-if="!canShareTab" class="start__hint">
            {{ t('scribe', 'This browser cannot share the sound of a video call. Chrome can, or let the microphone listen to the loudspeakers.') }}
        </p>

        <p v-if="canImport" class="start__import">
            {{ t('scribe', 'Already have a recording?') }}
            <NcButton variant="tertiary" @click="$emit('import', { isText: false })">
                <template #icon><UploadIcon :size="20" /></template>
                {{ t('scribe', 'Turn a recording into text') }}
            </NcButton>
        </p>
        <!-- Needs no service: the browser reads it -->
        <p class="start__import" :class="{ 'start__import--more': canImport }">
            {{ t('scribe', 'Already have a transcript from another program?') }}
            <NcButton variant="tertiary" @click="$emit('import', { isText: true })">
                <template #icon><TextIcon :size="20" /></template>
                {{ t('scribe', 'Open a file (SRT, VTT, TXT)') }}
            </NcButton>
        </p>
    </div>
</template>

<script setup>
import { computed, nextTick, reactive, ref, shallowRef, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { platformName } from '../utils/platform.js'
import { KEEP_MS } from '../utils/journal.js'
import { shortDayOf, shortMomentOf } from '../utils/moment.js'
import { generateUrl } from '@nextcloud/router'
import { NcButton } from '@nextcloud/vue'
import AccountGroupIcon from 'vue-material-design-icons/AccountGroupOutline.vue'
import CaptionIcon from 'vue-material-design-icons/ClosedCaptionOutline.vue'
import TextIcon from 'vue-material-design-icons/FileDocumentOutline.vue'
import UploadIcon from 'vue-material-design-icons/FileUploadOutline.vue'
import InfoIcon from 'vue-material-design-icons/InformationOutline.vue'
import MicrophoneIcon from 'vue-material-design-icons/MicrophoneOutline.vue'
import { Purpose, purposeLabel } from '../utils/purposes.js'
import { canShareSound, computerSoundOn, isGoogleChrome } from '../utils/computerSound.js'
import { findObstacle, refusesServer } from '../utils/engineObstacle.js'
import { isAdmin, packText } from '../utils/engineProblem.js'
import { focusOn } from '../utils/focus.js'
import { pack } from '../utils/languagePack.js'
import { LANGUAGE_CODES, languageName } from '../utils/languages.js'
import { readStartChoice, rememberStartChoice, soundToKeep } from '../utils/startChoice.js'
import { isTextFile } from '../utils/subtitles.js'

const props = defineProps({
    /** Only with a service that turns recordings into text */
    canImport: { type: Boolean, default: false },
    /** Such a service also gets the sound of live recordings. It may be anywhere. */
    improves: { type: Boolean, default: false },
    /** What a shortcut has asked for: { purpose }. A new object each time, also for the same purpose. */
    chosen: { type: Object, default: null },
    /** Recordings that still wait on this device: { id, beganAt, isLocked }, see useUnsent() */
    /** Opened without a connection: whose page this is. Somebody else may sit there, and nobody can tell. */
    owner: { type: String, default: '' },
    /** … because the server is away, and not the connection */
    isGateway: { type: Boolean, default: false },
    unsent: { type: Array, default: () => [] },
})
const emit = defineEmits(['start', 'import', 'read'])

function drop(event) {
    const files = [...event.dataTransfer?.files ?? []]
    if (files.length) emit('import', { isText: files.some(isTextFile), files })
}

const canShareTab = canShareSound()

/** Where the browser can share the sound of the whole computer */
const computer = ref(null)
computerSoundOn().then((system) => { computer.value = system })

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
        text: t('scribe', 'Large text for people who are hard of hearing. Nothing is saved until you choose “Keep text”.'),
    },
])

/** It says when, so that somebody knows which one is meant. Whoever has several only wants to know that none is lost. */
const WARN_MS = 3 * 24 * 3600_000
const unsentText = computed(() => {
    const [{ beganAt }] = props.unsent
    const time = shortMomentOf(new Date(beganAt))
    const isLocked = props.unsent.some(entry => entry.isLocked)
    const day = shortDayOf(new Date(beganAt + KEEP_MS))
    return [
        // More cannot be done here: the secret of the server is another one than before
        isLocked ? t('scribe', 'Your recording of {time} is kept on this device, but {platform} cannot open it at the moment. Please ask your administration.', { time: shortMomentOf(new Date(props.unsent.find(entry => entry.isLocked).beganAt)), platform: platformName() }, undefined, { escape: false, sanitize: false })
            : props.unsent.length === 1 ? t('scribe', 'Your recording of {time} is kept on this device. Scribe stores it as soon as there is a connection.', { time })
            : t('scribe', '{count} recordings are kept on this device. Scribe stores them as soon as there is a connection.', { count: props.unsent.length }),
        (isLocked || Date.now() - beganAt > KEEP_MS - WARN_MS) && t('scribe', 'What cannot be stored is deleted from this device after {day}.', { day }),
    ].filter(Boolean).join(' ')
})

const cardsElement = ref(null)
watch(() => props.chosen, async (chosen) => {
    if (!chosen) return
    await nextTick()
    focusOn(cardsElement.value?.querySelector(`[data-purpose="${chosen.purpose}"]`))
}, { immediate: true })

const languages = LANGUAGE_CODES
    .map(code => ({ code, name: languageName(code) }))
    .sort((a, b) => a.name.localeCompare(b.name))

const choice = reactive(readStartChoice())
if (!canShareTab) choice.source = 'microphone'
watch(choice, () => rememberStartChoice(choice))

/** Somebody did not want to wait for the language pack, and the browser goes on loading it */
const isPackAwaited = pack.value?.isAwaited === true

/**
 * Why nothing can recognize the sound of a tab, and whether the microphone works. Asked right away and not only when somebody
 * chooses a tab, so that it is known by then.
 */
const problems = shallowRef({ tab: null, microphone: null })
let latest = 0
async function lookForObstacles() {
    const own = ++latest
    const [tab, microphone] = await Promise.all(['tab', 'microphone'].map(source => findObstacle({ source, language: choice.language })))
    if (own === latest) problems.value = { tab, microphone }
}
if (canShareTab) watch(() => choice.language, lookForObstacles, { immediate: true })
/** A recording without any text needs no speech recognition. But a dictation and reading along always have one, whatever is chosen. */
const needsText = ref(false)
watch(choice, () => { needsText.value = false })
const obstacle = computed(() => choice.source !== 'microphone' && (choice.keep !== 'audio' || needsText.value) ? problems.value.tab : null)

const obstacleText = computed(() => {
    const reason = obstacle.value === 'no-server' ? t('scribe', 'You only allow a server for speech recognition, but there is none.')
        : refusesServer() ? t('scribe', 'For a tab or a video call, this device needs the speech recognition Whisper, or you allow the server.')
        : isAdmin() ? t('scribe', 'In this browser, a tab or a video call needs the speech recognition Whisper, and you have not loaded it yet.')
        : t('scribe', 'In this browser, a tab or a video call needs the speech recognition Whisper, and your administration has to load it first.')
    if (problems.value.microphone) return reason
    return `${reason} ${choice.source === 'both' ? t('scribe', 'Until then, Scribe only hears your microphone.') : t('scribe', 'Until then, choose the microphone.')}`
})
const obstacleLink = computed(() => {
    if (obstacle.value === 'no-server' || refusesServer()) return { url: generateUrl('/settings/user/scribe'), label: t('scribe', 'Open your settings') }
    return isAdmin() ? { url: generateUrl('/settings/admin/scribe'), label: t('scribe', 'Open the administration settings') } : null
})

const obstacleHint = ref(null)
let isLooking = false
async function start(purpose) {
    if (isLooking) return
    const keep = soundToKeep(purpose, choice.keep)
    const options = { purpose, ...choice, keep }
    if (choice.source !== 'microphone' && keep !== 'audio' && problems.value.tab) {
        const wasSaid = !!obstacle.value
        // Somebody may have loaded Whisper meanwhile
        isLooking = true
        await lookForObstacles().finally(() => { isLooking = false })
        if (problems.value.tab) {
            // The browser would ask what to share, in front of all others in the meeting, and then nothing would work
            const goesOn = options.source === 'both' && !problems.value.microphone
            if (!goesOn || !wasSaid) {
                needsText.value = true
                await nextTick()
                focusOn(obstacleHint.value)
                // In a small window it stands further down. With the mouse, focusOn() does not scroll, and the click would seem to do nothing.
                return obstacleHint.value?.scrollIntoView?.({ block: 'nearest' })
            }
            Object.assign(options, { source: 'microphone', lacksCall: true })
        }
    }
    emit('start', options)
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
.start__pack {
    display: flex;
    align-items: start;
    gap: 8px;
    min-height: 3em;
}
.start__privacy + .start__pack {
    margin-top: 8px;
}
/* As high as the first line beside it */
.start__pack :deep(.material-design-icon) {
    align-self: start;
    height: 1.5em;
    min-height: 0;
}
.start__sharing {
    display: grid;
    margin-top: 12px; /* room for the frame of the focus */
}
.start__sharing > * {
    grid-area: 1 / 1;
}
.start__hint--away {
    visibility: hidden;
}
.start__reason {
    display: flex;
    gap: 8px;
    border-radius: var(--border-radius-element, 8px);
}
.start__reason:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: 4px;
}
.start__reason a {
    text-decoration: underline;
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
.start .start__cards .card:is(:hover, :focus, :active) {
    border-color: var(--color-primary-element);
    background: var(--color-primary-element-light);
    color: var(--color-primary-element-light-text);
}
.card:focus-visible {
    outline: 3px solid var(--color-main-text);
    outline-offset: 2px;
}
/* Also with the mouse, where the browser shows no focus */
.start__read {
    display: inline;
    min-height: 24px;
    margin: 0;
    padding: 0 4px;
    border: none;
    background: none;
    color: var(--color-main-text);
    font: inherit;
    font-weight: 600;
    text-decoration: underline;
}
.start__read:is(:hover, :focus, :active) {
    background: var(--color-background-hover);
    color: var(--color-main-text);
}
.start__read:focus-visible {
    outline: 2px solid var(--color-main-text);
}
.card--chosen {
    outline: 3px solid var(--color-main-text);
    outline-offset: 2px;
}
.card__begin {
    display: block;
    margin-top: 8px;
    font-weight: 600;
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
/* Nextcloud gives every button other colors while it has the focus. While it is pressed, with a rule so strong that all three
   cards turned white, or black in dark mode: therefore the long names. */
.start .start__cards .card--main:is(:hover, :focus, :active) {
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
.start__import--more {
    margin-top: 4px;
}
.start__options {
    /* Goes by the room beside the list of transcripts, not by the window */
    container-type: inline-size;
}
/* The label above its field: so all three have room in one line, in any language */
.start__fields {
    display: grid;
    grid-template-columns: repeat(3, auto);
    justify-content: start;
    gap: 8px 20px;
}
.start__fields label {
    display: grid;
    gap: 4px;
}
.start__fields select {
    width: 100%;
    margin: 0;
}
/* No room for three: one below the other, and all fields begin at the same place */
@container (max-width: 640px) {
    .start__fields {
        grid-template-columns: max-content minmax(0, 320px);
        align-items: center;
        gap: 8px 12px;
    }
    .start__fields label {
        display: contents;
    }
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
