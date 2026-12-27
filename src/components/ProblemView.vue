<template>
    <NcEmptyContent class="problem" :name="text.name" :description="text.description" role="alert">
        <template #icon><AlertIcon /></template>
        <template #action>
            <NcButton variant="primary" @click="$emit('retry')">{{ t('scribe', 'Try again') }}</NcButton>
            <NcButton variant="tertiary" @click="$emit('back')">{{ t('scribe', 'Back') }}</NcButton>
        </template>
    </NcEmptyContent>
</template>

<script setup>
import { computed } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcEmptyContent } from '@nextcloud/vue'
import AlertIcon from 'vue-material-design-icons/AlertCircleOutline.vue'

const props = defineProps({ problem: { type: String, default: 'engine' } })
defineEmits(['retry', 'back'])

const text = computed(() => ({
    microphone: {
        name: t('scribe', 'Scribe may not use the microphone'),
        description: t('scribe', 'Allow the microphone via the icon next to the address bar and try again.'),
    },
    share: {
        name: t('scribe', 'No sound was shared'),
        description: t('scribe', 'Choose a browser tab and turn on "Share tab audio".'),
    },
    document: {
        name: t('scribe', 'The transcript could not be created'),
        description: t('scribe', 'Please check whether your storage is full and the Text app is enabled.'),
    },
}[props.problem] ?? {
    name: t('scribe', 'Speech recognition is not available'),
    description: t('scribe', 'Please try again. If it keeps happening, ask your administration to check the Scribe settings.'),
}))
</script>

<style scoped>
.problem {
    min-height: 70vh;
}
</style>
