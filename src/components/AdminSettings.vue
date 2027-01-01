<template>
	<div class="scribe-settings">
		<p class="hidden-visually" role="status">{{ announcement }}</p>
		<NcSettingsSection
			:name="t('scribe', 'Ready for recordings?')"
			:description="t('scribe', 'What Scribe needs on this Nextcloud.')">
			<AdminChecks :checks="checks" />
		</NcSettingsSection>

		<NcSettingsSection
			:name="t('scribe', 'Preferred speech recognition')"
			:description="t('scribe', 'For the live text, sound stays in the browser or on your own server. If the preferred option is not available somewhere, Scribe switches to another one.')">
			<fieldset class="choices">
				<legend class="hidden-visually">{{ t('scribe', 'Preferred speech recognition') }}</legend>
				<NcCheckboxRadioSwitch
					v-for="engine in engines"
					:key="engine.value"
					type="radio"
					name="scribe-provider"
					:value="engine.value"
					:model-value="settings.provider ?? FALLBACK_ORDER[0]"
					:disabled="engine.disabled"
					:description="engine.description"
					@update:model-value="value => save({ provider: value })">
					{{ engine.name }}
				</NcCheckboxRadioSwitch>
			</fieldset>
		</NcSettingsSection>

		<NcSettingsSection
			:name="t('scribe', 'Your own server')"
			:description="t('scribe', 'Optional. A WhisperLiveKit server takes load off slow computers and can tell speakers apart automatically.')">
			<form class="server" @submit.prevent="saveServer">
				<NcTextField
					v-model="serverInput"
					:label="t('scribe', 'Server address')"
					placeholder="wss://whisper.example.org/asr"
					:error="serverError !== ''"
					:helper-text="serverError || t('scribe', 'Live sound goes to exactly this server, so it should be your own. Starts with wss:// or ws://. Leave empty if you have none.')" />
				<NcButton type="submit" :disabled="serverInput.trim() === settings.serverUrl">
					{{ t('scribe', 'Save') }}
				</NcButton>
			</form>
			<NcNoteCard v-if="isBlockedByBrowser" type="warning">
				{{ t('scribe', 'This Nextcloud uses HTTPS, but the server address starts with ws://. Browsers block that. The server needs a certificate and an address with wss://.') }}
			</NcNoteCard>
		</NcSettingsSection>

		<AdminTalk />

		<AdminSpeech />

		<AdminText />

		<AdminTemplates />

		<NcSettingsSection
			:name="t('scribe', 'Words of your organization')"
			:description="t('scribe', 'For names and abbreviations that Scribe often gets wrong, for example “Szczepanski”. They apply to everyone, and users can add their own. An own server or service for the more accurate text gets this list as well, and the words are then more likely to be right there.')">
			<WordList :words="settings.words" :is-sent="config.speech?.source === 'server' && config.speech.url !== ''" :save="words => save({ words })" />
		</NcSettingsSection>

		<NcSettingsSection
			:name="t('scribe', 'Name of this Nextcloud in texts')"
			:description="t('scribe', 'If users know your Nextcloud by another name, Scribe uses that name in its texts for them. The admin settings keep saying Nextcloud.')">
			<form class="server" @submit.prevent="saveName">
				<NcTextField
					v-model="nameInput"
					:label="t('scribe', 'Name for users')"
					:placeholder="config.themingName"
					maxlength="60"
					:helper-text="t('scribe', 'Leave empty to use the name from the theming settings: {name}', { name: config.themingName }, undefined, { escape: false, sanitize: false })" />
				<NcButton type="submit" :disabled="nameInput.trim() === settings.platformName">
					{{ t('scribe', 'Save') }}
				</NcButton>
			</form>
		</NcSettingsSection>

		<NcSettingsSection
			:name="t('scribe', 'Consent')"
			:description="t('scribe', 'Recording conversations usually requires the consent of everyone involved.')">
			<NcCheckboxRadioSwitch
				type="switch"
				:model-value="settings.requireConsent"
				:description="t('scribe', 'Before a meeting, users confirm that everyone has agreed, and before reading along that whoever speaks there has. Dictations start right away.')"
				@update:model-value="value => save({ requireConsent: value })">
				{{ t('scribe', 'Ask for confirmation before recording') }}
			</NcCheckboxRadioSwitch>
		</NcSettingsSection>

		<NcSettingsSection
			:name="t('scribe', 'Speaking times')"
			:description="t('scribe', 'The timeline above a transcript shows who spoke when, so that people can be named. If you like, it also shows roughly how long each person spoke. This can be seen as monitoring of employees. Clarify beforehand whether you may use it, for example with the works council.')">
			<NcCheckboxRadioSwitch
				type="switch"
				:model-value="settings.showOverview"
				:description="t('scribe', 'Everyone who opens a transcript in Scribe sees the times. They are not stored and do not appear in the file or in minutes.')"
				@update:model-value="value => save({ showOverview: value })">
				{{ t('scribe', 'Show speaking times') }}
			</NcCheckboxRadioSwitch>
		</NcSettingsSection>

		<NcSettingsSection
			:name="t('scribe', 'Without a connection')"
			:description="t('scribe', 'If the connection breaks, the browser crashes or the session ends, nothing of a recording is lost: until it is stored on the server, it also lies in the browser of whoever records, encrypted.')">
			<NcCheckboxRadioSwitch
				type="switch"
				:model-value="settings.keepsUnsent"
				:description="t('scribe', 'Scribe opens it only for the same user, and deletes it as soon as everything is stored, otherwise after 30 days at the earliest, when somebody opens Scribe there. Whoever opens it while the server does not answer keeps their own recordings. It does not protect from somebody who uses this browser while the user is signed in, or has not signed out. Reading along keeps nothing.')"
				@update:model-value="value => save({ keepsUnsent: value })">
				{{ t('scribe', 'Keep recordings in the browser until they are stored') }}
			</NcCheckboxRadioSwitch>
			<NcCheckboxRadioSwitch
				type="switch"
				:model-value="settings.keepsUnsent && settings.startsOffline"
				:disabled="!settings.keepsUnsent"
				:description="t('scribe', 'Whoever has recorded something in a browser, or installed Scribe, can also open it and record there without a connection. The browser keeps the program for that, about 15 MB. If somebody only closes the window and does not sign out, the next person at this computer can open that page without a connection as well: with the name, the language, the own words and recordings that are not stored yet. It opens for 30 days at most. If you switch it off, every page of the platform deletes it, with a tiny script that is only loaded then.')"
				@update:model-value="value => save({ startsOffline: value })">
				{{ t('scribe', 'Open Scribe without a connection') }}
			</NcCheckboxRadioSwitch>
		</NcSettingsSection>
	</div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, reactive, ref } from 'vue'
import axios from '@nextcloud/axios'
import '@nextcloud/dialogs/style.css'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { NcButton, NcCheckboxRadioSwitch, NcNoteCard, NcSettingsSection, NcTextField } from '@nextcloud/vue'
import AdminChecks from './AdminChecks.vue'
import AdminSpeech from './AdminSpeech.vue'
import AdminText from './AdminText.vue'
import AdminTalk from './AdminTalk.vue'
import AdminTemplates from './AdminTemplates.vue'
import WordList from './WordList.vue'
import { FALLBACK_ORDER, Provider } from '../utils/engineChoice.js'
import { error } from '../utils/logger.js'
import { BETTER_MODEL, WHISPER_MODEL } from '../utils/browserModels.js'
import { announcement } from '../utils/announce.js'
import { tell, tellError } from '../utils/tell.js'

const config = loadState('scribe', 'config', {})
const settings = reactive({
	/** null as long as nobody has chosen: then the first one of the order counts */
	provider: config.provider,
	serverUrl: config.serverUrl ?? '',
	requireConsent: config.requireConsent !== false,
	platformName: config.platformName ?? '',
	showOverview: config.showOverview === true,
	keepsUnsent: config.keepsUnsent !== false,
	startsOffline: config.startsOffline !== false,
	words: config.words ?? [],
})

/** Save a change right away. Returns false and undoes it if the server refuses. */
async function save(change) {
	const previous = { ...settings }
	Object.assign(settings, change)
	try {
		const { data } = await axios.put(generateUrl('/apps/scribe/admin/settings'), change)
		Object.assign(settings, data)
		// The list of words shows the change itself
		if (!change.words) tell(t('scribe', 'Saved'))
		return true
	} catch (err) {
		error('Could not save settings', err)
		Object.assign(settings, previous)
		if (err.response?.status !== 400) tellError(t('scribe', 'The change could not be saved.'))
		return false
	}
}

// Name for users
const nameInput = ref(settings.platformName)

async function saveName() {
	if (await save({ platformName: nameInput.value.trim() })) nameInput.value = settings.platformName
}

// Speech recognition
const engines = computed(() => [
	{
		value: Provider.WEBSPEECH,
		name: t('scribe', 'Built into the browser'),
		description: t('scribe', 'Text appears while people speak. Works in Chrome on a computer, without sending sound to Google, and in Firefox from version 160 on. Brave can do it for English. Otherwise Whisper is used, if it is loaded.'),
	},
	{
		value: Provider.TRANSFORMERS,
		name: t('scribe', 'Whisper in the browser'),
		description: t('scribe', 'Works in every current browser once it is loaded, see above. Text appears a few seconds later and contains more mistakes.'),
	},
	{
		value: Provider.WHISPERLIVEKIT,
		name: t('scribe', 'Your own server'),
		description: settings.serverUrl
			? t('scribe', 'Sound goes to the server you entered below.')
			: t('scribe', 'Enter a server address below first.'),
		disabled: !settings.serverUrl,
	},
])

// Own server
const serverInput = ref(settings.serverUrl)
const serverError = ref('')
const serverState = ref('busy')
// They allow it for a server on the same computer, as somebody has it who tries Scribe out
const isBlockedByBrowser = computed(() => location.protocol === 'https:' && /^ws:\/\/(?!(localhost|127\.0\.0\.1|\[::1\])[:/])/.test(settings.serverUrl))

async function saveServer() {
	const serverUrl = serverInput.value.trim()
	const change = { serverUrl }
	// Without a server it cannot stay the preferred option
	if (!serverUrl && settings.provider === Provider.WHISPERLIVEKIT) change.provider = Provider.WEBSPEECH
	serverError.value = ''
	if (await save(change)) {
		serverInput.value = settings.serverUrl
		await checkServer()
	} else {
		serverError.value = t('scribe', 'This address does not work. Example: wss://whisper.example.org/asr')
	}
}

async function checkServer() {
	if (!settings.serverUrl) return
	serverState.value = 'busy'
	try {
		const { data } = await axios.post(generateUrl('/apps/scribe/admin/check-server'))
		serverState.value = data.reachable ? 'ok' : 'problem'
	} catch (err) {
		error('Could not check the server', err)
		serverState.value = 'problem'
	}
}

// Models for the speech recognition of Scribe in the browser
const LOOK_AGAIN_MS = 5000
/** So many looks in a row may fail */
const MAX_FAILED = 5
let isGone = false
onUnmounted(() => { isGone = true })

function useModel({ id }, known) {
	const status = ref(known)
	const isDownloading = ref(false)
	const params = { id }

	async function load() {
		isDownloading.value = true
		let answer = null
		try {
			await axios.post(generateUrl('/apps/scribe/api/models/download'), null, { params })
		} catch (err) {
			// A proxy may give up waiting although the download goes on; the status decides
			error('Model download request failed', err)
			answer = err.response?.data
		}
		await follow(answer)
	}

	/** As long as the server is loading it, also if somebody else has begun or this page was opened anew */
	async function follow(answer = null) {
		isDownloading.value = true
		let failed = 0 // in a row. A short gap in the network does not mean that the server has stopped.
		do {
			try {
				const { data } = await axios.get(generateUrl('/apps/scribe/api/models/status'), { params })
				status.value = data.data.status
				failed = 0
			} catch (err) {
				error('Could not read the model status', err)
				if (++failed >= MAX_FAILED) break
			}
			if (status.value === 'loading' || failed) await new Promise(resolve => setTimeout(resolve, LOOK_AGAIN_MS))
		} while ((status.value === 'loading' || failed) && !isGone)
		isDownloading.value = false
		if (status.value !== 'available' && !isGone) tellError(whyNotLoaded(answer))
	}
	if (status.value === 'loading') follow()

	async function remove() {
		try {
			await axios.delete(generateUrl('/apps/scribe/api/models'), { params })
			status.value = 'not_downloaded'
			tell(t('scribe', 'Removed from the server'))
		} catch (err) {
			error('Could not remove the model', err)
			tellError(t('scribe', 'The change could not be saved.'))
		}
	}
	return { status, isDownloading, load, remove }
}
const { status: modelStatus, isDownloading, load: downloadModel } = useModel(WHISPER_MODEL, config.modelStatus)
const better = useModel(BETTER_MODEL, config.betterStatus)

function whyNotLoaded(answer) {
	if (answer?.reason === 'space') return t('scribe', 'There is not enough free space on the server: {needed} MB are needed, {free} MB are free.', { needed: answer.needed, free: answer.free })
	if (answer?.reason === 'storage') return t('scribe', 'The model could not be stored. Maybe the disk of the server is full. The log of your Nextcloud says more.')
	return t('scribe', 'The model is not complete yet. Check whether your Nextcloud may access huggingface.co, then try again.')
}

const modelText = computed(() => {
	if (isDownloading.value) return t('scribe', 'Loading. This can take a few minutes, please keep this page open.')
	if (modelStatus.value === 'available') return t('scribe', 'Loaded. Browsers without speech recognition of their own get it from here.')
	return modelStatus.value === 'partial'
		? t('scribe', 'Files are missing, so Whisper does not work.')
		: settings.provider === Provider.TRANSFORMERS
			? t('scribe', 'You prefer Whisper, but it is not loaded. Until then, only browsers with their own speech recognition can record.')
			: t('scribe', 'Not loaded yet. It lets browsers without speech recognition of their own record as well.')
})

const betterText = computed(() => [
	better.isDownloading.value
		? t('scribe', 'Loading. This can take a few minutes, please keep this page open.')
		: better.status.value === 'available'
			? t('scribe', 'Loaded. Everybody can now switch it on in their personal settings, if their computer is strong enough.')
			: t('scribe', 'Not loaded. Computers with a strong graphics card make far fewer mistakes with it, for now in German and English. Everybody decides for themselves in their personal settings.'),
	t('scribe', 'It needs {size} MB on this server, and every browser loads that once from here.', { size: BETTER_MODEL.megabytes }),
	t('scribe', 'Model: Cohere Transcribe 2.0 Nano, Apache License 2.0.'),
].join(' '))

const checks = computed(() => {
	const isModelReady = modelStatus.value === 'available'
	const list = [
		{
			id: 'https',
			name: t('scribe', 'Secure connection'),
			state: window.isSecureContext ? 'ok' : 'problem',
			text: window.isSecureContext
				? t('scribe', 'Browsers allow access to the microphone.')
				: t('scribe', 'This page was opened without HTTPS. Browsers then block the microphone.'),
		},
		{
			id: 'text',
			name: t('scribe', 'Text app'),
			state: config.hasTextApp ? 'ok' : 'problem',
			text: config.hasTextApp
				? t('scribe', 'Transcripts can be written and edited.')
				: t('scribe', 'Please enable the "Text" app. Scribe writes transcripts with it.'),
		},
		{
			id: 'browser',
			name: t('scribe', 'Speech recognition of the browser'),
			state: 'ok',
			text: t('scribe', 'Chrome on a computer can record with the microphone right away, without anything else. With the first recording, it loads a language pack once.')
				+ ' ' + t('scribe', 'Firefox can do that from version 160 on, but not in its long-term version (ESR). It asks its users before it loads up to 785 MB. Except for English, it is often better than Whisper.'),
		},
		{
			id: 'model',
			name: t('scribe', 'Whisper model'),
			state: isDownloading.value ? 'busy' : isModelReady ? 'ok' : modelStatus.value === 'not_downloaded' ? 'hint' : 'problem',
			text: modelText.value,
			action: !isModelReady && !isDownloading.value && {
				label: modelStatus.value === 'partial'
					? t('scribe', 'Load missing files')
					: t('scribe', 'Load now ({size} MB)', { size: WHISPER_MODEL.megabytes }),
				run: downloadModel,
			},
		},
		{
			id: 'better',
			name: t('scribe', 'Fewer mistakes in the browser'),
			state: better.isDownloading.value ? 'busy' : better.status.value === 'available' ? 'ok' : 'hint',
			text: betterText.value,
			action: !better.isDownloading.value && (better.status.value === 'available'
				? { label: t('scribe', 'Remove from the server'), run: better.remove }
				: { label: better.status.value === 'partial' ? t('scribe', 'Load missing files') : t('scribe', 'Load now ({size} MB)', { size: BETTER_MODEL.megabytes }), run: better.load }),
			// Half of it takes room as well
			otherAction: !better.isDownloading.value && better.status.value === 'partial' && { label: t('scribe', 'Remove from the server'), run: better.remove },
		},
	]
	if (settings.serverUrl) {
		list.push({
			id: 'server',
			name: t('scribe', 'Your own server'),
			state: serverState.value === 'ok' && isBlockedByBrowser.value ? 'problem' : serverState.value,
			text: {
				busy: t('scribe', 'Checking…'),
				ok: isBlockedByBrowser.value
					? t('scribe', 'Answers, but browsers block the address. See the note below.')
					: t('scribe', 'Answers.'),
				problem: t('scribe', 'Does not answer at {address}. Scribe uses the browser instead.', { address: settings.serverUrl }),
			}[serverState.value],
			action: serverState.value !== 'busy' && { label: t('scribe', 'Check again'), run: checkServer },
		})
	}
	return list
})

onMounted(checkServer)
</script>

<style scoped>
.choices,
.server {
	max-width: 640px;
}
.choices {
	margin: 0;
	padding: 0;
	border: 0;
}
.server {
	display: flex;
	align-items: flex-start;
	gap: 8px;
}
.server :deep(.input-field) {
	flex: 1;
}
.server button {
	margin-top: 6px;
}
</style>
