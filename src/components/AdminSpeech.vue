<template>
	<AdminService
		path="speech"
		:name="t('scribe', 'More accurate text after the recording')"
		:description="t('scribe', 'Optional. After a recording, a service listens to the sound again and writes a better text with punctuation. Scribe keeps the sound for this only and deletes it right afterwards, after 7 days at the latest.')"
		:saved="{ source: 'off', url: '', model: '', hasKey: false, ...config.speech }"
		:choices="choices"
		example-url="https://whisper.example.org/v1"
		example-model="whisper-1"
		:url-hint="t('scribe', 'A server with the OpenAI interface for speech recognition. Servers that process a recording as a whole are more accurate than those for live text. Recordings are sent to this address.')"
		:results="{
			works: t('scribe', 'Works. New recordings get a more accurate text.'),
			answer: t('scribe', 'Saved, but the server does not return text with times. Please check address and model.'),
			nextcloud: t('scribe', 'The service that Nextcloud uses for this reports an error. Please check it in the AI settings. The log of Nextcloud may say more.'),
			times: t('scribe', 'The service that Nextcloud uses for this returns a text without times. Please choose another model or service for it.'),
		}"
		:nextcloud-state="nextcloud.state"
		:ai-settings="{ name: 'AI', url: '#', ...config.aiSettings }"
		tests-nextcloud />
</template>

<script setup>
import { computed } from 'vue'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import AdminService from './AdminService.vue'
import { useNextcloudState } from '../composables/useNextcloudState.js'

const config = loadState('scribe', 'config', {})

// The names as administrators see them in Nextcloud and in "OpenAI and LocalAI integration", see their translations
const nextcloud = useNextcloudState('speech', { state: 'missing', hasPlain: false, ...config.nextcloudSpeech }, ({ state }) => state)
const nextcloudText = computed(() => [
	{
		ready: t('scribe', 'Uses "Generate subtitles". The app that offers it decides where the sound is processed. Speakers are only told apart if the server writes them into the subtitles.'),
		soon: t('scribe', '"Generate subtitles" is switched on. Nextcloud can take up to a minute to notice that. Scribe asks again by itself.'),
		off: t('scribe', 'Not available: "Generate subtitles" is switched off. You can switch it on in the AI settings, see below.'),
		external: t('scribe', 'Not available: the app chosen for "Generate subtitles" runs outside of Nextcloud, where Scribe cannot reach it. You can choose another one in the AI settings, see below.'),
		missing: t('scribe', 'Not available: no app offers "Generate subtitles". On Nextcloud 35, "OpenAI and LocalAI integration" does, for example, as soon as a service there has a model for "Audio transcription".'),
	}[nextcloud.value.state],
	t('scribe', 'Scribe needs exactly this one: only there the text has times, which put it to the right people and sections.'),
	nextcloud.value.state !== 'ready' && nextcloud.value.hasPlain
		? t('scribe', '"Transcribe audio" is there, but it has no times and is not enough.')
		: t('scribe', '"Transcribe audio" is not needed for Scribe.'),
].join(' '))

const choices = computed(() => ({
	off: {
		name: t('scribe', 'Off'),
		description: t('scribe', 'The text from the recording stays as it is. No sound is stored for this.'),
	},
	nextcloud: {
		name: t('scribe', 'Speech recognition of this Nextcloud'),
		description: nextcloudText.value,
		disabled: nextcloud.value.state !== 'ready',
	},
	server: {
		name: t('scribe', 'Own server or service'),
		description: t('scribe', 'Can also tell speakers apart if the server supports it.'),
	},
}))
</script>
