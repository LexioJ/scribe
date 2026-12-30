<template>
	<div class="improvement" role="status">
		<NcNoteCard v-if="state === 'working'" type="info">
			<!-- Both in the same place: somebody is writing below it, and nothing may move -->
			<div class="improvement__texts">
				<span :class="{ 'improvement__away': isWaiting }">
					{{ isImport
						? t('scribe', 'Scribe is turning the recording into text. This can take a third of its length or longer. You can close this page, {platform} will notify you.', { platform: platformName() }, undefined, { escape: false, sanitize: false })
						: improvingText }}
				</span>
				<span v-if="isWaiting">
					{{ isImport ? t('scribe', 'The text is ready. It comes as soon as you are done in the text.') : t('scribe', 'The more accurate text is ready. It comes as soon as you are done in the text.') }}
				</span>
			</div>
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
		<!-- It is not in the list, for example because this transcript lies in another folder -->
		<NcNoteCard v-else-if="state === 'gone'" type="info">
			{{ t('scribe', 'The more accurate text does not wait here any more. If it is a file of its own, you will find it in Files beside this transcript.') }}
			<NcButton variant="tertiary" @click="$emit('dismiss')">{{ t('scribe', 'Got it') }}</NcButton>
		</NcNoteCard>
	</div>
</template>

<script setup>
import { computed } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcNoteCard } from '@nextcloud/vue'
import { platformName } from '../utils/platform.js'

const props = defineProps({
	/** null | 'working' | 'failed' | 'gone', see useImprovement() */
	state: { type: String, default: null },
	isImport: { type: Boolean, default: false },
	/** A text without names. null: not known yet */
	isDictation: { type: Boolean, default: false },
	/** About how long the recording is, null if unknown */
	seconds: { type: Number, default: null },
	/** It is there, but somebody has the cursor in the text */
	isWaiting: { type: Boolean, default: false },
	/** Second file with the new text, if the transcript had been edited */
	otherFile: { type: Object, default: null },
})
defineEmits(['dismiss', 'open'])

const MINUTE = 60
/**
 * Our server takes about a third of the length (39.5 min for two hours), others are faster or slower. So this is no promise,
 * but nobody waits in front of the page after a long meeting.
 */
function waitText() {
	if (props.seconds === null) return t('scribe', 'After a long recording, this can take half an hour or longer.')
	if (props.seconds >= 180 * MINUTE) return t('scribe', 'This can take an hour or longer.')
	if (props.seconds >= 75 * MINUTE) return t('scribe', 'This can take half an hour or longer.')
	if (props.seconds >= 20 * MINUTE) return t('scribe', 'This can take a quarter of an hour or longer.')
	return t('scribe', 'This can take a few minutes.')
}
const improvingText = computed(() => [
	props.isDictation ? t('scribe', 'Scribe is writing a more accurate version from the sound.') : t('scribe', 'Scribe is writing a more accurate version from the sound and tries to tell the voices apart.'),
	waitText(),
	// Nobody has to wait, but they should know which text it will be
	props.isDictation ? '' : t('scribe', 'Until then, minutes are based on the present text.'),
	t('scribe', 'You can close this page, {platform} will notify you.', { platform: platformName() }, undefined, { escape: false, sanitize: false }),
].filter(Boolean).join(' '))
</script>

<style scoped>
.improvement {
	padding: 0 24px 0 56px;
}
.improvement__texts {
	display: grid;
}
.improvement__texts > * {
	grid-area: 1 / 1;
}
.improvement__away {
	visibility: hidden;
}
</style>
