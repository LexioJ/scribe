<template>
	<NcSettingsSection
		:name="t('scribe', 'Calls in Talk')"
		:description="t('scribe', 'In a call, moderators can let Scribe write along. The transcript is shared in the conversation, and no sound is recorded.')"
		doc-url="https://github.com/LexioJ/scribe/blob/main/docs/talk-backend.md">
		<AdminChecks :checks="checks" />
	</NcSettingsSection>
</template>

<script setup>
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import { NcSettingsSection } from '@nextcloud/vue'
import AdminChecks from './AdminChecks.vue'

const MIN_VERSION = 25 // as in TalkPageListener

const talk = loadState('core', 'capabilities', {}).spreed
const isCurrent = parseInt(talk?.version, 10) >= MIN_VERSION

function captionsText(hasCaptions, isEncrypted) {
	if (isEncrypted) return t('scribe', 'Calls are end-to-end encrypted, so no server can hear them. Speech is recognized in the browser of the moderator.')
	return hasCaptions
		? t('scribe', 'Set up. Scribe takes the text from here: Talk names the speaker of every sentence.')
		: t('scribe', 'Recommended, but not set up. Without them, speech is recognized on your WhisperLiveKit server or in the browser of the moderator.')
}

const checks = [{
	id: 'talk',
	name: 'Talk',
	state: isCurrent ? 'ok' : 'hint',
	text: !talk
		? t('scribe', 'Talk is not enabled for you.')
		: isCurrent
			? t('scribe', 'Version {version}', { version: talk.version })
			: t('scribe', 'Version {version}. Scribe needs version {minimum} or newer.', { version: talk.version, minimum: MIN_VERSION }),
}]

if (isCurrent) {
	const hasBackend = talk.config.signaling.mode !== 'internal'
	const hasCaptions = talk.config.call['live-transcription'] === true
	const isEncrypted = talk.config.call['end-to-end-encryption'] === true
	checks.push({
		id: 'backend',
		name: t('scribe', 'High-performance backend'),
		state: hasBackend ? 'ok' : 'hint',
		text: hasBackend
			? t('scribe', 'Set up.')
			: t('scribe', 'Not set up. Calls then only work in small groups, and Talk has no captions.'),
	}, {
		id: 'captions',
		name: t('scribe', 'Captions of Talk (app "Live Transcription")'),
		state: hasCaptions && !isEncrypted ? 'ok' : 'hint',
		text: captionsText(hasCaptions, isEncrypted),
	})
}
</script>
