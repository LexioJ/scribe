<template>
    <NcNoteCard type="warning" role="alert">
        {{ t('scribe', 'The transcript could not be saved completely. Maybe your storage is full. Open it once there is room again: then the rest is saved as well.') }}
    </NcNoteCard>
</template>

<script setup>
import { translate as t } from '@nextcloud/l10n'
import { NcNoteCard } from '@nextcloud/vue'

/** Nextcloud Text knows for weeks what it could not store, and stores it the next time somebody opens the document */
</script>
