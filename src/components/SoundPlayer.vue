<template>
    <div class="player" :class="{ 'player--two': hasTwoLines }" role="group" :aria-label="t('scribe', 'Audio recording')">
        <NcButton ref="playButton" variant="primary" class="player__play" :aria-label="isOn ? t('scribe', 'Pause') : t('scribe', 'Play')" :title="isOn ? t('scribe', 'Pause') : t('scribe', 'Play')" :aria-keyshortcuts="keys ? 'Control+.' : undefined" @click="press">
            <template #icon>
                <NcLoadingIcon v-if="isSlow" :size="20" />
                <PauseIcon v-else-if="isOn" :size="20" />
                <PlayIcon v-else :size="20" />
            </template>
            <kbd v-if="keys" class="player__key" aria-hidden="true">{{ keys.play.join(' ') }}</kbd>
        </NcButton>
        <NcButton variant="tertiary" class="player__back" :aria-label="t('scribe', 'Back {seconds} seconds', { seconds: BACK_S })" :title="t('scribe', 'Back {seconds} seconds', { seconds: BACK_S })" :aria-keyshortcuts="keys ? 'Control+,' : undefined" @click="skip(-BACK_S)">
            <template #icon><BackIcon :size="20" /></template>
            {{ t('scribe', '{seconds} sec', { seconds: BACK_S }) }}<kbd v-if="keys" class="player__key" aria-hidden="true">{{ keys.back.join(' ') }}</kbd>
        </NcButton>
        <span class="player__time">{{ formatTimestamp(Math.floor(position)) }} <small v-if="length">/ {{ formatTimestamp(Math.floor(length)) }}</small></span>
        <!-- Its text only changes when somebody does something: otherwise a screen reader would speak over the sound -->
        <span ref="track" class="player__track" :style="{ marginInlineStart: indent ? `${indent}px` : null }"><input
            class="player__place"
            type="range"
            min="0"
            :max="Math.max(1, scale || length)"
            step="any"
            :value="position"
            :disabled="!length"
            :aria-label="t('scribe', 'Place in the audio recording')"
            :aria-valuetext="told"
            @focus="tell"
            @input="onSlide"
            @keydown="onKey"><span v-if="loadedShare !== null" class="player__loads">{{ t('scribe', 'This recording is loaded once as a whole …') }} <span aria-hidden="true">{{ Math.floor(loadedShare * 100) }} %</span></span></span>
        <select v-if="sounds.length > 1" class="player__choice" :value="index" :aria-label="t('scribe', 'Which part')" @change="playback.chooseSound(Number($event.target.value))">
            <option v-for="(sound, i) in sounds" :key="sound.fileId" :value="i">{{ t('scribe', 'Part {current} of {total}', { current: i + 1, total: sounds.length }) }}</option>
        </select>
        <select class="player__choice" :value="rate" :aria-label="t('scribe', 'Speed')" :title="t('scribe', 'Speed')" @change="playback.setRate(Number($event.target.value))">
            <option v-for="value in RATES" :key="value" :value="value">{{ value.toLocaleString(language) }}×</option>
        </select>
        <!-- Once, when somebody begins to write. It lies over what stands below, so that nothing moves away from under the mouse. -->
        <div class="player__below" role="status">
            <div v-if="keys && isTipShown" class="player__tip" ref="tipBox">
                <span><template v-for="(part, i) in tip" :key="i"><template v-if="typeof part === 'string'">{{ part }}</template><template v-else><kbd v-for="key in part" :key="key"><template v-if="SPOKEN[key]"><span aria-hidden="true">{{ key }}</span><span class="hidden-visually">{{ SPOKEN[key] }}</span></template><template v-else>{{ key }}</template></kbd></template></template></span>
                <NcButton variant="tertiary" @mousedown.prevent @click="gotTip">{{ t('scribe', 'Got it') }}</NcButton>
            </div>
        </div>
        <!-- Always there: a screen reader only says what changes in it -->
        <p class="player__problem" role="status">{{ message }}</p>
        <span class="hidden-visually" role="status">{{ loadedShare === null ? '' : t('scribe', 'This recording is loaded once as a whole …') }}</span>
    </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcLoadingIcon } from '@nextcloud/vue'
import PauseIcon from 'vue-material-design-icons/Pause.vue'
import PlayIcon from 'vue-material-design-icons/Play.vue'
import BackIcon from 'vue-material-design-icons/Replay.vue'
import { BACK_S } from '../composables/usePlayback.js'
import { formatTimestamp } from '../utils/transcriptDocument.js'

const props = defineProps({
    /** See usePlayback() */
    playback: { type: Object, required: true },
    /** Who is heard right now, '' if nobody knows */
    speaker: { type: String, default: '' },
    /** As long as the file is not loaded: where the text ends */
    expectedSeconds: { type: Number, default: 0 },
    title: { type: String, default: '' },
    /** Names of the two keys, see soundKeyNames(). null: switched off in Nextcloud, or a phone. */
    keys: { type: Object, default: null },
    isTipShown: { type: Boolean, default: false },
    /** Seconds of the timeline below: its line stands exactly below the handle. 0: there is none */
    scale: { type: Number, default: 0 },
    /** So much later the slider begins, because the names in the timeline need more room */
    indent: { type: Number, default: 0 },
    /** The slider has a line of its own, and the bars below it have all the room */
    hasTwoLines: { type: Boolean, default: false },
})
/** Somebody has chosen a place, and the text follows from there */
const emit = defineEmits(['moved', 'got-tip'])

/** One sentence for the translators, with the keys in it wherever their language wants them */
const tip = computed(() => t('scribe', 'While you write: {play} plays and stops, {back} goes back {seconds} seconds.', { play: '\u0001', back: '\u0002', seconds: BACK_S }, undefined, { escape: false, sanitize: false })
    .split(/([\u0001\u0002])/).map(part => ({ '\u0001': props.keys.play, '\u0002': props.keys.back })[part] ?? part))
/** Many screen readers leave out a character like this */
const SPOKEN = { '.': t('scribe', 'full stop'), ',': t('scribe', 'comma') }
const tipBox = ref(null)
const playButton = ref(null)
const track = ref(null)
defineExpose({ track })
/** Without a mouse the focus was on "Got it", and would be gone with it */
function gotTip() {
    if (tipBox.value?.contains(document.activeElement)) playButton.value?.$el.focus()
    emit('got-tip')
}
const STEPS = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5, PageUp: 60, PageDown: -60 }
const RATES = [.75, 1, 1.25, 1.5, 2]
/** Most of the time it plays at once, and a sign for waiting would only flicker */
const SLOW_MS = 250
const language = document.documentElement.lang || undefined

const { sounds, index, position, seconds, rate, isPlaying, isLoading, problem, loadedShare } = props.playback
const length = computed(() => seconds.value ?? props.expectedSeconds)
const isOn = computed(() => isPlaying.value || isLoading.value)
const isSlow = ref(false)
let timer = null
watch(isLoading, (is) => {
    clearTimeout(timer)
    isSlow.value = false
    if (is) timer = setTimeout(() => { isSlow.value = true }, SLOW_MS)
})

const message = computed(() => ({
    recording: t('scribe', 'Scribe is recording in another window. The loudspeaker would be recorded as well, so nothing plays now.'),
    gone: t('scribe', 'The audio recording cannot be found any more. It may have been deleted or moved.'),
    unplayable: t('scribe', 'This browser cannot play the audio recording. You find it in Files.'),
}[problem.value] ?? ''))

const told = ref('')
function tell() {
    const at = Math.floor(position.value)
    const time = t('scribe', '{minutes} minutes {seconds} seconds', { minutes: Math.floor(at / 60), seconds: at % 60 })
    told.value = [time, props.speaker].filter(Boolean).join(', ')
}
watch(isPlaying, tell, { immediate: true })

function press() {
    props.playback.toggle()
    emit('moved')
}
function go(to) {
    props.playback.seek(Math.max(0, Math.min(to, length.value || Infinity)))
    emit('moved')
    tell()
}
function onSlide({ target }) {
    go(Number(target.value))
    // The sound may end before the text does, and the handle goes back to where it is
    target.value = position.value
}
function skip(by) {
    // Not beyond the end of the text, as long as nobody knows that of the sound
    props.playback.skip(Math.min(by, Math.max(0, (length.value || Infinity) - position.value)))
    emit('moved')
    tell()
}
/** One second at a time leads nowhere in an hour */
function onKey(event) {
    const step = STEPS[event.key]
    if (!step || event.ctrlKey || event.metaKey || event.altKey) return
    event.preventDefault()
    const isRightToLeft = ['ArrowLeft', 'ArrowRight'].includes(event.key) && getComputedStyle(event.target).direction === 'rtl'
    skip(isRightToLeft ? -step : step)
}

// The keys of the keyboard and of headphones, also while somebody writes in the text. The two of Scribe are in useSoundKeys().
const media = navigator.mediaSession
const ACTIONS = { play: () => props.playback.resume(), pause: () => props.playback.stop(), stop: () => props.playback.stop(), previoustrack: () => skip(-BACK_S), seekbackward: () => skip(-BACK_S), seekforward: () => skip(BACK_S) }
function listen(is) {
    for (const [name, act] of Object.entries(ACTIONS)) {
        try {
            media?.setActionHandler(name, is ? act : null)
        } catch { /* not every browser knows all of them */ }
    }
}
watch(() => props.title, (title) => { if (media && window.MediaMetadata) media.metadata = new MediaMetadata({ title, artist: 'Scribe' }) }, { immediate: true })
onMounted(() => listen(true))
onBeforeUnmount(() => {
    listen(false)
    if (media) media.metadata = null
    clearTimeout(timer)
})
</script>

<style scoped>
.player {
    /* On an enlarged page everything scrolls, and whoever listens still has to be able to stop it */
    position: sticky;
    inset-block-start: 0;
    z-index: 2;
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 8px;
    padding: 4px 24px 4px 56px;
    border-bottom: 1px solid var(--color-border);
    background: var(--color-main-background);
}
/* The same small signs as on the four buttons for the overview */
.player__key {
    margin-inline-start: 6px;
}
.player__key,
.player .player__tip kbd {
    padding: 0 4px;
    border: 1px solid currentcolor;
    border-radius: 4px;
    background: none;
    box-shadow: none;
    color: inherit;
    font-family: inherit;
    font-size: 11px;
    font-weight: normal;
    line-height: 15px;
    white-space: nowrap;
}
.player__below {
    position: absolute;
    inset: 100% 0 auto;
}
.player__tip {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 8px;
    padding: 2px 16px 2px 56px;
    border-bottom: 1px solid var(--color-border);
    background: var(--color-primary-element-light);
    color: var(--color-primary-element-light-text);
}
.player .player__tip kbd {
    display: inline-block;
    min-width: 0;
    height: auto;
    font-size: 12px;
}
.player__tip kbd + kbd {
    margin-inline-start: 2px;
}
.player__time {
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
}
.player__time small {
    color: var(--color-text-maxcontrast);
    font-size: inherit;
}
.player__track {
    position: relative;
    flex: 1 1 120px;
    display: flex;
    min-width: 80px;
}
/* In its place, so that nothing below moves */
.player__loads {
    position: absolute;
    inset: 0;
    overflow: hidden;
    background: var(--color-main-background);
    line-height: 24px;
    text-overflow: ellipsis;
    white-space: nowrap;
    pointer-events: none;
}
.player input.player__place {
    flex: 1;
    min-width: 0;
    height: 24px;
    min-height: 0;
    margin: 0;
    padding: 0;
    border: 0;
    accent-color: var(--color-primary-element);
}
.player input.player__place:focus-visible,
.player select:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: 2px;
}
.player__choice {
    flex: none;
    width: auto;
    margin: 0;
}
.player__problem {
    flex: 1 0 100%;
    margin: 0;
}
.player__problem:empty {
    position: absolute;
}
@media (min-width: 521px) {
    /* So wide that it does not fit behind the time. With the speed behind it, as on a phone: the keys go in the order one sees. */
    .player--two .player__track {
        order: 1;
        flex: 1 1 60%;
    }
    .player--two .player__choice {
        order: 1;
    }
    .player--two .player__time {
        flex: 1;
    }
    .player--two .player__problem {
        order: 2;
    }
}
@media (max-width: 520px) {
    /* The button for the list of transcripts stays at the beginning, and lay over "Play" as soon as somebody had scrolled */
    .player {
        padding-inline-end: 12px;
    }
    /* Both beside each other in the second line */
    .player__track {
        order: 1;
        flex-basis: 200px;
    }
    .player__choice {
        order: 1;
    }
    .player__time {
        flex: 1;
    }
    /* The speed had to go into a third line. The hint and the window with all keys name them. */
    .player__key {
        display: none;
    }
    .player__problem {
        order: 2;
    }
}
</style>
