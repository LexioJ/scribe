<template>
    <section ref="root" class="notes-panel" :aria-label="t('scribe', 'Overview')">
        <header v-if="canHide" class="notes-panel__header">
            <h3>{{ t('scribe', 'Overview') }}</h3>
            <!-- At the top: below the list nobody found it, and there it seemed to take the open suggestions along -->
            <NcButton v-if="notes.length" class="notes-panel__copy" variant="tertiary" :title="copyHint" @click="copy">
                <template #icon><CopyIcon :size="20" /></template>
                {{ t('scribe', 'Copy the overview') }}
            </NcButton>
            <NcButton ref="hideButton" variant="tertiary" aria-expanded="true" :aria-label="t('scribe', 'Hide the overview')" :title="t('scribe', 'Hide the overview')" @click="$emit('hide')">
                <template #icon><HideIcon :size="20" /></template>
            </NcButton>
        </header>
        <NotesView
            ref="view"
            in-app
            :live="live"
            :people="people"
            :day="day"
            :is-over="isOver"
            :warning="!isOver && live.isLate.value ? t('scribe', 'The text comes a little late at the moment. That is why Scribe does not propose any words right now.') : null"
            :is-readonly="isReadonly"
            :is-shown="isShown"
            @edit="$emit('edit')"
            @goto="(...place) => $emit('goto', ...place)">
            <template #top>
                <NcButton v-if="notes.length && !canHide" class="notes-panel__copy" variant="tertiary" :title="copyHint" @click="copy">
                    <template #icon><CopyIcon :size="20" /></template>
                    {{ t('scribe', 'Copy the overview') }}
                </NcButton>
            </template>
            <template #below>
                <template v-if="isOver && !isReadonly">
                    <OpenSuggestions
                        ref="suggested"
                        in-app
                        :suggestions="suggestions"
                        :held-count="live.heldCount.value"
                        :show-held="live.showHeld"
                        :ai-state="live.aiState.value"
                        :has-rest="live.hasRest.value"
                        :people="people"
                        :day="day"
                        :read-words="live.readWords"
                        :settled-as="live.settledAs"
                        :accept="live.accept"
                        :dismiss="live.dismiss"
                        :undismiss="live.undismiss"
                        :is-looked-through="look?.state === 'done'"
                        :hint-for="hintFor"
                        :later="later"
                        @edit="$emit('edit')"
                        @goto="(...place) => $emit('goto', ...place)"
                        @read="$emit('read')"
                        @skip="live.skipRest" />
                    <LookThrough
                        v-if="canLook && live.aiState.value !== 'working' && !live.hasRest.value"
                        :run="look"
                        :has-title="!suggested?.isShown"
                        :hint-count="live.entryChanges.value.length"
                        :is-text-coming="isTextComing"
                        @start="$emit('look')"
                        @cancel="$emit('look-cancel')"
                        @show-hint="view.showHint($event)"
                        @shown="suggested.show()" />
                    <NcButton v-if="isLongList" class="notes-panel__next" @click="$emit('minutes')">
                        <template #icon><MinutesIcon :size="20" /></template>
                        {{ t('scribe', 'Create minutes') }}
                    </NcButton>
                </template>
            </template>
        </NotesView>
    </section>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton } from '@nextcloud/vue'
import HideIcon from 'vue-material-design-icons/ChevronRight.vue'
import CopyIcon from 'vue-material-design-icons/ContentCopy.vue'
import MinutesIcon from 'vue-material-design-icons/FileDocumentEditOutline.vue'
import LookThrough from './LookThrough.vue'
import NotesView from './NotesView.vue'
import OpenSuggestions from './OpenSuggestions.vue'
import { useLongList } from '../composables/useLongList.js'
import { keepPlace } from '../utils/keepPlace.js'
import { error } from '../utils/logger.js'
import { copyOverview } from '../utils/overviewText.js'
import { keepHints } from '../utils/suggestionHints.js'
import { focusOn } from '../utils/focus.js'
import { tell, tellError } from '../utils/tell.js'

/** What was decided and who does what, beside the text of a recording: while it runs, and after its end */
const props = defineProps({
    /** Of the transcript */
    /** … or of the recording, if there is no file yet */
    fileId: { type: [Number, String], required: true },
    /** See useLiveNotes() */
    live: { type: Object, required: true },
    /** Title of the transcript */
    title: { type: String, default: '' },
    /** [{ key, name, user }] */
    people: { type: Array, default: () => [] },
    /** When the conversation took place */
    day: { type: Date, default: null },
    /** The recording is finished */
    isOver: { type: Boolean, default: false },
    isReadonly: { type: Boolean, default: false },
    /** Not while somebody reads the text in its place */
    isShown: { type: Boolean, default: true },
    /** It stands beside the text, and can make room for it */
    canHide: { type: Boolean, default: true },
    /** The AI may look through the finished text, see useLookThrough() */
    canLook: { type: Boolean, default: false },
    /** … and how far it is */
    look: { type: Object, default: null },
    /** The more accurate text is on its way */
    isTextComing: { type: Boolean, default: false },
    /** What somebody was typing when they left this transcript, see unsaved() */
    draft: { type: Object, default: null },
})
/**
 * goto: with the time and the note, see NotesView.
 * leave: with the ID of the transcript, what somebody was typing, or null, and its title.
 */
const emit = defineEmits(['edit', 'goto', 'hide', 'minutes', 'read', 'look', 'look-cancel', 'leave'])

const root = ref(null)
const view = ref(null)
const suggested = ref(null)
const hideButton = ref(null)
const notes = computed(() => props.live.notes.value)
/** Whoever was changing one when the recording ended has its form still open above */
const suggestions = computed(() => props.live.suggestions.value.filter(({ id }) => id !== view.value?.editedId))
const isLongList = useLongList(() => props.isOver ? notes.value.length + suggestions.value.length : null)

const findHint = keepHints(() => props.live.listSpoken())
const hintFor = (suggestion) => findHint(suggestion, suggestions.value)

const later = { of: props.live.changeOf, leave: props.live.leaveAsIs }

const copyHint = t('scribe', 'To paste it into an e-mail or a chat')
async function copy() {
    try {
        await copyOverview(props.title, notes.value)
        const count = suggestions.value.length + props.live.heldCount.value
        tell([t('scribe', 'Overview copied'), count && t('scribe', 'Without the suggestions that are still open: {count}', { count })].filter(Boolean).join('. '))
    } catch (err) {
        error('Could not copy the overview', err)
        tellError(t('scribe', 'The overview could not be copied.'))
    }
}

const unsaved = () => view.value?.unsaved() ?? suggested.value?.unsaved() ?? null
let letGo = null
onMounted(() => {
    letGo = keepPlace(root.value)
    if (props.draft) view.value.resume(props.draft)
})
onBeforeUnmount(() => {
    letGo()
    emit('leave', props.fileId, unsaved(), props.title)
})

defineExpose({
    /** Open the form for something of this kind */
    capture(kind, backTo) {
        // Whoever is changing a suggestion goes on with that: from elsewhere nobody sees its form
        if (suggested.value?.unsaved()) return focusOn(root.value.querySelector('form textarea'))
        return view.value.capture(kind, backTo)
    },
    /** Close a form nobody has typed anything in */
    leave: () => view.value?.leave(),
    /** Back to what somebody was typing */
    goOn: () => focusOn(root.value.querySelector('form textarea')),
    hasFocus: () => root.value.contains(document.activeElement),
    showSuggestions: () => view.value.showSuggestions(),
    showNote: note => view.value.showNote(note),
    unsaved,
    isEditing: computed(() => Boolean(view.value?.isEditing || suggested.value?.isEditing)),
    /** Somebody has brought it back, and has no mouse */
    focus: () => focusOn(hideButton.value?.$el),
})
</script>

<style scoped>
.notes-panel {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
}
.notes-panel__header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    padding: 12px 8px 4px 12px;
}
.notes-panel__header h3 {
    margin: 0;
    font-size: 16px;
}
.notes-panel :deep(.notes__list),
.notes-panel :deep(.notes__footer) {
    padding-inline: 12px;
}
/* In the middle, right of the title */
.notes-panel__header .notes-panel__copy {
    margin-inline-start: auto;
}
.notes-panel__next {
    margin-block: 8px 12px;
}
</style>
