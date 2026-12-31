<template>
    <NcButton v-if="count" variant="tertiary" data-held @click="$emit('open', $event)">
        <template #icon><DownIcon :size="20" /></template>
        {{ heldText(count) }}
    </NcButton>
</template>

<script setup>
import { NcButton } from '@nextcloud/vue'
import DownIcon from 'vue-material-design-icons/ChevronDown.vue'
import { heldText } from '../utils/fewNotes.js'

/** The notes of the AI that wait below the others, see holdNotes() */
defineProps({ count: { type: Number, required: true } })
defineEmits(['open'])
</script>
