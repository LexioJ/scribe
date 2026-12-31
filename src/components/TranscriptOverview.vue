<template>
	<section v-if="overview && !isAlone" ref="root" class="overview" :aria-label="t('scribe', 'Who spoke when')">
		<div class="overview__header">
			<NcButton variant="tertiary" :aria-expanded="String(isOpen)" @click="isOpen = !isOpen">
				<template #icon>
					<component :is="isOpen ? UpIcon : DownIcon" :size="20" />
				</template>
				{{ t('scribe', 'Who spoke when') }}
			</NcButton>
			<span v-if="unnamedCount">{{ unnamedText }}</span>
		</div>
		<div v-if="isOpen" class="overview__body">
			<ul>
				<li
					v-for="person in overview.people"
					:key="person.key"
					class="person"
					:class="{ 'person--timed': showsTimes }"
					:style="{ '--person': color(person.key) }">
					<div class="person__who">
						<NcPopover
							:shown="namingKey === person.key"
							popup-role="dialog"
							placement="bottom-start"
							shift-cross-axis
							@update:shown="isShown => setNaming(person.key, isShown)">
							<template #trigger>
								<button
									type="button"
									class="person__name"
									:data-person="person.key"
									:disabled="!canName"
									:title="person.name"
									:aria-label="t('scribe', 'Change name of {name}', { name: person.name }, undefined, { escape: false, sanitize: false })">
									<PersonAvatar :name="person.name" :user-id="person.userId" :size="28">
										<template v-if="isUnnamed(person.name)" #default>?</template>
									</PersonAvatar>
									<span>{{ person.name }}</span>
									<PencilIcon v-if="canName" :size="16" />
								</button>
							</template>
							<PersonForm
								class="person__form"
								:label="t('scribe', 'Who is this?')"
								:initial-name="isUnnamed(person.name) ? '' : person.name"
								:voice="canBeMe && !isMe(person) ? person.name : null"
								:people="listChoices(overview.people, known).filter(other => !isSamePerson(person, other) && !isUnnamed(other.name))"
								@submit="(name, user) => assign(person, name, user)"
								@cancel="cancelNaming(person.key)"
								@focusin="focusForm">
								<p v-if="quoteOf(person)" class="person__quote"><q>{{ quoteOf(person) }}</q></p>
							</PersonForm>
						</NcPopover>
						<!-- Beside the way to any other name. The column keeps its width, so nothing moves when it goes. -->
						<button v-if="offersMe && isUnnamed(person.name)" type="button" class="person__me" :data-me="person.key" :disabled="!canName" :aria-label="`${t('scribe', 'That\'s me')}: ${person.name}`" @click="assignMe(person)">{{ t('scribe', 'That\'s me') }}</button>
					</div>
					<template v-if="showsTimes">
						<span class="person__share" aria-hidden="true"><span :style="{ width: `${person.percent}%` }" /></span>
						<span class="person__time">{{ duration(person.seconds) }} · {{ person.percent || '< 1' }} %</span>
					</template>
					<!-- One tab stop per person; the arrow keys go through the sections -->
					<span
						class="person__lane"
						role="group"
						:aria-label="t('scribe', 'When {name} spoke', { name: person.name }, undefined, { escape: false, sanitize: false })"
						@mousemove="event => pointed = sectionUnder(event, person)"
						@mouseleave="pointed = null"
						@click="event => jumpTo(sectionUnder(event, person))"
						@keydown.left.prevent="move($event, -1)"
						@keydown.right.prevent="move($event, 1)">
						<button
							v-for="(section, i) in person.sections"
							:key="section.index"
							type="button"
							:tabindex="i === 0 ? 0 : -1"
							:class="{ 'is-pointed': pointed?.index === section.index, 'is-chosen': chosen?.index === section.index }"
							:style="{ insetInlineStart: position(section.start), width: position(section.end - section.start) }"
							:aria-label="t('scribe', 'Go to {time}', { time: formatTimestamp(section.start) })"
							@focus="pointed = section"
							@blur="pointed = null"
							@click.stop="jumpTo($event.detail ? sectionUnder($event, person) : section)" />
					</span>
				</li>
			</ul>
			<div class="overview__axis" :class="{ 'overview__axis--timed': showsTimes }" aria-hidden="true">
				<span>{{ formatTimestamp(0) }}</span>
				<span>{{ formatTimestamp(overview.seconds) }}</span>
			</div>
			<div class="overview__spoken" aria-live="polite">
				<template v-if="shown">
					<strong>{{ shown.name }}, {{ formatTimestamp(shown.start) }} – {{ formatTimestamp(shown.end) }}</strong>
					<p><q>{{ shorten(shown.text, 400) }}</q></p>
				</template>
				<p v-else>{{ hint }}</p>
			</div>
			<p v-if="showsTimes" class="overview__note">{{ t('scribe', 'Approximate, calculated from the times in the transcript. Only shown here, not stored.') }}</p>
		</div>
	</section>
</template>

<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcPopover } from '@nextcloud/vue'
import { useIsDarkTheme } from '@nextcloud/vue/composables/useIsDarkTheme'
import DownIcon from 'vue-material-design-icons/ChevronDown.vue'
import UpIcon from 'vue-material-design-icons/ChevronUp.vue'
import PencilIcon from 'vue-material-design-icons/PencilOutline.vue'
import PersonAvatar from './PersonAvatar.vue'
import PersonForm from './PersonForm.vue'
import { currentPerson } from '../utils/currentPerson.js'
import { focusOn } from '../utils/focus.js'
import { isSamePerson, isUnnamed, listChoices, sectionAt, summarize } from '../utils/overview.js'
import { withPrimary } from '../utils/personColors.js'
import { shorten } from '../utils/shorten.js'
import { markSection } from '../utils/showPassage.js'
import { formatTimestamp, personKey } from '../utils/transcriptDocument.js'
import { offerUndo, tellError } from '../utils/tell.js'

const props = defineProps({
	/** Element around the text editor */
	document: { type: Object, required: true },
	/** Sections of the open transcript, see listSections() */
	getSections: { type: Function, required: true },
	getElement: { type: Function, required: true },
	/** Returns a function that takes it back, or null */
	namePerson: { type: Function, required: true },
	/** Everybody who was entered for this recording: [{ name, userId }] */
	known: { type: Array, default: () => [] },
	/** Open from the start, if there is room. Otherwise only if several people have no name. */
	startsOpen: { type: Boolean, default: false },
	/** Whether the admin allows to show how long people spoke */
	showsTimes: { type: Boolean, default: false },
	/** Not after reading along, or if somebody may only read it */
	canBeMe: { type: Boolean, default: true },
	/** False while a better text is on its way, which would not replace a changed one */
	canName: { type: Boolean, default: true },
})

/** How many people the transcript names */
const emit = defineEmits(['people'])

const REFRESH_MS = 500
/** So much of the text has to stay visible, otherwise nobody would find it in a small window */
const MIN_TEXT_PX = 200
// In this order neighbours stay distinguishable for color-blind people. More
// people are grey; every row has a name, so color is never the only hint.
const COLORS = {
	light: ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
	dark: ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'],
}
const isDark = useIsDarkTheme()
const palette = computed(() => withPrimary(COLORS[isDark.value ? 'dark' : 'light']))
const color = (key) => palette.value[colorIndex.get(key)] ?? 'var(--color-text-maxcontrast)'
/** Everyone keeps their color when others are joined */
const colorIndex = new Map()

const root = ref(null)
const isOpen = ref(null)
const overview = shallowRef(null)
const pointed = shallowRef(null)
const chosen = shallowRef(null)
const namingKey = ref(null)
const shown = computed(() => pointed.value ?? chosen.value)

/** One voice without a name: a name can be given in the text, and there is nothing to compare */
const isAlone = computed(() => overview.value.people.length === 1 && isUnnamed(overview.value.people[0].name))

const unnamedCount = computed(() => overview.value.people.filter(({ name }) => isUnnamed(name)).length)
const unnamedText = computed(() => props.canName
	? t('scribe', 'Without a name so far: {count}', { count: unnamedCount.value })
	: t('scribe', 'You can enter names as soon as the more accurate text is ready.'))
const hint = computed(() => props.canName && unnamedCount.value
	? t('scribe', 'Click the timeline to see what was said there. Then click the person on the left and say who it is.')
	: t('scribe', 'Click the timeline to see what was said there.'))

let last = ''
function refresh() {
	const sections = props.getSections().map((section, index) => ({ ...section, index }))
	const now = JSON.stringify(sections)
	if (now === last) return
	last = now
	pointed.value = null
	chosen.value = sections.find(({ start, key }) => start === chosen.value?.start && key === chosen.value.key) ?? null
	const summary = summarize(sections)
	const keys = summary?.people.map(({ key }) => key) ?? []
	for (const key of [...colorIndex.keys()]) if (!keys.includes(key)) colorIndex.delete(key)
	for (const key of keys) {
		if (colorIndex.has(key)) continue
		const used = new Set(colorIndex.values())
		let index = 0
		while (used.has(index)) index++
		colorIndex.set(key, index)
	}
	overview.value = summary
	emit('people', keys.length)
	if (!summary || isOpen.value !== null) return
	// Nobody should have to look for the place to enter names
	isOpen.value = unnamedCount.value > 1
	if (props.startsOpen && !isOpen.value) openIfRoom()
}

async function openIfRoom() {
	isOpen.value = true
	await nextTick()
	const bottom = root.value?.getBoundingClientRect().bottom ?? 0
	if (window.innerHeight - bottom < MIN_TEXT_PX) isOpen.value = false
}

let timer = null
// The page changes with every edit, also when the editor itself is replaced
const observer = new MutationObserver(() => {
	timer ??= setTimeout(() => {
		timer = null
		refresh()
	}, REFRESH_MS)
})
onMounted(() => {
	refresh()
	observer.observe(props.document, { childList: true, characterData: true, subtree: true })
})
onBeforeUnmount(() => {
	observer.disconnect()
	clearTimeout(timer)
})

const position = (seconds) => `${seconds / overview.value.seconds * 100}%`

function duration(seconds) {
	return seconds < 60
		? t('scribe', '{seconds} sec', { seconds })
		: t('scribe', '{minutes} min', { minutes: Math.round(seconds / 60) })
}


/** The chosen place if it is from this person, otherwise their longest section */
function quoteOf(person) {
	const section = person.sections.find(({ index }) => index === chosen.value?.index)
		?? person.sections.reduce((best, other) => other.text.length > best.text.length ? other : best)
	return shorten(section.text, 160)
}

/** Short sections are only a pixel wide, so the closest one counts */
function sectionUnder(event, person) {
	const lane = event.currentTarget.closest('.person__lane')
	const { left, width } = lane.getBoundingClientRect()
	const share = (event.clientX - left) / width
	const isRightToLeft = getComputedStyle(lane).direction === 'rtl'
	return sectionAt(person.sections, (isRightToLeft ? 1 - share : share) * overview.value.seconds)
}

function move(event, step) {
	const buttons = [...event.currentTarget.children]
	buttons[buttons.indexOf(event.target) + step]?.focus()
}

function jumpTo(section) {
	chosen.value = section
	// Read again: the text may have moved since the last refresh
	const now = props.getSections()[section.index]
	const element = now && props.getElement(now)
	if (!element) return
	const isCalm = matchMedia('(prefers-reduced-motion: reduce)').matches
	element.scrollIntoView({ block: 'center', behavior: isCalm ? 'auto' : 'smooth' })
	markSection(element)
}

function setNaming(key, isShown) {
	if (isShown && props.canName) {
		namingKey.value = key
		isOpening = true
	}
	else if (namingKey.value === key) namingKey.value = null
}

/** The form is mounted before it is visible, and only then can it take the focus: when the popover puts it anywhere in there, see SectionPerson */
let isOpening = false
function focusForm() {
	if (!isOpening) return
	isOpening = false
	setTimeout(() => document.querySelector('.person__form input')?.select())
}

function focusPerson(key) {
	focusOn([...root.value?.querySelectorAll('[data-person]') ?? []].find(({ dataset }) => dataset.person === key))
}

function cancelNaming(key) {
	namingKey.value = null
	focusPerson(key)
}

const me = currentPerson()
const isMe = (person) => me !== null && isSamePerson(person, me)
/** Once they have their voice, the list stays calm. If the server takes them for two, the form for a name still offers it. */
const offersMe = computed(() => props.canBeMe && me !== null && !overview.value.people.some(isMe))
const assignMe = (person) => assign(person, me.name, { id: me.userId })

async function assign(person, name, user) {
	namingKey.value = null
	const wanted = { name, userId: user?.id ?? null }
	const key = personKey(wanted)
	if (key === person.key) return focusPerson(key)
	const place = overview.value.people.indexOf(person)
	const isJoined = overview.value.people.some(other => other.key === key)
	const takeBack = props.namePerson(person.key, wanted)
	if (!takeBack) {
		tellError(t('scribe', 'The name could not be changed.'))
		return
	}
	if (!isJoined) colorIndex.set(key, colorIndex.get(person.key))
	refresh()
	await nextTick()
	// On to the next voice without a name, also from the last one to the first
	const { people } = overview.value
	const next = [...people.slice(place + 1), ...people].find(({ name }) => isUnnamed(name))
	focusPerson(next?.key ?? key)
	const names = { old: person.name, name }
	const plain = { escape: false, sanitize: false }
	offerUndo(isJoined
		? t('scribe', '{old} and {name} are now one person', names, undefined, plain)
		: t('scribe', '{old} is now {name}', names, undefined, plain), () => {
		if (!takeBack()) tellError(t('scribe', 'The text has been changed since. Use undo in the text instead.'))
		refresh()
		if (document.activeElement?.closest('.toastify')) nextTick(() => focusPerson(person.key))
	})
}
</script>

<style scoped>
/* Quotation marks of the language; Nextcloud resets them */
q {
	quotes: auto;
}
q::before {
	content: open-quote;
}
q::after {
	content: close-quote;
}
.overview {
	padding: 4px 24px 4px 48px;
	border-bottom: 1px solid var(--color-border);
}
.overview__body {
	padding: 4px 8px 8px;
}
.overview ul {
	/* The transcript below stays visible, however many people there are */
	max-height: 40vh;
	overflow-y: auto;
	/* A shadow at the edge where the list goes on */
	background:
		linear-gradient(var(--color-main-background) 30%, transparent) top / 100% 24px local,
		linear-gradient(transparent, var(--color-main-background) 70%) bottom / 100% 24px local,
		linear-gradient(var(--color-box-shadow), transparent) top / 100% 8px scroll,
		linear-gradient(transparent, var(--color-box-shadow)) bottom / 100% 8px scroll;
	background-repeat: no-repeat;
}
.person {
	display: grid;
	/* Room for "Person 12" and the button beside it. Always the same, so nothing moves when that goes. */
	grid-template-columns: 264px minmax(0, 1fr);
	align-items: center;
	gap: 0 12px;
	min-height: 36px;
}
.person--timed {
	grid-template-columns: 264px 80px 120px minmax(0, 1fr);
}
.person__who {
	display: flex;
	align-items: center;
	gap: 4px;
	min-width: 0;
}
.person__who > :first-child {
	flex: 1;
	min-width: 0;
}
.person__me {
	flex: none;
	min-height: 28px;
	margin: 0;
	padding: 2px 8px;
	font-size: 13px;
	white-space: nowrap;
}
.person__name {
	display: flex;
	align-items: center;
	gap: 8px;
	width: 100%;
	min-height: 34px;
	margin: 0;
	padding: 2px 6px 2px 4px;
	border: 0;
	background: transparent;
	color: var(--color-main-text);
	font-weight: 600;
	text-align: start;
}
.person__name:hover:enabled {
	background: var(--color-background-hover);
}
.person__name:disabled {
	opacity: 1;
	cursor: default;
}
.person__name > span:not(.avatar) {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.person__name :deep(.material-design-icon) {
	color: var(--color-text-maxcontrast);
}
.person__name :deep(.avatar) {
	border-radius: 50%;
	box-shadow: 0 0 0 2px var(--person);
}
.person__form {
	width: min(360px, 90vw);
}
.person__quote {
	color: var(--color-text-maxcontrast);
	overflow-wrap: anywhere;
}
.person__share {
	height: 8px;
	border-radius: 4px;
	background: var(--color-background-dark);
}
.person__share span {
	display: block;
	height: 100%;
	border-radius: 4px;
	background: var(--person);
}
.person__time {
	font-variant-numeric: tabular-nums;
}
.person__lane {
	position: relative;
	height: 24px;
	cursor: pointer;
}
.person__lane::before {
	content: '';
	position: absolute;
	inset: 50% 0 auto;
	border-top: 1px solid var(--color-border);
}
.person__lane button {
	position: absolute;
	top: 5px;
	height: 14px;
	min-width: 2px;
	min-height: 0;
	margin: 0;
	padding: 0;
	border: 0;
	border-radius: 2px;
	background: var(--person);
	cursor: pointer;
}
.person__lane button.is-pointed {
	top: 1px;
	height: 22px;
}
.person__lane button.is-chosen {
	top: 1px;
	height: 22px;
	outline: 2px solid var(--color-main-text);
	outline-offset: 1px;
}
.person__lane button:focus-visible {
	outline: 2px solid var(--color-main-text);
	outline-offset: 1px;
}
.overview__header {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 0 12px;
}
.overview__header span:last-child {
	color: var(--color-text-maxcontrast);
}
.overview__axis {
	display: flex;
	justify-content: space-between;
	margin-inline-start: 276px;
	color: var(--color-text-maxcontrast);
	font-variant-numeric: tabular-nums;
}
.overview__axis--timed {
	margin-inline-start: 500px;
}
.overview__spoken {
	/* Always the same height, so that nothing jumps while pointing */
	height: 4.6em;
	margin-top: 4px;
	overflow-y: auto;
}
.overview__spoken p {
	max-width: 100ch;
}
.overview__note {
	margin-top: 4px;
	color: var(--color-text-maxcontrast);
}
@media (max-width: 1000px) {
	.person,
	.person--timed {
		grid-template-columns: minmax(0, 1fr);
		padding-bottom: 4px;
	}
	.person--timed {
		grid-template-columns: minmax(0, 1fr) 80px auto;
	}
	.person__lane {
		grid-column: 1 / -1;
	}
	.overview__axis {
		margin-inline-start: 0;
	}
}
/* On a phone, the times would leave no room for the name beside the button */
@media (max-width: 600px) {
	.person--timed {
		grid-template-columns: 80px minmax(0, 1fr);
	}
	.person--timed .person__who {
		grid-column: 1 / -1;
	}
}
</style>
