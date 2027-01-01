<template>
    <NcDialog :name="t('scribe', 'Share')" @closing="$emit('close')">
        <div class="share">
            <!-- Not above: Nextcloud lays the X over a long title -->
            <p class="share__title">{{ title }}</p>
            <p class="hidden-visually" role="status">{{ announcement }}</p>
            <!-- Anew after every change, for the next name -->
            <PersonForm
                :key="round"
                only-listed
                :label="t('scribe', 'Who shall be able to read it?')"
                :found-label="t('scribe', 'People and groups')"
                :hint="t('scribe', 'A click on the name is enough. They can read it, but not change it.')"
                :people="participants"
                :there="readers"
                :describe-there="names => t('scribe', 'Can read it already: {names}', { names }, undefined, plain)"
                :search="findReaders"
                :nobody-hint="nobodyHint"
                @submit="(name, user, person) => add(person)"
                @cancel="$emit('close')">
                <template #nobody>
                    <a v-if="mayShareLinks()" class="share__more" :href="fileUrl(file, true)" target="_blank">{{ t('scribe', 'Create a link in Files') }} <span aria-hidden="true">↗</span><span class="hidden-visually"> {{ t('scribe', '(new tab)') }}</span></a>
                </template>
            </PersonForm>
            <NcNoteCard v-if="hasFailed" type="error" role="alert">
                {{ t('scribe', 'It could not be shared. Maybe that is not allowed here.') }}
            </NcNoteCard>
            <h3>{{ t('scribe', 'Can read it') }}</h3>
            <p v-if="!shares.length" class="share__hint">{{ t('scribe', 'Only you so far.') }}</p>
            <ul v-else class="share__people">
                <li v-for="share in shares" :key="share.id">
                    <PersonAvatar :name="share.name" :user-id="share.userId" :size="28" />
                    <span>
                        {{ share.name }}
                        <small v-if="share.canEdit">{{ t('scribe', 'can edit') }}</small>
                    </span>
                    <NcButton variant="tertiary" :aria-label="t('scribe', 'Remove {name}', { name: share.name }, undefined, plain)" @click="remove(share)">
                        {{ t('scribe', 'Remove') }}
                    </NcButton>
                </li>
            </ul>
            <a class="share__more" :href="fileUrl(file, true)" target="_blank">{{ t('scribe', 'More options in Files: link, editing, expiration date') }} <span aria-hidden="true">↗</span><span class="hidden-visually"> {{ t('scribe', '(new tab)') }}</span></a>
        </div>
    </NcDialog>
</template>

<script setup>
import { computed, onMounted, ref, shallowRef } from 'vue'
import { getCurrentUser } from '@nextcloud/auth'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcDialog, NcNoteCard } from '@nextcloud/vue'
import PersonAvatar from './PersonAvatar.vue'
import PersonForm from './PersonForm.vue'
import { currentPerson } from '../utils/currentPerson.js'
import { fileUrl } from '../utils/fileUrl.js'
import { error, warn } from '../utils/logger.js'
import { findReaders, listShares, mayShareLinks, removeShare, shareForReading } from '../utils/shares.js'
import { useOwnDialog } from '../utils/ownDialogs.js'

useOwnDialog()

/**
 * Let somebody read a transcript or minutes, without leaving Scribe. Reading only, which is what most people want.
 * For everything else there is Files.
 */
const props = defineProps({
    file: { type: Object, required: true },
    title: { type: String, required: true },
    /** Everybody in the transcript: [{ key, name, userId }]. Those with an account are offered first. */
    people: { type: Array, default: () => [] },
})
defineEmits(['close'])

const plain = { escape: false, sanitize: false } // Vue escapes text itself
const path = props.file.path.replace(/^\/+/, '')
const own = currentPerson()
const shares = shallowRef([])
const hasFailed = ref(false)
const announcement = ref('')
const round = ref(0)
/** Only where it works: administrators can switch links off */
const nobodyHint = mayShareLinks() ? t('scribe', 'Whoever has no account can read it with a link. Everybody who has the link can open it.') : ''

/** Whoever looks for one of them reads that, and not that nobody was found */
const readers = computed(() => [...shares.value, ...(own ? [own] : [])])
const participants = props.people.filter(({ userId }) => userId !== null && userId !== getCurrentUser().uid)

async function change(action, done) {
    hasFailed.value = false
    try {
        await action()
        announcement.value = done
        round.value++
    } catch (err) {
        error('Could not change with whom a file is shared', err)
        hasFailed.value = true
    }
}

const add = (person) => change(async () => {
    shares.value = [...shares.value, await shareForReading(path, { groupId: null, ...person })]
}, t('scribe', '{name} can read it now.', { name: person.name }, undefined, plain))

const remove = (share) => change(async () => {
    await removeShare(share)
    shares.value = shares.value.filter(({ id }) => id !== share.id)
}, t('scribe', '{name} cannot read it any more.', { name: share.name }, undefined, plain))

onMounted(async () => {
    try {
        shares.value = await listShares(path)
    } catch (err) {
        warn('Could not list with whom a file is shared', err)
    }
})
</script>

<style scoped>
.share {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    padding: 0 8px 16px;
}
.share h3 {
    margin: 8px 0 0;
    font-size: inherit;
    font-weight: 600;
}
.share p {
    margin: 0;
}
.share__title {
    overflow-wrap: anywhere;
}
.share__hint {
    color: var(--color-text-maxcontrast);
}
.share__people li {
    display: flex;
    align-items: center;
    gap: 8px;
    min-height: 40px;
}
.share__people li > span:nth-child(2) {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
}
.share__people small {
    display: block;
    color: var(--color-text-maxcontrast);
}
.person-form .share__more {
    display: table;
    margin-top: 6px;
}
.share__more {
    justify-self: start;
    text-decoration: underline;
}
</style>
