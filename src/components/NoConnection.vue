<template>
    <!-- Always there: screen readers do not read what appears together with its text -->
    <p class="no-connection" :class="{ 'no-connection--keeps-room': keepsRoom }" role="status">{{ isUnreachable ? t('scribe', '{platform} cannot be reached at the moment. Scribe goes on trying by itself.', { platform: platformName() }, undefined, { escape: false, sanitize: false }) : '' }}</p>
</template>

<script setup>
import { translate as t } from '@nextcloud/l10n'
import { isUnreachable } from '../composables/useReachable.js'
import { platformName } from '../utils/platform.js'

defineProps({
    /** Its line is always there: otherwise a dialog grows, and the button below moves */
    keepsRoom: { type: Boolean, default: false },
})

/** For whoever waits for the AI. It comes and goes by itself, see isUnreachable. Put it where nothing moves because of it. */
</script>

<style scoped>
.no-connection {
    margin: 0;
}
/* It keeps a box of its own, otherwise a screen reader may take it for new when its text comes. But no gap for an empty line. */
.no-connection--keeps-room {
    min-height: 1lh;
}
.no-connection:empty:not(.no-connection--keeps-room) {
    position: absolute;
    width: 1px;
    height: 1px;
}
</style>
