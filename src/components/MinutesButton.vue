<template>
    <NcButton v-if="link" :href="link" target="_blank">
        {{ t('scribe', 'Create minutes') }}<span class="hidden-visually"> {{ t('scribe', '(new tab)') }}</span>
    </NcButton>
</template>

<script setup>
import { computed } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import { linkToMinutes } from '../utils/callDocuments.js'

/** Leads to the minutes of a call, as long as there are none */
const props = defineProps({
    /** One call as the server tells it, see CallDocumentsService::list() */
    transcript: { type: Object, required: true },
})
const link = computed(() => linkToMinutes(props.transcript))
</script>
