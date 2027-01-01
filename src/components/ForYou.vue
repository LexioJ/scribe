<template>
    <span v-if="user && (userId ? userId === user.uid : person !== '' && person === user.displayName)" class="for-you">{{ t('scribe', 'for you') }}</span>
</template>

<script setup>
import { getCurrentUser } from '@nextcloud/auth'
import { translate as t } from '@nextcloud/l10n'

/** Whether a task belongs to whoever is looking at it */
defineProps({
    person: { type: String, default: '' },
    /** Two people may have the same name */
    userId: { type: String, default: null },
})
const user = getCurrentUser()
</script>

<style scoped>
.for-you {
    padding: 1px 6px;
    border-radius: var(--border-radius-pill, 100px);
    background: var(--color-primary-element-light);
    color: var(--color-primary-element-light-text);
    font-size: .85em;
    font-weight: 600;
    white-space: nowrap;
}
</style>
