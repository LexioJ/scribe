<template>
    <component :is="isPlain ? 'div' : 'details'" ref="root" class="call" :open="isPlain ? undefined : isOpen">
        <component :is="isPlain ? 'div' : 'summary'" class="call__title">
            <ChevronIcon v-if="!isPlain" class="call__chevron" :size="20" />
            <span>
                <strong>{{ name }}</strong>
                {{ ' ' }}<span class="call__when">{{ when }}</span>
            </span>
        </component>
        <ul class="call__documents">
            <li v-for="item in transcript.documents" :key="item.fileId">
                <component :is="item.kind === 'transcript' ? TranscriptIcon : WordIcon" :size="20" />
                <a :href="link(item)" target="_blank">{{ label(item) }}<span class="hidden-visually"> {{ t('scribe', '(new tab)') }}</span></a>
                {{ ' ' }}<InChat :name="label(item)" :is-in-chat="item.isInChat" :is-posting="sharing.has(item.fileId)" @post="post(item)" />
            </li>
        </ul>
        <NcNoteCard v-if="hasFailed" type="error" role="alert">
            {{ t('scribe', 'The document could not be posted. Maybe sharing is not allowed here.') }}
        </NcNoteCard>
        <MinutesButton class="call__minutes" :variant="isPlain ? 'primary' : 'secondary'" :transcript="transcript" />
        <slot />
    </component>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { NcNoteCard } from '@nextcloud/vue'
import ChevronIcon from 'vue-material-design-icons/ChevronRight.vue'
import TranscriptIcon from 'vue-material-design-icons/FileDocumentOutline.vue'
import WordIcon from 'vue-material-design-icons/FileWordOutline.vue'
import InChat from './InChat.vue'
import MinutesButton from './MinutesButton.vue'
import { findOwnTranscript, linkToTranscript } from '../utils/callDocuments.js'
import { durationText } from '../utils/duration.js'
import { error } from '../utils/logger.js'
import { withoutDay } from '../utils/purposes.js'

const props = defineProps({
    /** One call as the server tells it, see CallDocumentsService::list() */
    transcript: { type: Object, required: true },
    /** (transcript, document) => Promise: post a document in the chat */
    share: { type: Function, required: true },
    isOpen: { type: Boolean, default: false },
    /** Without a way to fold it, for the call that has just ended */
    isPlain: { type: Boolean, default: false },
})
const plain = { escape: false, sanitize: false }

// Title, day and length
const locale = document.documentElement.lang || undefined
const started = computed(() => new Date(props.transcript.started * 1000))
const name = computed(() => withoutDay(props.transcript.title, started.value))
const when = computed(() => {
    const now = new Date()
    const today = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(0, 'day')
    const isThisYear = started.value.getFullYear() === now.getFullYear()
    const day = started.value.toDateString() === now.toDateString()
        ? today.charAt(0).toLocaleUpperCase(locale) + today.slice(1)
        : new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', ...(isThisYear ? {} : { year: 'numeric' }) }).format(started.value)
    const time = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' }).format(started.value)
    const { isRunning, seconds, by } = props.transcript
    return [
        `${day}, ${time}`,
        isRunning ? t('scribe', 'in progress') : durationText(seconds),
        by && t('scribe', 'by {name}', { name: by }, undefined, plain),
    ].filter(Boolean).join(' · ')
})

// Documents
const ownTranscript = computed(() => findOwnTranscript(props.transcript))
const link = (item) => item === ownTranscript.value ? linkToTranscript(item) : generateUrl('/f/{fileId}', { fileId: item.fileId })

/** Without what stands above it: "Minutes Budgetrunde, 24. Dez. 2026 (short)" → "Minutes (short)" */
function label({ kind, title }) {
    if (kind === 'transcript') return t('scribe', 'Transcript')
    return title.replace(props.transcript.title, '').replace(/\s+/g, ' ').trim() || title
}

const sharing = ref(new Set()) // IDs of the files on their way
const hasFailed = ref(false)
async function post(item) {
    if (sharing.value.has(item.fileId)) return
    sharing.value.add(item.fileId)
    hasFailed.value = false
    try {
        await props.share(props.transcript, item)
    } catch (err) {
        error('Could not post a document', err)
        hasFailed.value = true
    } finally {
        sharing.value.delete(item.fileId)
    }
}

// The button goes once the document is in the chat. That would send keyboard users back to the top of Talk.
const root = ref(null)
watch(() => props.transcript, async () => {
    const row = root.value?.contains(document.activeElement) ? document.activeElement.closest('li') : null
    await nextTick()
    if (row && !row.contains(document.activeElement)) row.querySelector('a')?.focus()
})

defineExpose({ focus: () => root.value?.querySelector('summary, a')?.focus() })
</script>

<style scoped>
.call {
    align-self: stretch;
}
/* Below the title, not below the arrow */
details.call > :not(summary) {
    margin-inline-start: 20px;
}
.call__title {
    display: flex;
    align-items: flex-start;
    gap: 4px;
    list-style: none;
}
summary.call__title {
    margin-inline-start: -4px;
    border-radius: var(--border-radius-element, 8px);
    cursor: pointer;
}
summary.call__title::-webkit-details-marker {
    display: none;
}
summary.call__title:focus-visible {
    outline: 2px solid var(--color-main-text);
}
.call__title > span {
    min-width: 0;
    overflow-wrap: anywhere;
}
.call__chevron {
    flex: none;
    transition: transform var(--animation-quick, 100ms);
}
details[open] > .call__title .call__chevron {
    transform: rotate(90deg);
}
.call__when {
    display: block;
    color: var(--color-text-maxcontrast);
    font-size: .9em;
}
.call__documents {
    margin-block: 4px;
}
.call__documents li {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: var(--default-clickable-area, 34px);
}
/* The link is as high as its row, so it is easy to hit */
.call__documents a {
    display: flex;
    flex: 1;
    align-items: center;
    min-width: 0;
    min-height: inherit;
    overflow-wrap: anywhere;
}
.call__documents a:hover,
.call__documents a:focus-visible {
    text-decoration: underline;
}
.call__documents a:focus-visible {
    outline: 2px solid var(--color-main-text);
}
.call__minutes {
    margin-block: 4px 8px;
}
</style>
