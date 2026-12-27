<template>
    <!-- Whoever has just posted it without a mouse is still here -->
    <span v-if="isInChat" class="in-chat" tabindex="-1" :class="{ 'in-chat--short': isShort }" :title="t('scribe', 'in the chat')">
        <PostedIcon class="in-chat__icon" :size="18" />
        <span :class="{ 'hidden-visually': isShort }">{{ t('scribe', 'in the chat') }}</span>
    </span>
    <!-- Not disabled while it is on its way: that would take the focus away -->
    <NcButton
        v-else
        :variant="variant"
        :aria-busy="isPosting"
        :aria-label="t('scribe', 'Post in the chat: {note}', { note: name }, undefined, plain)"
        :title="t('scribe', 'Post in the chat')"
        @click="$emit('post')">
        <template #icon>
            <NcLoadingIcon v-if="isPosting" :size="18" />
            <PostIcon v-else :size="18" />
        </template>
    </NcButton>
</template>

<script setup>
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcLoadingIcon } from '@nextcloud/vue'
import PostIcon from 'vue-material-design-icons/MessageArrowRightOutline.vue'
import PostedIcon from 'vue-material-design-icons/Check.vue'

/** At the end of a line: this document or note is in the chat, or can be posted there */
defineProps({
    name: { type: String, required: true },
    isInChat: { type: Boolean, default: false },
    /** Of the button */
    variant: { type: String, default: 'secondary' },
    /** Only the symbol, as large as the button: otherwise the lines below move when something was posted */
    isShort: { type: Boolean, default: false },
    /** Whoever posts it takes care that this happens only once */
    isPosting: { type: Boolean, default: false },
})
defineEmits(['post'])
const plain = { escape: false, sanitize: false }
</script>

<style scoped>
.in-chat {
    display: flex;
    flex: none;
    align-items: center;
    gap: 4px;
    color: var(--color-text-maxcontrast);
    font-size: .9em;
}
.in-chat:focus-visible {
    outline: 2px solid var(--color-main-text);
    border-radius: var(--border-radius-element, 8px);
}
.in-chat__icon {
    color: var(--color-element-success, var(--color-success));
}
.in-chat--short {
    justify-content: center;
    width: var(--default-clickable-area, 34px);
    height: var(--default-clickable-area, 34px);
}
</style>
