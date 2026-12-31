<template>
	<AdminService
		path="text"
		:name="t('scribe', 'AI for texts')"
		:description="t('scribe', 'Optional. An AI drafts minutes, suggests decisions and tasks during a call or a meeting, and tidies up dictations. It only gets a text when somebody asks for that. Whoever switches on the suggestions has them on in later calls or meetings as well. Scribe deletes request and answer right afterwards, after about a day at the latest.')"
		:saved="{ source: 'nextcloud', url: '', model: '', hasKey: false, ...config.text }"
		:choices="choices"
		example-url="https://ai.example.org/v1"
		example-model="gemma4:31b"
		:url-hint="t('scribe', 'A server with the OpenAI interface for texts. What was said is sent to this address, whether it is in your organization or not.')"
		:results="{
			works: t('scribe', 'Works. Scribe uses this AI from now on.'),
			answer: t('scribe', 'Saved, but the answer of the server is not usable. Please check whether this model writes texts.'),
		}"
		:nextcloud-state="nextcloud"
		:ai-settings="{ name: 'AI', url: '#', ...config.aiSettings }" />
</template>

<script setup>
import { computed } from 'vue'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import AdminService from './AdminService.vue'
import { useNextcloudState } from '../composables/useNextcloudState.js'

const config = loadState('scribe', 'config', {})

const nextcloud = useNextcloudState('text', config.nextcloudText ?? 'missing', state => state)

const choices = computed(() => ({
	off: {
		name: t('scribe', 'Off'),
		description: t('scribe', 'No text goes to an AI. Minutes can still be filled in by hand.'),
	},
	// Not disabled without an app: it is the default, and works as soon as there is one
	nextcloud: {
		name: t('scribe', 'AI of this Nextcloud'),
		// Chosen without an AI, it looked like a fault
		waits: nextcloud.value === 'ready' ? '' : t('scribe', 'Waits for an AI'),
		description: [['off', 'missing'].includes(nextcloud.value) && t('scribe', 'Until there is one, no text goes to an AI. If you do not want one, you do not have to do anything.'), {
			ready: t('scribe', 'Uses "Free text to text prompt". The app that offers it decides where the text is processed.'),
			off: t('scribe', 'Not available: "Free text to text prompt" is switched off. You can switch it on in the AI settings, see below.'),
			soon: t('scribe', '"Free text to text prompt" is switched on. Nextcloud can take up to a minute to notice that. Scribe asks again by itself.'),
			missing: t('scribe', 'Nothing is set up yet: no app offers "Free text to text prompt". "OpenAI and LocalAI integration" does, for example, as soon as a service there has a model for "Text generation".'),
		}[nextcloud.value]].filter(Boolean).join(' '),
	},
	server: {
		name: t('scribe', 'Own server or service'),
		description: t('scribe', 'Only for Scribe. Other apps do not see it.'),
	},
}))
</script>
