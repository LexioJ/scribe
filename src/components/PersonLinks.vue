<template>
    <!-- Its place is there from the beginning: what stands below must not move when the server answers -->
    <div class="links" :aria-busy="profile === null">
        <template v-if="profile">
            <a v-if="profile.chatUrl" :href="profile.chatUrl" target="_blank" rel="noopener noreferrer">
                <ChatIcon :size="20" />{{ t('scribe', 'Message in Talk') }}
            </a>
            <a v-if="profile.profileUrl" :href="profile.profileUrl" target="_blank" rel="noopener noreferrer">
                <ProfileIcon :size="20" />{{ t('scribe', 'View profile') }}
            </a>
            <p v-if="!profile.chatUrl && !profile.profileUrl" role="status">{{ nothingText }}</p>
        </template>
    </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import ProfileIcon from 'vue-material-design-icons/AccountOutline.vue'
import ChatIcon from 'vue-material-design-icons/MessageTextOutline.vue'
import { loadProfile } from '../utils/profile.js'

/** What can be done with an account, as far as this Nextcloud and this person allow it */
const props = defineProps({ userId: { type: String, required: true } })
const emit = defineEmits(['profile'])

/** See loadProfile(). null: the server has not answered yet */
const profile = shallowRef(null)
let isGone = false
onBeforeUnmount(() => { isGone = true })
onMounted(async () => {
    const found = await loadProfile(props.userId)
    if (isGone) return
    profile.value = found
    emit('profile', found)
})
const nothingText = computed(() => profile.value.isUnclear
    ? t('scribe', 'The server does not answer right now.')
    // They may have left, or this user may not see them: nobody can tell
    : t('scribe', 'There is nothing more to see about this account.'))
</script>

<style scoped>
.links {
    display: flex;
    flex-wrap: wrap;
    align-content: flex-start;
    gap: 4px;
    min-height: var(--default-clickable-area, 34px);
}
.links a {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    min-height: var(--default-clickable-area, 34px);
    padding: 0 10px;
    border-radius: var(--border-radius-element, 8px);
    color: var(--color-main-text);
    text-decoration: none;
}
.links a:is(:hover, :focus-visible) {
    background: var(--color-background-hover);
}
.links a:focus-visible {
    outline: 2px solid var(--color-main-text);
}
.links p {
    margin: 0;
    align-self: center;
    color: var(--color-text-maxcontrast);
}
</style>
