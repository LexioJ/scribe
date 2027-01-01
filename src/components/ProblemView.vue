<template>
    <NcEmptyContent class="problem" :name="text.name" :description="text.description" role="alert">
        <template #icon><AlertIcon /></template>
        <template #action>
            <div class="problem__actions">
                <NcButton variant="primary" @click="$emit('retry')">{{ problem === 'share-failed' ? t('scribe', 'Share again') : t('scribe', 'Try again') }}</NcButton>
                <NcButton v-if="engine?.needsWhisper && isAdmin()" :href="generateUrl('/settings/admin/scribe')">{{ t('scribe', 'Open the administration settings') }}</NcButton>
                <NcButton variant="tertiary" @click="$emit('back')">{{ t('scribe', 'Back') }}</NcButton>
            </div>
        </template>
    </NcEmptyContent>
</template>

<script setup>
import { computed, ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { NcButton, NcEmptyContent } from '@nextcloud/vue'
import AlertIcon from 'vue-material-design-icons/AlertCircleOutline.vue'
import { computerSoundOn, isGoogleChrome } from '../utils/computerSound.js'
import { engineProblemText, isAdmin } from '../utils/engineProblem.js'
import { pack } from '../utils/languagePack.js'
import { microphoneProblemText } from '../utils/microphoneProblem.js'

const props = defineProps({ problem: { type: String, default: 'engine' } })
defineEmits(['retry', 'back'])

/** Where the browser can share the sound of the whole computer */
const computer = ref(null)
computerSoundOn().then((system) => { computer.value = system })

const withSystemAudio = () => [
    isGoogleChrome() ? t('scribe', 'Choose "Entire Screen" and turn on "Share with system audio".') : t('scribe', 'Share the whole screen, and switch on the sound of the computer there.'),
    computer.value === 'macOS' && t('scribe', 'If that is not possible, allow the browser to record the system audio in the settings of macOS, and start it again.'),
].filter(Boolean).join(' ')

/** Nothing can recognize speech here: why, and who can do something about it */
const engine = computed(() => {
    const state = props.problem === 'pack-late' ? pack.value?.state : null
    if (state === 'ready') return { name: t('scribe', 'The language pack is there. You can start now.'), description: '' }
    return engineProblemText(state === 'failed' ? 'no-pack' : props.problem)
})
const text = computed(() => engine.value ?? microphoneProblemText(props.problem) ?? ({
    // A screen without its sound. Elsewhere only a tab has any.
    ...(computer.value && { screen: { name: t('scribe', 'No sound was shared'), description: withSystemAudio() } }),
    // Whoever shares a window has the meeting in an app, and no tab to choose
    window: {
        name: t('scribe', 'The window was shared without sound'),
        description: computer.value
            ? withSystemAudio()
            : t('scribe', 'Is the meeting in an app on your computer, for example Teams? Then open it in the browser, or choose the microphone and let it listen to the loudspeakers.'),
    },
    share: {
        name: t('scribe', 'No sound was shared'),
        description: t('scribe', 'Choose a browser tab and turn on "Share with tab audio".'),
    },
    offline: {
        name: t('scribe', 'There is no connection'),
        description: t('scribe', 'Nothing was recorded, because the transcript could not be stored. Please try again as soon as the connection is back.'),
    },
    // Somebody has shared something, and the browser did not get at it: "Timeout starting video source" in Chrome 159
    'share-failed': {
        name: t('scribe', 'Sharing did not work'),
        description: t('scribe', 'That was the browser. Please share again, your choices are still there. If it does not work then either, load the page anew.'),
    },
    document: {
        name: t('scribe', 'The transcript could not be created'),
        description: t('scribe', 'Please check whether your storage is full and the Text app is enabled.'),
    },
}[props.problem === 'screen' && !computer.value ? 'share' : props.problem] ?? {
    name: t('scribe', 'Speech recognition is not available'),
    description: t('scribe', 'Please try again. If it keeps happening, ask your administration to check the Scribe settings.'),
}))
</script>

<style scoped>
.problem {
    min-height: 70vh;
}
.problem__actions {
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 8px;
}
</style>
