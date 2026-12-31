<template>
    <NcAppNavigation ref="navigation" :aria-label="t('scribe', 'Transcripts')">
        <template #search>
            <NcAppNavigationSearch v-model="query" :label="t('scribe', 'Search transcripts')" />
        </template>
        <NcAppNavigationNew :text="t('scribe', 'New recording')" :disabled="isLocked" variant="primary" @click="leaveTo('new')">
            <template #icon><PlusIcon :size="20" /></template>
        </NcAppNavigationNew>
        <template #list>
            <!-- The library catches the Tab key to jump to the "…" button of the entry. With a single action there is none, and the focus was stuck in the list. -->
            <NcAppNavigationItem
                v-for="file in shown"
                :key="file.fileId"
                :name="file.title"
                :active="file.fileId === currentId"
                :class="{ locked: isLocked, 'has-ending': hasEnding(file.title) }"
                :title="isLocked ? t('scribe', 'Your transcripts are available again after the recording.') : undefined"
                @keydown.tab.capture.stop
                @click.prevent="isLocked || leaveTo('open', file, $event.detail === 0)">
                <template #icon><TextIcon :size="20" /></template>
                <template #counter><time :class="{ 'is-current': file.fileId === currentId }" :datetime="file.modified.toISOString()">{{ formatDay(file.modified) }}</time></template>
                <template #actions>
                    <NcActionButton
                        :aria-label="t('scribe', 'Delete {name}', { name: file.title }, undefined, { escape: false, sanitize: false })"
                        :disabled="isLocked"
                        close-after-click
                        @click="remove(file)">
                        <template #icon><DeleteIcon :size="20" /></template>
                        {{ t('scribe', 'Delete') }}
                    </NcActionButton>
                </template>
            </NcAppNavigationItem>
        </template>
        <div v-if="hasFailed" class="note" role="alert">
            <p>{{ t('scribe', 'Your transcripts could not be loaded.') }}</p>
            <!-- Not "Try again": that also stands at a text that could not be saved, and somebody may take the one for the other -->
            <NcButton @click="$emit('retry')">{{ t('scribe', 'Load the list again') }}</NcButton>
        </div>
        <p v-else-if="query && !shown.length && !isLocked" class="note">{{ t('scribe', 'No transcript with this title.') }}</p>
        <p v-else-if="!files.length && !isLoading" class="note">{{ t('scribe', 'Your transcripts will appear here.') }}</p>
    </NcAppNavigation>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { emit as emitToAll } from '@nextcloud/event-bus'
import { translate as t } from '@nextcloud/l10n'
import { NcActionButton, NcAppNavigation, NcAppNavigationItem, NcAppNavigationNew, NcAppNavigationSearch, NcButton } from '@nextcloud/vue'
import { useIsMobile } from '@nextcloud/vue/composables/useIsMobile'
import DeleteIcon from 'vue-material-design-icons/TrashCanOutline.vue'
import PlusIcon from 'vue-material-design-icons/Plus.vue'
import TextIcon from 'vue-material-design-icons/TextBoxOutline.vue'
import { endsWithTime } from '../utils/purposes.js'

const props = defineProps({
    files: { type: Array, required: true },
    currentId: { type: Number, default: null },
    isLoading: { type: Boolean, default: false },
    hasFailed: { type: Boolean, default: false },
    isLocked: { type: Boolean, default: false },
})
/** open: with the file, and whether that was without a mouse */
const emit = defineEmits(['new', 'open', 'remove', 'retry'])

const isNarrow = useIsMobile()
/** In a small or enlarged window the list lies over what somebody has just chosen */
function leaveTo(...where) {
    emit(...where)
    if (isNarrow.value) emitToAll('toggle-navigation', { open: false })
}

const CLOSING_MS = 800

const query = ref('')
const shown = computed(() => {
    const wanted = query.value.trim().toLocaleLowerCase()
    return props.files.filter(file => file.title.toLocaleLowerCase().includes(wanted))
})

/** Whoever deletes without a mouse goes on in the same place */
const navigation = ref(null)
let toRemove = null
function remove(file) {
    toRemove = file
    emit('remove', file)
}
watch(shown, async (now, before) => {
    const find = files => files.findIndex(({ fileId }) => fileId === toRemove?.fileId)
    const place = find(before)
    if (place < 0 || find(now) >= 0) return
    toRemove = null
    // The question closes about now, and gives the focus back to a button that is gone
    for (const end = Date.now() + CLOSING_MS; Date.now() < end;) {
        await new Promise(resolve => setTimeout(resolve, 50))
        if (document.activeElement !== document.body) continue
        const entries = [...navigation.value?.$el.querySelectorAll('li') ?? []]
        const next = entries[place] ?? entries.at(-1)
        ;(next?.querySelector('a') ?? navigation.value?.$el.querySelector('button'))?.focus()
    }
})

/** "9.00", "(2)" or "(improved)": only the end tells it from the one before, so it must not be cut off */
const hasEnding = (title) => /\)\s*$/.test(title) || endsWithTime(title)

const locale = document.documentElement.lang || undefined
function formatDay(date) {
    const isThisYear = date.getFullYear() === new Date().getFullYear()
    return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(isThisYear ? {} : { year: '2-digit' }) }).format(date)
}
</script>

<style scoped>
/* The list takes the whole height, and what stands below it was cut off */
:deep(.app-navigation__body) {
    flex-shrink: 0;
}
.note {
    padding: 8px 16px;
    color: var(--color-text-maxcontrast);
}
.locked {
    opacity: .5;
}
/* In as many lines as it takes, at any width. All others keep their single line. Twice, because the library has as many classes itself. */
.has-ending.has-ending :deep(.app-navigation-entry-link .app-navigation-entry__name) {
    align-self: center;
    padding-block: 6px;
    line-height: 1.3;
    white-space: normal;
    overflow-wrap: anywhere;
}
time {
    font-size: 13px;
    color: var(--color-text-maxcontrast);
}
.is-current {
    color: var(--color-primary-element-text);
}
</style>
