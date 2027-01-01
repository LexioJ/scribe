<template>
	<div class="scribe-settings">
		<p class="hidden-visually" role="status">{{ announcement }}</p>
		<NcSettingsSection :name="t('scribe', 'Transcripts')">
			<div class="field">
				<!-- That of the browser: the one of Nextcloud opens by itself when Tab gets there -->
				<label for="scribe-language" class="field__label">{{ t('scribe', 'Spoken language') }}</label>
				<select id="scribe-language" :value="settings.language" @change="event => save({ language: event.target.value })">
					<option v-for="{ code, label } in languages" :key="code" :value="code">{{ label }}</option>
				</select>
			</div>

			<div class="field">
				<span id="scribe-folder-label" class="field__label">{{ t('scribe', 'Folder') }}</span>
				<div class="folder">
					<FolderIcon :size="20" />
					<strong>{{ folderName }}</strong>
					<NcButton aria-describedby="scribe-folder-label scribe-folder-hint" @click="chooseFolder">
						{{ t('scribe', 'Change folder') }}
					</NcButton>
				</div>
				<p id="scribe-folder-hint" class="hint">{{ t('scribe', 'Your transcripts are here, in {platform}. Others see them if you share them.', platform, undefined, plain) }} {{ hasCalls() ? t('scribe', 'Everyone in the conversation sees those of video calls in {platform}.', platform, undefined, plain) : '' }}</p>
			</div>
		</NcSettingsSection>

		<NcSettingsSection :name="t('scribe', 'Where speech is recognized')">
			<fieldset class="choices">
				<legend class="hidden-visually">{{ t('scribe', 'Where speech is recognized') }}</legend>
				<NcCheckboxRadioSwitch
					v-for="mode in modes"
					:key="mode.value"
					type="radio"
					name="scribe-mode"
					:value="mode.value"
					:model-value="settings.transcriptionMode"
					:disabled="mode.disabled"
					:description="mode.description"
					@update:model-value="value => save({ transcriptionMode: value })">
					{{ mode.name }}
				</NcCheckboxRadioSwitch>
			</fieldset>
			<!-- Always there with a speech service, so nothing moves -->
			<p v-if="config.improvesTranscripts" class="afterwards" role="status">
				{{ soundText }}
			</p>
			<NcNoteCard v-if="settings.transcriptionMode === 'server' && !config.hasServer" type="warning">
				{{ t('scribe', 'There is no server any more. Choose another option, otherwise no recording starts.') }}
			</NcNoteCard>

			<template v-if="settings.transcriptionMode !== 'server'">
				<div ref="place" class="ready" role="group" :aria-label="t('scribe', 'Speech recognition in this browser')" tabindex="-1">
					<div role="status">
						<p v-if="isReady" class="current">
							<CheckIcon :size="20" />
							{{ t('scribe', 'Ready. You do not have to load anything.') }}
						</p>
						<NcNoteCard v-if="hasNoEngine && !offersPack" type="info">{{ nothingText }}</NcNoteCard>
						<p v-for="line in loadText" :key="line">{{ line }}</p>
					</div>
				</div>
				<div v-if="progress !== null" class="progress">
					<NcProgressBar :value="progress" size="medium" />
				</div>
				<template v-else-if="offersPack">
					<NcButton v-if="!isLoadingPack" @click="installLanguagePack">{{ packLabel }}</NcButton>
				</template>
				<NcButton v-else-if="usesModel && isCached === false" @click="loadModel">{{ t('scribe', 'Load now') }}</NcButton>
				<NcNoteCard v-if="modelMissing" type="error">
					{{ t('scribe', 'Loading did not work. Try again later, or ask your administration.') }}
				</NcNoteCard>
			</template>

			<BetterRecognition v-if="settings.transcriptionMode !== 'server'" :language="settings.language" @change="lookAtModels" />

			<details v-if="hasMore" class="more">
				<summary>{{ t('scribe', 'More about this') }}</summary>
				<ul>
					<li v-if="config.hasServer">{{ t('scribe', '“Automatic” takes what your organization prefers, and switches if that is not available.') }}</li>
					<li v-if="config.improvesTranscripts">{{ t('scribe', 'Your administration knows which service it is.') }} {{ t('scribe', 'The service never gets the sound of video calls in {platform}, nor when you only “read along”.', platform, undefined, plain) }}</li>
					<li v-if="isSwitchedOff">{{ whyNotInFirefox() }}</li>
				</ul>
				<NcButton v-if="canRemoveModel" variant="tertiary" @click="removeModel">
					{{ t('scribe', 'Remove the {size} MB that were loaded from this browser', { size: WHISPER_MODEL.megabytes }) }}
				</NcButton>
			</details>
		</NcSettingsSection>

		<NcSettingsSection v-if="offline.isOn" :name="t('scribe', 'Without a connection')">
			<p class="offline" :class="{ current: isReadyWithout }" role="status">
				<CheckIcon v-if="isReadyWithout" :size="20" />
				{{ offlineText }}
			</p>
			<NcButton v-if="canStartWithout && isReadyWithout === false" :href="offlineLink">
				{{ t('scribe', 'Get ready now') }}
			</NcButton>
		</NcSettingsSection>

		<NcSettingsSection
			:name="t('scribe', 'Own words')"
			:description="t('scribe', 'For names that Scribe often gets wrong, for example “Szczepanski”.')">
			<p v-if="config.sendsWords && settings.transcriptionMode !== 'offline'" class="hint own-words">{{ t('scribe', 'The service gets this list as well, so that the words are more likely to be right.') }}</p>
			<WordList :words="settings.words" :is-sent="config.sendsWords && settings.transcriptionMode !== 'offline'" :save="words => save({ words })" />
			<p class="hint own-words">{{ t('scribe', 'Or choose “Correct a word” in a finished transcript.') }}</p>
			<p v-if="config.sharedWords?.length" class="hint own-words">
				{{ t('scribe', 'Entered for everyone in your organization: {words}', { words: config.sharedWords.join(', ') }, undefined, { escape: false, sanitize: false }) }}
			</p>
		</NcSettingsSection>
	</div>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import axios from '@nextcloud/axios'
import { getFilePickerBuilder } from '@nextcloud/dialogs'
import '@nextcloud/dialogs/style.css'
import { loadState } from '@nextcloud/initial-state'
import { translate as t } from '@nextcloud/l10n'
import { generateUrl } from '@nextcloud/router'
import { NcButton, NcCheckboxRadioSwitch, NcNoteCard, NcProgressBar, NcSettingsSection } from '@nextcloud/vue'
import CheckIcon from 'vue-material-design-icons/Check.vue'
import FolderIcon from 'vue-material-design-icons/FolderOutline.vue'
import BetterRecognition from './BetterRecognition.vue'
import WordList from './WordList.vue'
import { hasCalls, mayCallsUseServer } from '../talk/callSources.js'
import { isBetterReady } from '../utils/betterChoice.js'
import { Provider, expectedEngine } from '../utils/engineChoice.js'
import { LANGUAGE_CODES, languageName } from '../utils/languages.js'
import { isAdmin, packHelp, whisperHelp } from '../utils/engineProblem.js'
import { focusOn, isNowhere } from '../utils/focus.js'
import { error } from '../utils/logger.js'
import { canCacheModels, deleteModel, deleteOldModels, downloadModel, findModel, isModelCached } from '../utils/modelCache.js'
import { isFirefox, packMegabytes } from '../utils/browserPack.js'
import { expectLate, loadPack, mayLook, needsPack, pack, wasUnanswered } from '../utils/languagePack.js'
import { FOLLOW_MS, LONG_WAIT_MS } from '../utils/startLimits.js'
import { canLoadLanguages, checkWebSpeechAvailability, mapToBcp47 } from '../utils/webSpeech.js'
import { isReadyOffline } from '../utils/offlineStart.js'
import { platformName } from '../utils/platform.js'
import { WHISPER_MODEL } from '../utils/browserModels.js'
import { isGoogleChrome } from '../utils/computerSound.js'
import { announcement } from '../utils/announce.js'
import { tell, tellError } from '../utils/tell.js'

const config = loadState('scribe', 'config', {})
const platform = { platform: platformName() }
const plain = { escape: false, sanitize: false }
const settings = reactive({
	language: (config.language || 'en').toLowerCase().split(/[-_]/)[0],
	defaultFolder: config.defaultFolder || 'Scribe',
	transcriptionMode: config.transcriptionMode || 'auto',
	words: config.words ?? [],
})

/** What the server had when it was last asked: it only takes over what has changed since, see WordList::merge() */
let storedWords = config.words ?? []

/** Save one change right away. Returns false and undoes it if the server refuses. */
async function save(change, message = t('scribe', 'Saved')) {
	const previous = Object.fromEntries(Object.keys(change).map(key => [key, settings[key]]))
	Object.assign(settings, change)
	try {
		const { data } = await axios.put(generateUrl('/apps/scribe/api/settings'), change.words ? { ...change, wordsBefore: storedWords } : change)
		if (change.words) {
			// "Correct a word" in another tab may have remembered some meanwhile
			storedWords = settings.words = data.words
		} else {
			tell(message) // The list of words shows the change itself
		}
		return true
	} catch (err) {
		error('Could not save settings', err)
		Object.assign(settings, previous)
		tellError(t('scribe', 'The change could not be saved.'))
		return false
	}
}

// Without a connection
const offline = loadState('scribe', 'offline', { isOn: false, owner: null })
/** Only the page of Scribe knows all it needs, so it does the work: see fetchForOffline() in App.vue */
const offlineLink = `${generateUrl('/apps/scribe/')}#offline`
const canStartWithout = Boolean(navigator.serviceWorker && globalThis.caches && navigator.storage?.getDirectory)
/** null: not known yet */
const isReadyWithout = ref(null)
const offlineText = computed(() => {
	if (!canStartWithout) return t('scribe', 'In this browser, Scribe only opens with a connection.')
	if (isReadyWithout.value === null) return ''
	return isReadyWithout.value
		? t('scribe', 'Ready. In this browser, Scribe opens without a connection as well.')
		: t('scribe', 'Scribe does not open without a connection in this browser yet. After your next recording here it gets ready by itself. That loads about 15 MB.')
})
async function lookOffline() {
	if (offline.isOn && canStartWithout && !document.hidden) isReadyWithout.value = await isReadyOffline(generateUrl('/apps/scribe/'), offline.owner)
}

// Transcripts
const languages = LANGUAGE_CODES
	.map(code => ({ code, label: languageName(code) }))
	.sort((a, b) => a.label.localeCompare(b.label))
const folderName = computed(() => settings.defaultFolder.replace(/^\/+/, ''))

async function chooseFolder() {
	let path
	try {
		path = await getFilePickerBuilder(t('scribe', 'Where should Scribe save transcripts?'))
			.setMimeTypeFilter(['httpd/unix-directory'])
			.allowDirectories(true)
			.setMultiSelect(false)
			.addButton({ label: t('scribe', 'Use this folder'), variant: 'primary', callback: () => {} })
			.build()
			.pick()
	} catch {
		return // Closed without choosing
	}
	if (path === '/') {
		tellError(t('scribe', 'Please choose a folder, not the top level of your files.'))
	} else {
		await save({ defaultFolder: path }, t('scribe', 'Saved. Existing transcripts stay in the old folder.'))
	}
}

// Where speech is recognized
/**
 * One place for when the sound leaves for the speech service, and what for. Scribe cannot know where that is, so it is no "server
 * of your organization".
 */
const soundText = computed(() => [
	settings.transcriptionMode === 'offline'
		? t('scribe', 'Only audio and video files that you have turned into text go to a service.')
		: t('scribe', 'After meetings and dictations, the sound goes to a service that writes a more accurate text.'),
	t('scribe', 'It may be outside your organization.'),
	// Otherwise this stands at the list, with what it is good for: see WordList::hint(). It helps, but does not make sure.
	config.sendsWords && settings.transcriptionMode === 'offline' && t('scribe', 'It gets your own words as well.'),
].filter(Boolean).join(' '))
/** With a speech service it does not end there, see soundText */
function placeText() {
	if (config.improvesTranscripts) {
		return config.hasServer
			? t('scribe', 'While you record: on this device or on your organization\'s server.')
			: t('scribe', 'While you record: on this device.')
	}
	return config.hasServer ? t('scribe', 'On this device or on your organization\'s server.') : t('scribe', 'On this device.')
}
const automaticText = () => [
	placeText(),
	!config.hasServer && mayCallsUseServer(false) && t('scribe', 'In video calls in {platform}, your voice can go to your organization\'s server.', platform, undefined, plain),
].filter(Boolean).join(' ')
/** What it costs, and only what there would be otherwise. In a call, the setting of whoever starts the transcript counts. */
const deviceText = () => [
	config.improvesTranscripts
		? t('scribe', 'No more accurate text then, and you say yourself who is speaking.')
		: config.hasServer && t('scribe', 'You say yourself who is speaking.'),
	mayCallsUseServer(config.hasServer) && t('scribe', 'If somebody else starts the transcript of a video call in {platform}, your voice can go to your organization\'s server.', platform, undefined, plain),
	t('scribe', 'The transcript is still stored in {platform}.', platform, undefined, plain),
].filter(Boolean).join(' ')
const modes = computed(() => [
	{ value: 'auto', name: t('scribe', 'Automatic (recommended)'), description: automaticText() },
	{ value: 'offline', name: t('scribe', 'Only on this device'), description: deviceText() },
	(config.hasServer || settings.transcriptionMode === 'server') && {
		value: 'server',
		name: t('scribe', 'Only on your organization\'s server'),
		description: config.hasServer ? t('scribe', 'Can also tell who is speaking.') : '',
		disabled: !config.hasServer,
	},
].filter(Boolean))

// Browser speech recognition; asked every time because Chrome can turn it off remotely
const speechStatus = ref(null)
const packLanguage = computed(() => mapToBcp47(settings.language))
/**
 * What has become of the click: 'asked', 'late' (nobody knows whether the browser is still loading), 'failed'. Firefox never says
 * that it is loading, so after a while the button can be pressed again.
 */
const packRequest = ref(null)
const packState = computed(() => {
	if (speechStatus.value === 'downloading' || (pack.value?.language === packLanguage.value && pack.value.state === 'loading')) return 'loading'
	if (packRequest.value?.language === packLanguage.value) return packRequest.value.state
	// Asked for before this page was opened
	return speechStatus.value === 'downloadable' && mayLook(packLanguage.value) && wasUnanswered(packLanguage.value) ? 'late' : 'missing'
})
const isLoadingPack = computed(() => ['loading', 'asked'].includes(packState.value))

const whyNotInFirefox = () => t('scribe', 'It may also be switched off in Firefox (Settings > AI controls), or Firefox cannot reach Mozilla.')
async function checkSpeech() {
	const language = packLanguage.value
	if (!mayLook(language)) {
		speechStatus.value = canLoadLanguages() ? 'downloadable' : 'unavailable'
		return
	}
	const status = await checkWebSpeechAvailability(language)
	if (language !== packLanguage.value) return
	// A look that got no answer in time says "unavailable" as well
	if (status === 'unavailable' && needsPack(speechStatus.value)) return
	speechStatus.value = status
}

/** A button that goes, or cannot be pressed any more, takes the focus with it */
const place = ref(null)
async function keepPlace() {
	await nextTick()
	// Chrome takes it from a disabled button only a moment later
	if (place.value && (isNowhere(place.value) || document.activeElement.disabled)) focusOn(place.value)
}

async function installLanguagePack() {
	const language = packLanguage.value
	packRequest.value = { language, state: 'asked' }
	const own = packRequest.value
	stopLooking()
	// Nothing before this: the browser only loads something right after a click
	const work = loadPack(language, { asksAgain: true })
	if (isFirefox()) expectLate(language)
	const show = (state) => { if (own === packRequest.value) packRequest.value.state = state }
	const timer = setTimeout(() => {
		expectLate(language)
		show('late')
	}, LONG_WAIT_MS)
	keepPlace()
	const end = await work
	clearTimeout(timer)
	// After an hour nobody looks any more, but it may still be loading
	if (end !== 'ready') show(end === 'failed' ? 'failed' : 'late')
	// After a "no", nobody looks any more. It would go to Mozilla.
	if (end === 'ready' || !isFirefox()) await checkSpeech()
}

/**
 * A pack that was asked for before the page was opened may come at any time. Less and less often, for an hour, and only while
 * somebody sees the page. After a click in this page nobody has to look: loadPack() tells when it is there.
 */
const FIRST_LOOK_MS = 5000
const LAST_LOOK_MS = 5 * 60_000
const isExpected = () => needsPack(speechStatus.value) && ['late', 'loading'].includes(packState.value)
let nextLook = null
const stopLooking = () => clearTimeout(nextLook)
function goOnLooking(pause = FIRST_LOOK_MS, until = Date.now() + FOLLOW_MS) {
	stopLooking()
	if (isGone || packRequest.value?.language === packLanguage.value || !isExpected() || Date.now() + pause > until) return
	nextLook = setTimeout(async () => {
		if (document.hidden) return // goes on when somebody comes back
		await checkSpeech()
		goOnLooking(Math.min(pause * 2, LAST_LOOK_MS), until)
	}, pause)
}
async function lookAgain() {
	if (document.hidden || !isExpected()) return
	await checkSpeech()
	goOnLooking()
}

/** On a new server, Whisper is missing until an administrator loads it */
const model = ref(null)
/** The user has chosen the better recognition here, see BetterRecognition */
const hasBetter = ref(false)
const isKnown = computed(() => speechStatus.value !== null && model.value !== null && isCached.value !== null)
const expect = (hasBrowser) => isKnown.value
	? expectedEngine(config.provider, settings.transcriptionMode, [
		hasBrowser && Provider.WEBSPEECH,
		model.value !== 'missing' && Provider.TRANSFORMERS,
		config.hasServer && Provider.WHISPERLIVEKIT,
	].filter(Boolean), hasBetter.value)
	: null
const currentEngineId = computed(() => expect(speechStatus.value === 'available'))
/** It would be used if its language pack was there */
const waitsForPack = computed(() => needsPack(speechStatus.value) && expect(true) === Provider.WEBSPEECH)
const needsPackFirst = computed(() => waitsForPack.value && currentEngineId.value === null)
const hasNoEngine = computed(() => isKnown.value && currentEngineId.value === null)
// Whisper model
/** null: not known yet, 'never': this browser keeps nothing, as Firefox in a private window. Then every recording loads it. */
const isCached = ref(null)
const progress = ref(null)
const modelMissing = ref(false)
/**
 * What there is to load, with its size, or that nothing is left. Never both: beside a button to load something, nobody believed
 * the tick. A tab, the computer and the microphone all need the same.
 */
const offersPack = waitsForPack
const usesModel = computed(() => currentEngineId.value === Provider.TRANSFORMERS && isCached.value !== true && !offersPack.value)
const isReady = computed(() => currentEngineId.value !== null && !offersPack.value && !usesModel.value)
const packLabel = computed(() => {
	const size = packMegabytes(packLanguage.value)
	// In Chrome the size stands above it
	return size && !isGoogleChrome() ? t('scribe', 'Load now (up to {size} MB)', { size }) : t('scribe', 'Load now')
})
const nothingText = computed(() => [
	t('scribe', 'There is no speech recognition for {language} in this browser yet.', { language: languageName(settings.language) }),
	isAdmin() ? whisperHelp() : isGoogleChrome() ? t('scribe', 'Ask your administration.') : t('scribe', 'Use Chrome on a computer, or ask your administration.'),
	isSwitchedOff.value && whyNotInFirefox(),
].filter(Boolean).join(' '))

const nothingToDo = () => t('scribe', 'You do not have to do anything.')
const nextLoads = (size) => t('scribe', 'Your next recording loads up to {size} MB, only once.', { size })
const modelLoads = () => isCached.value === 'never'
	? t('scribe', 'Every recording loads up to {size} MB, because this browser does not keep them.', { size: WHISPER_MODEL.megabytes })
	: nextLoads(WHISPER_MODEL.megabytes)
const orNow = () => t('scribe', 'If you do not want to wait then, load it now.')
function missingPackText() {
	if (isGoogleChrome()) return [nothingToDo(), nextLoads(packMegabytes(packLanguage.value)), orNow()]
	if (!packMegabytes(packLanguage.value)) return [nothingToDo(), t('scribe', 'This browser can load its own speech recognition. It may ask you first.')]
	if (currentEngineId.value !== Provider.TRANSFORMERS) return [nothingToDo(), t('scribe', 'With your next recording, your browser loads its speech recognition, and asks you first.')]
	return [
		nothingToDo(),
		isCached.value !== true && modelLoads(),
		t('scribe', 'With the speech recognition of your browser, text appears faster. It asks you before it loads it.'),
	]
}
const packTexts = {
	loading: () => [t('scribe', 'Loading. That can take some minutes, and you can work elsewhere meanwhile.')],
	asked: () => isGoogleChrome()
		? packTexts.loading()
		: [t('scribe', 'Your browser asks whether it may load its speech recognition. Agree there. That can then take some minutes, and you can work elsewhere meanwhile.')],
	late: () => [isGoogleChrome()
		? t('scribe', 'The speech recognition of this browser is not there yet. Maybe it is still loading.')
		: t('scribe', 'The speech recognition of this browser is not there yet. If you have agreed, it is still loading. If you have not seen a question, press the button again.')],
	// "Not now" is no fault, and Firefox gives the same answer if it is blocked or without a connection
	failed: () => [t('scribe', 'The browser has not loaded anything. You can try again at any time.'), isFirefox() ? whyNotInFirefox() : packHelp()],
	missing: missingPackText,
}
/** One paragraph */
const loadText = computed(() => {
	if (!isKnown.value) return []
	let lines = []
	// The page itself loads this one, not the browser
	if (progress.value !== null) lines = [t('scribe', 'Loading. Leave this page open until it is done.')]
	else if (offersPack.value) lines = packTexts[packState.value]()
	else if (usesModel.value) lines = [nothingToDo(), modelLoads(), isCached.value === false && orNow()]
	return lines.length ? [lines.filter(Boolean).join(' ')] : []
})

/** Behind "More about this" */
const isSwitchedOff = computed(() => isFirefox() && speechStatus.value !== null && speechStatus.value !== 'available' && !needsPack(speechStatus.value))
/** The better recognition needs it as well, and has its own button for its files */
const canRemoveModel = computed(() => isCached.value === true && !hasBetter.value && settings.transcriptionMode !== 'server')
const hasMore = computed(() => config.hasServer || config.improvesTranscripts || isSwitchedOff.value || canRemoveModel.value)
async function loadModel() {
	modelMissing.value = false
	progress.value = 0
	keepPlace()
	try {
		await downloadModel(percent => { progress.value = percent })
		isCached.value = true
	} catch (err) {
		error('Could not load model', err)
		modelMissing.value = true
	} finally {
		progress.value = null
	}
}

async function removeModel() {
	await deleteModel()
	isCached.value = false
	keepPlace()
}

watch(() => settings.language, () => {
	speechStatus.value = null
	checkSpeech().then(() => goOnLooking())
	isBetterReady(settings.language).then((is) => { hasBetter.value = is })
})
let isGone = false
onUnmounted(() => {
	isGone = true
	stopLooking()
	document.removeEventListener('visibilitychange', lookAgain)
	document.removeEventListener('visibilitychange', lookOffline)
})
onMounted(async () => {
	document.addEventListener('visibilitychange', lookAgain)
	document.addEventListener('visibilitychange', lookOffline)
	lookOffline()
	checkSpeech().then(() => goOnLooking())
	findModel().then((is) => { model.value = is })
	if (canCacheModels()) await deleteOldModels().catch(() => {})
	await lookAtModels()
})
async function lookAtModels() {
	hasBetter.value = await isBetterReady(settings.language)
	try {
		if (!canCacheModels()) throw new Error('This browser has no cache')
		isCached.value = await isModelCached()
	} catch {
		isCached.value = 'never'
	}
}
</script>

<style scoped>
.field {
	max-width: 640px;
	margin-top: 20px;
}
.field:first-child {
	margin-top: 0;
}
.field h3 {
	margin: 0 0 4px;
	font-size: 16px;
	font-weight: 600;
}
.field__label {
	display: block;
	margin-bottom: 4px;
}
.hint {
	margin-top: 4px;
	color: var(--color-text-maxcontrast);
}
.folder {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 8px;
}
.ready:not(:empty) {
	max-width: 640px;
	margin: 20px 0 8px;
}
.ready:focus-visible {
	outline: 2px solid var(--color-main-text);
	outline-offset: 4px;
	border-radius: var(--border-radius-small);
}
.own-words {
	max-width: 640px;
	margin: 0 0 12px;
}
.words + .own-words {
	margin-top: 12px;
}
.offline {
	max-width: 640px;
	min-height: 24px;
	margin-bottom: 8px;
}
.afterwards {
	max-width: 640px;
	margin-top: 8px;
}
.more {
	max-width: 640px;
	margin-top: 20px;
}
.more summary {
	width: fit-content;
	padding: 6px 0;
	cursor: pointer;
	font-weight: 600;
}
.more h3 {
	margin: 16px 0 4px;
	font-size: 16px;
	font-weight: 600;
}
.more ul {
	list-style: disc;
	padding-inline-start: 20px;
}
.choices {
	max-width: 640px;
	margin: 0;
	padding: 0;
	border: 0;
}
.current {
	display: flex;
	align-items: center;
	gap: 8px;
	font-weight: 600;
}
.progress {
	max-width: 400px;
}
.progress {
	margin-top: 8px;
}
</style>
