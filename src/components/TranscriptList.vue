<template>
    <NcAppNavigation ref="navigation" :aria-label="t('scribe', 'Transcripts')">
        <template #search>
            <NcAppNavigationSearch v-model="query" :label="t('scribe', 'Search transcripts')" />
        </template>
        <NcAppNavigationNew :text="t('scribe', 'New recording')" :disabled="isLocked" variant="primary" @click="leaveTo('new')">
            <template #icon><PlusIcon :size="20" /></template>
        </NcAppNavigationNew>
        <!-- The way to all that stands in the bar otherwise. In the browser, so that a recording goes on here. Before the list: behind it, somebody without a mouse had to pass every transcript. -->
        <a v-if="isOwn" class="platform" :href="generateUrl('/')" target="_blank" rel="noopener">
            <OpenIcon :size="20" />
            <span>
                {{ t('scribe', 'Open {platform}', { platform: platformName() }, undefined, { escape: false, sanitize: false }) }}<span class="hidden-visually"> {{ t('scribe', '(new tab)') }}</span>
                <small>{{ t('scribe', 'Search, notifications, your account') }}</small>
            </span>
        </a>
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
        <p v-if="isOffline" class="note">{{ t('scribe', 'Your transcripts are there again as soon as there is a connection.') }}</p>
        <div v-else-if="hasFailed" class="note" role="alert">
            <p>{{ t('scribe', 'Your transcripts could not be loaded.') }}</p>
            <!-- Not "Try again": that also stands at a text that could not be saved, and somebody may take the one for the other -->
            <NcButton @click="$emit('retry')">{{ t('scribe', 'Load the list again') }}</NcButton>
        </div>
        <template v-else-if="hasNoTitle && !isLocked">
            <p class="note">{{ t('scribe', 'No transcript with this title.') }}</p>
            <!-- That is where people look for what was said -->
            <NcButton v-if="canSearchText" class="search-text" wide @click="searchText">
                <template #icon><SearchIcon :size="20" /></template>
                {{ t('scribe', 'Search in this transcript: “{words}”', { words: query.trim() }, undefined, { escape: false, sanitize: false }) }}
            </NcButton>
        </template>
        <p v-else-if="!files.length && !isLoading" class="note">{{ t('scribe', 'Your transcripts will appear here.') }}</p>
    </NcAppNavigation>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { emit as emitToAll } from '@nextcloud/event-bus'
import { translate as t } from '@nextcloud/l10n'
import { NcActionButton, NcAppNavigation, NcAppNavigationItem, NcAppNavigationNew, NcAppNavigationSearch, NcButton } from '@nextcloud/vue'
import { generateUrl } from '@nextcloud/router'
import { useIsMobile } from '@nextcloud/vue/composables/useIsMobile'
import DeleteIcon from 'vue-material-design-icons/TrashCanOutline.vue'
import OpenIcon from 'vue-material-design-icons/OpenInNew.vue'
import PlusIcon from 'vue-material-design-icons/Plus.vue'
import SearchIcon from 'vue-material-design-icons/TextSearch.vue'
import TextIcon from 'vue-material-design-icons/TextBoxOutline.vue'
import { isOwnWindow } from '../utils/ownWindow.js'
import { platformName } from '../utils/platform.js'
import { endsWithTime } from '../utils/purposes.js'

const props = defineProps({
    files: { type: Array, required: true },
    currentId: { type: Number, default: null },
    isLoading: { type: Boolean, default: false },
    hasFailed: { type: Boolean, default: false },
    /** Opened without a connection, see useKeptPage() */
    isOffline: { type: Boolean, default: false },
    isLocked: { type: Boolean, default: false },
    /** The text of the current one is there */
    canSearchText: { type: Boolean, default: false },
})
/** open: with the file, and whether that was without a mouse */
const emit = defineEmits(['new', 'open', 'remove', 'retry', 'search'])

/** There the bar of Nextcloud is missing */
const isOwn = isOwnWindow()

const isNarrow = useIsMobile()
/** In a small or enlarged window the list lies over what somebody has just chosen */
function leaveTo(...where) {
    emit(...where)
    if (isNarrow.value) emitToAll('toggle-navigation', { open: false })
}

const CLOSING_MS = 800

const query = ref('')
const found = computed(() => {
    const wanted = query.value.trim().toLocaleLowerCase()
    return props.files.filter(file => file.title.toLocaleLowerCase().includes(wanted))
})
const hasNoTitle = computed(() => query.value.trim() !== '' && !found.value.length)
/** Whoever looks for a word of the open transcript here must not believe that it is gone */
const shown = computed(() => hasNoTitle.value ? props.files.filter(({ fileId }) => fileId === props.currentId) : found.value)
function searchText() {
    leaveTo('search', query.value.trim())
    query.value = ''
}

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
.platform {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 8px;
    padding: 6px 12px;
    border-radius: var(--border-radius-element, 8px);
    font-weight: 600;
    line-height: 1.3;
}
.platform:is(:hover, :focus-visible) {
    background: var(--color-background-hover);
}
.platform:focus-visible {
    outline: 2px solid var(--color-main-text);
    outline-offset: -2px;
}
.platform small {
    display: block;
    font-size: 13px;
    font-weight: normal;
    color: var(--color-text-maxcontrast);
}
.note {
    padding: 8px 16px;
    color: var(--color-text-maxcontrast);
}
/* What somebody has typed is the end of it, so it must not be cut off */
.search-text.search-text {
    margin: 4px 8px 12px;
    width: calc(100% - 16px) !important; /* the library has a strong rule for its wide buttons */
    height: auto;
}
.search-text :deep(.button-vue__text) {
    padding-block: 6px;
    line-height: 1.3;
    text-align: start;
    white-space: normal;
    overflow-wrap: anywhere;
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
