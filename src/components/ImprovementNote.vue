<template>
	<div class="improvement" role="status">
		<NcNoteCard v-if="state === 'working'" type="info">
			{{ isImport
				? t('scribe', 'Scribe is turning the recording into text. This takes about a third of its length. You can close this page, {platform} will notify you.', { platform: platformName() }, undefined, { escape: false, sanitize: false })
				: t('scribe', 'Scribe is writing a more accurate version from the sound and tries to tell the voices apart. This takes a few minutes. You can close this page, {platform} will notify you.', { platform: platformName() }, undefined, { escape: false, sanitize: false }) }}
		</NcNoteCard>
		<NcNoteCard v-else-if="state === 'failed'" type="warning">
			{{ isImport
				? t('scribe', 'The recording could not be turned into text. Please try again or contact your administration.')
				: t('scribe', 'The more accurate version could not be created. Your text from the recording is unchanged.') }}
			<NcButton variant="tertiary" @click="$emit('dismiss')">{{ t('scribe', 'Got it') }}</NcButton>
		</NcNoteCard>
		<NcNoteCard v-else-if="otherFile" type="success">
			{{ t('scribe', 'A more accurate version is ready. It is a file of its own, so that your changes here are kept.') }}
			<NcButton variant="secondary" @click="$emit('open', otherFile)">{{ t('scribe', 'Open it') }}</NcButton>
		</NcNoteCard>
	</div>
</template>

<script setup>
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcNoteCard } from '@nextcloud/vue'
import { platformName } from '../utils/platform.js'

defineProps({
	/** null | 'working' | 'failed' */
	state: { type: String, default: null },
	isImport: { type: Boolean, default: false },
	/** Second file with the new text, if the transcript had been edited */
	otherFile: { type: Object, default: null },
})
defineEmits(['dismiss', 'open'])
</script>

<style scoped>
.improvement {
	padding: 0 24px 0 56px;
}
</style>
