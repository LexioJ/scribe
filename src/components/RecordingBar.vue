<template>
    <header class="bar" :class="{ 'bar--warns': warning && state === 'recording', 'bar--lacks': lacksCall, 'bar--loads': state === 'connecting' && hasLoadedPack }">
        <p class="bar__status" role="status">
            <CheckIcon v-if="isConfirming" :size="20" />
            <NcLoadingIcon v-else-if="isWaiting" :size="20" />
            <span v-else class="bar__dot" :class="{ 'bar__dot--live': state === 'recording' && !isDeaf && !hasNoSound }" aria-hidden="true" />
            <!-- For whoever does not hear, in its place. A screen reader would say it all the time. -->
            <span :class="{ 'hidden-visually': hearingText }">{{ statusText }}</span>
            <span v-if="hearingText" aria-hidden="true">{{ hearingText }}</span>
        </p>
        <span v-if="state === 'recording' || state === 'paused'" class="bar__time">
            {{ time }}
            <!-- All the time, also beside a warning -->
            <strong v-if="lacksCall" class="bar__lacks">{{ t('scribe', 'Video call missing') }}</strong>
        </span>
        <MicMeter v-if="meter && (state === 'recording' || state === 'paused')" :class="{ 'bar__meter--away': lostMicrophone }" :meter="meter" />
        <!-- In the free part of the bar. Below it, everything moved down, away from under the mouse. -->
        <p v-if="state !== 'connecting'" class="bar__warning" :class="{ 'bar__warning--shown': warning }" role="status">
            <template v-if="warning">
                <AlertIcon :size="20" />
                <span><strong>{{ warning[0] }}</strong> <span class="bar__reason">{{ warning[1] }}</span> <span v-if="warning[2]" class="bar__more">{{ warning[2] }}</span></span>
            </template>
        </p>
        <!-- The browser may need a minute for its language pack, and nobody knows how long -->
        <div v-if="state === 'connecting' && !['idle', 'ready'].includes(step)" class="bar__actions">
            <!-- In front, so that "Cancel" stays where it is -->
            <NcButton v-if="isConfirming" ref="startButton" variant="primary" @click="$emit('start-now')">{{ t('scribe', 'Start recording') }}</NcButton>
            <NcButton v-else-if="other" variant="secondary" @click="$emit('use-other')">{{ other === Provider.TRANSFORMERS ? t('scribe', 'Start right away with Whisper') : t('scribe', 'Start right away with the server') }}</NcButton>
            <NcButton variant="tertiary" @click="$emit('cancel')">{{ t('scribe', 'Cancel') }}</NcButton>
        </div>
        <div v-if="state === 'recording' || state === 'paused'" class="bar__actions">
            <!-- In front, so that "Pause" and "Finish" stay where they are -->
            <NcButton v-if="isSignedOut" variant="secondary" :href="generateUrl('/login')" target="_blank">{{ t('scribe', 'Sign in') }}<span class="hidden-visually"> {{ t('scribe', '(new tab)') }}</span></NcButton>
            <AiSign v-if="hasAiOn" @off="$emit('ai-off')" />
            <NcButton v-if="state === 'recording' && !isDeaf" variant="secondary" @click="$emit('pause')">
                <template #icon><PauseIcon :size="20" /></template>
                {{ t('scribe', 'Pause') }}
            </NcButton>
            <NcButton v-else-if="!isDeaf" variant="primary" @click="$emit('resume')">
                <template #icon><PlayIcon :size="20" /></template>
                {{ t('scribe', 'Continue') }}
            </NcButton>
            <NcButton variant="error" @click="$emit('stop')">
                <template #icon><StopIcon :size="20" /></template>
                {{ t('scribe', 'Finish') }}
            </NcButton>
        </div>
    </header>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { NcButton, NcLoadingIcon } from '@nextcloud/vue'
import AlertIcon from 'vue-material-design-icons/AlertOutline.vue'
import CheckIcon from 'vue-material-design-icons/Check.vue'
import PauseIcon from 'vue-material-design-icons/Pause.vue'
import PlayIcon from 'vue-material-design-icons/Play.vue'
import StopIcon from 'vue-material-design-icons/Stop.vue'
import AiSign from './AiSign.vue'
import MicMeter from './MicMeter.vue'
import { Provider } from '../utils/engineChoice.js'
import { packQuestion } from '../utils/engineProblem.js'
import { whySignedOut } from '../utils/savedText.js'
import { focusOn, isNowhere } from '../utils/focus.js'
import { platformName } from '../utils/platform.js'

const props = defineProps({
    state: { type: String, required: true },
    step: { type: String, default: 'idle' },
    /** What is ready while the language pack is still loading */
    other: { type: String, default: null },
    time: { type: String, default: '' },
    isTooQuiet: { type: Boolean, default: false },
    /** See useMicMeter(), null if there is no microphone */
    meter: { type: Object, default: null },
    /** 'soon' | 'quiet' | null, see useHearing() */
    hearing: { type: String, default: null },
    isServerAway: { type: Boolean, default: false },
    /** See useSignedOut(). The name is that of whoever records. */
    isSignedOut: { type: Boolean, default: false },
    isSomebodyElse: { type: Boolean, default: false },
    userName: { type: String, default: '' },
    /** Nothing can be sent at the moment, see useConnection() */
    isOffline: { type: Boolean, default: false },
    /** … because the server is away, and not the connection */
    isGateway: { type: Boolean, default: false },
    /** Whatever was said is kept in the browser until it is stored */
    isKept: { type: Boolean, default: false },
    /** The computer is too slow for the recognition in the browser at the moment */
    isOverloaded: { type: Boolean, default: false },
    /** Nothing recognizes speech any more, and what there will be all the same: 'text' | 'sound' | null */
    hasStopped: { type: Boolean, default: false },
    goesOnWith: { type: String, default: null },
    /** Only the microphone is recorded, although the video call was wanted as well */
    lacksCall: { type: Boolean, default: false },
    /** The microphone went away: null | { isForbidden: it was taken away in the browser, hearsCall: the video call is still recorded } */
    lostMicrophone: { type: Object, default: null },
    /** Sharing has ended: null | { hearsMicrophone: the microphone is still recorded } */
    lostShare: { type: Object, default: null },
    /** Nothing arrives at the moment, although the microphone is there */
    hasNoSound: { type: Boolean, default: false },
    /** A dictation, so more can be dictated after the end */
    canGoOn: { type: Boolean, default: false },
    /** The AI gets the text, for suggestions */
    hasAiOn: { type: Boolean, default: false },
    /** The document did not open */
    hasOnlyText: { type: Boolean, default: false },
})
defineEmits(['ai-off', 'cancel', 'pause', 'resume', 'start-now', 'stop', 'use-other'])

const hearingText = computed(() => props.state === 'recording' && props.hearing
    ? { quiet: t('scribe', 'It is quiet right now'), soon: t('scribe', 'The text is coming …') }[props.hearing]
    : '')
const whyOffline = () => props.isGateway
    ? t('scribe', '{platform} cannot be reached at the moment.', { platform: platformName() }, undefined, { escape: false, sanitize: false })
    : t('scribe', 'There is no connection at the moment.')
/**
 * The first part is what stands out, and all that many people read. So it says what happens to their words, and the reason comes
 * behind it: with "The server does not answer" in front, somebody did not dare to finish. Only where they have to do something
 * themselves the reason comes first. The rest goes where there is little room, but a screen reader reads all of it.
 */
const warning = computed(() => {
    // Waiting for the last words can take half a minute then
    if (props.state === 'finishing' && props.isSignedOut) return [t('scribe', 'Leave this page open until everything is stored.'), whySignedOut(props)]
    if (props.state === 'finishing' && props.isOffline) return [t('scribe', 'Leave this page open until everything is stored.'), whyOffline()]
    if (props.state === 'finishing') return props.isServerAway ? [t('scribe', 'Scribe waits a little longer for the last words.'), t('scribe', 'The server does not answer at the moment.')] : null
    if (props.lostShare && (!props.lostShare.hearsMicrophone || !props.lostMicrophone)) {
        return props.lostShare.hearsMicrophone
            ? [t('scribe', 'Only your microphone is still recorded.'), t('scribe', 'Sharing has ended.'), t('scribe', 'To hear the others again, finish and start a new recording.')]
            : [t('scribe', 'Scribe hears nothing more.'), t('scribe', 'Sharing has ended.'), t('scribe', 'Finish the recording. To go on, start a new one and share again.')]
    }
    if (props.lostMicrophone) {
        const { isForbidden, hearsCall } = props.lostMicrophone
        return [
            isForbidden ? t('scribe', 'Scribe may not use the microphone any more.') : t('scribe', 'The microphone is gone.'),
            hearsCall ? t('scribe', 'Only the video call is still recorded.') : t('scribe', 'Finish the recording, everything until now is kept.'),
            isForbidden ? t('scribe', 'To be heard again, allow the microphone via the icon next to the address bar and start a new recording.')
                : props.canGoOn ? t('scribe', 'Connect it again, then you can continue dictating.') : t('scribe', 'Connect it again, then you can start a new recording.'),
        ]
    }
    if (props.hasNoSound) return [t('scribe', 'No sound arrives at the moment.'), t('scribe', 'Scribe tries to get it back.'), t('scribe', 'Everything until now is kept. If this stays, finish and start a new recording.')]
    if (props.hasStopped) {
        return {
            text: [t('scribe', 'The recording goes on, the text comes after the end.'), t('scribe', 'Speech recognition has stopped.')],
            sound: [t('scribe', 'The recording goes on, but only with sound.'), t('scribe', 'Speech recognition has stopped.'), t('scribe', 'The text so far is kept.')],
        }[props.goesOnWith] ?? [t('scribe', 'Nothing is written down any more.'), t('scribe', 'Finish the recording, the text so far is kept.'), t('scribe', 'Speech recognition has stopped.')]
    }
    const goesOn = props.isKept ? t('scribe', 'The recording goes on, everything is kept on this device.') : t('scribe', 'The recording goes on, leave this page open.')
    if (props.isSignedOut) return [goesOn, whySignedOut(props), t('scribe', 'Then everything is stored.')]
    if (props.isOffline) {
        return [
            goesOn,
            whyOffline(),
            props.isGateway ? t('scribe', 'Everything is stored as soon as that works again.') : t('scribe', 'Everything is stored as soon as it is back.'),
        ]
    }
    if (props.isServerAway) return [t('scribe', 'The recording goes on, the text may come later.'), t('scribe', 'The server does not answer at the moment.'), t('scribe', 'If it comes back, it catches up. If something else takes over, this part is missing in the live text.')]
    if (props.isTooQuiet) {
        return props.meter
            ? [t('scribe', 'I can hardly hear you.'), t('scribe', 'Move closer to the microphone or check which one is selected.')]
            // The sound of a tab or the computer, without a microphone
            : [t('scribe', 'There is hardly any sound.'), t('scribe', 'Check whether the meeting can be heard on this computer.')]
    }
    if (props.isOverloaded) return [t('scribe', 'Some words may be missing.'), t('scribe', 'This computer is very busy at the moment.'), t('scribe', 'If this stays, close other programs.')]
    return props.hasOnlyText ? [t('scribe', 'The text is collected here and saved at the end.'), t('scribe', 'The document with the transcript does not open.'), t('scribe', 'After the end you can reload the page.')] : null
})
/** It took so long that somebody has to press a button again */
const isConfirming = computed(() => props.state === 'connecting' && props.step === 'confirm')
/** Then the bar keeps its height, so that "Cancel" stays under the mouse */
const hasLoadedPack = ref(false)
watch(() => props.step, (step) => { hasLoadedPack.value = step.startsWith('language-pack') || (step === 'confirm' && hasLoadedPack.value) }, { immediate: true })
const startButton = ref(null)
watch(isConfirming, (is) => {
    const button = is && startButton.value?.$el
    if (button && isNowhere(button)) focusOn(button)
}, { flush: 'post' })
/** Nothing is heard any more */
const isDeaf = computed(() => props.lostMicrophone?.hearsCall === false || props.lostShare?.hearsMicrophone === false)
const isWaiting = computed(() => props.state === 'connecting' || props.state === 'finishing')

const statusText = computed(() => {
    if (isDeaf.value && props.state !== 'finishing' || props.hasNoSound && props.state === 'recording') return t('scribe', 'Not listening')
    if (props.state === 'recording') return t('scribe', 'Listening')
    if (props.state === 'paused') return t('scribe', 'Paused')
    if (props.state === 'finishing') return t('scribe', 'Writing down the last words …')
    // Also after a long time: the question may still be open
    const question = props.step.startsWith('language-pack') && packQuestion()
    if (question) return question
    return {
        'language-pack': t('scribe', 'Downloading the language pack. This happens only once.'),
        'language-pack-slow': t('scribe', 'The language pack is still on its way, 100 to 150 MB. This happens only once.'),
        'language-pack-long': t('scribe', 'The language pack is still loading. With a slow connection this can take half an hour. It goes on loading if you cancel.'),
        confirm: t('scribe', 'Speech recognition is ready'),
        model: t('scribe', 'Loading speech recognition. The first time can take a minute.'),
        microphone: t('scribe', 'Please allow the microphone in your browser.'),
    }[props.step] ?? t('scribe', 'Getting ready …')
})
</script>

<style scoped>
.bar {
    container-type: inline-size;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 16px;
    /* leaves room for the navigation toggle */
    padding: 10px 20px 10px 56px;
    border-bottom: 1px solid var(--color-border);
}
.bar__status {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 0;
    min-height: 44px;
    font-weight: 600;
}
.bar--loads .bar__status {
    flex: 1 1 260px;
}
.bar--loads .bar__status > :first-child {
    flex: none;
}
.bar__dot {
    position: relative;
    flex: none;
    width: 14px;
    height: 14px;
    margin-inline: 4px; /* for the ring */
    border-radius: 50%;
    background: var(--color-text-maxcontrast);
}
/* --color-error is a pale background in current versions of Nextcloud, hardly to be seen */
.bar__dot--live {
    background: var(--color-element-error, #d91812);
}
.bar__dot--live::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: 50%;
    background: inherit;
    animation: pulse 1.6s ease-out infinite;
}
.bar__time {
    font-variant-numeric: tabular-nums;
    color: var(--color-text-maxcontrast);
}
/* Its place stays */
.bar__meter--away {
    visibility: hidden;
}
.bar__lacks {
    display: inline-block;
    margin-inline-start: 8px;
    color: var(--color-main-text);
}
.bar__actions {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-inline-start: auto;
}
/* The frame around the sign of the AI: no line of text, which would be higher than the buttons */
.bar__actions > :deep(.v-popper) {
    display: flex;
}
/* Never higher than the buttons, so that the bar keeps its height */
.bar__warning {
    display: flex;
    flex: 1 1 0;
    align-items: center;
    gap: 8px;
    min-width: 0;
    max-height: 44px;
    margin: 0;
    line-height: 1.3;
}
.bar__warning > :first-child {
    flex: none;
    color: var(--color-element-warning, var(--color-warning-text));
}
/* What is too long loses its end, never its beginning: the bold part says what becomes of people's words. A screen reader reads all of it. */
.bar__warning > :last-child {
    display: -webkit-box;
    overflow: hidden;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
}
/*
 * Not enough room for all of it: the warning says more than "Listening" and the sound level. A screen reader still says both.
 * Only during the recording, where the red sign and the time go on. In every other state people have to read what is going on.
 */
@container (max-width: 1100px) {
    .bar--warns :deep(.ai-sign__long) {
        display: none;
    }
    .bar--warns :deep(.ai-sign__short) {
        display: inline;
    }
    .bar--warns .bar__status > span:not(.bar__dot),
    .bar--warns :deep(.meter) {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
    }
    .bar__warning {
        gap: 6px;
        font-size: 13px;
        line-height: 1.12;
    }
    .bar__warning > :last-child {
        -webkit-line-clamp: 3;
    }
}
@container (max-width: 720px) {
    /* As narrow as it can be below the time: a warning needs the room beside it */
    .bar__time:has(.bar__lacks) {
        line-height: 1.15;
    }
    .bar__lacks {
        display: block;
        width: min-content;
        margin: 0;
        font-size: 12px;
        line-height: 1.1;
    }
    /* The text gets longer after a while. It has its room from the beginning, so that "Cancel" stays under the mouse. */
    .bar--loads .bar__status {
        min-height: 66px;
    }
    .bar--lacks .bar__reason,
    .bar__more {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
    }
}
@container (max-width: 380px) {
    .bar__reason {
        position: absolute;
        width: 1px;
        height: 1px;
        overflow: hidden;
        clip-path: inset(50%);
    }
    .bar__warning > :first-child:not(:last-child) {
        display: none;
    }
}
/* On a phone the buttons have a line of their own, and keep it */
@container (max-width: 560px) {
    .bar--loads .bar__status {
        min-height: 110px;
    }
    .bar:not(.bar--loads) > .bar__actions {
        flex: 1 0 100%;
        justify-content: flex-end;
    }
    .bar__warning--shown {
        flex-basis: calc(100% - 100px);
    }
    .bar--lacks .bar__warning--shown {
        flex-basis: calc(100% - 170px);
    }
}
/* Enlarged pages: the text needs the room */
@media (max-height: 500px) {
    .bar {
        padding-block: 2px;
    }
}
@keyframes pulse {
    from { transform: scale(1); opacity: .6; }
    70%, to { transform: scale(2.3); opacity: 0; }
}
/* A ring that stands still */
@media (prefers-reduced-motion: reduce) {
    .bar__dot--live::after { animation: none; transform: scale(1.6); opacity: .3; }
}
</style>
