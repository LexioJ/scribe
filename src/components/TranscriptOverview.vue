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
		<div v-if="isOpen" ref="body" class="overview__body" :style="{ '--lane-start': `${edges.start}px`, '--lane-end': `${edges.end}px`, '--scroll-bar': `${scrollBar}px` }" @keydown.tab="followOrder">
			<TopicLane ref="lane" :topics="topics" :seconds="seconds" :now="place" :length-of="lengthOf" :can-begin="canEditTopics" :class="{ 'overview__divided': topics.length }" @point="topic => pointedTopic = topic" @choose="topic => jumpToTopic(topic)" @begin="beginNext">
				<ul ref="list">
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
									class="person__form person-form--beside"
									:label="t('scribe', 'Who is this?')"
									:initial-name="isUnnamed(person.name) ? '' : person.name"
									:voice="canBeMe && !isMe(person) ? person.name : null"
									:people="listChoices(overview.people, known).filter(other => !isSamePerson(person, other) && !isUnnamed(other.name))"
									@submit="(name, user) => assign(person, name, user)"
									@cancel="cancelNaming(person.key)"
									@focusin="focusForm">
									<p v-if="quoteOf(person)" class="person__quote"><q>{{ quoteOf(person) }}</q></p>
									<!-- A name is often known by the voice. Another passage also shows whether two people were taken for one. -->
									<div v-if="playback" class="person__hear">
										<HearButton ref="hearButton" :from="passageOf(person).start" :to="passageOf(person).end" />
										<NcButton v-if="playback.hasTimes.value && person.sections.length > 1" variant="tertiary" @click="hearAnother()">{{ t('scribe', 'Another passage') }}</NcButton>
									</div>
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
								:data-section="section.index"
								:tabindex="i === 0 ? 0 : -1"
								:class="{ 'is-pointed': pointed?.index === section.index, 'is-chosen': chosen?.index === section.index, 'is-now': now?.index === section.index }"
								:style="{ insetInlineStart: position(section.start), width: position(section.end - section.start) }"
								:aria-label="t('scribe', 'Go to {time}', { time: formatTimestamp(section.start) })"
								@focus="pointed = section"
								@blur="pointed = null"
								@click.stop="jumpTo($event.detail ? sectionUnder($event, person) : section)" />
						</span>
					</li>
				</ul>
			</TopicLane>
			<div class="overview__axis" aria-hidden="true">
				<span>{{ formatTimestamp(0) }}</span>
				<span>{{ formatTimestamp(Math.floor(seconds)) }}</span>
			</div>
			<div ref="field" class="overview__spoken" aria-live="polite">
				<form v-if="naming && canEditTopics" class="overview__form" @submit.prevent="saveTopic" @keydown.esc.stop.prevent="closeForm">
					<label :for="fieldId">{{ naming.topic ? t('scribe', 'Name of the topic') : naming.place ? labelOf(naming.place) : t('scribe', 'Name of the topic that begins at {time}, {name}', { time: formatTimestamp(naming.section.start), name: naming.section.name }, undefined, plain) }}<small v-if="naming.place?.isPassage">{{ whyPassage() }}</small></label>
					<TopicField :id="fieldId" :key="naming.key" ref="titleField" v-model="naming.title" :choices="naming.choices" />
					<button type="submit">{{ isSaving ? t('scribe', 'Saving …') : t('scribe', 'Save') }}</button>
					<button type="button" @click="closeForm">{{ t('scribe', 'Cancel') }}</button>
				</form>
				<!-- While somebody only looks at it, a screen reader has read its name already -->
				<div v-else-if="shownTopic" :aria-hidden="shownTopic === chosenTopic ? undefined : 'true'">
					<strong>{{ shownTopic.title }}</strong>
					<template v-if="canEditTopics && shownTopic === chosenTopic">
						<button type="button" class="overview__action" @click="openForm({ topic: shownTopic, title: shownTopic.own })">{{ t('scribe', 'Rename') }}</button>
						<button type="button" class="overview__action" @click="removeTopic(shownTopic)">{{ t('scribe', 'Remove') }}</button>
						<!-- Both are always there, in the same place: the next click is the next sentence. Not "disabled", because that takes the focus away. -->
						<template v-if="moveTopic">
							<button v-for="(label, direction) in stepLabels(reach.isPassage)" :key="direction" type="button" class="overview__action" :data-step="direction" :aria-disabled="String(!reach[direction])" :title="stepHint(reach, direction)" @click="stepHere(direction)">{{ label }}</button>
						</template>
					</template>
					<p>{{ timesOf(shownTopic) }}</p>
				</div>
				<template v-else-if="shown">
					<strong>{{ shown.name }}, {{ formatTimestamp(shown.start) }} – {{ formatTimestamp(shown.end) }}</strong>
					<button v-if="canEditTopics && shown === chosen && !beginsTopic(shown)" type="button" class="overview__action" @keydown.esc.stop.prevent="goBack" @click="beginAt({ section: shown })">{{ t('scribe', 'Topic begins here') }}</button>
					<!-- A click on a bar only goes there: nothing plays without a clear wish -->
					<HearButton v-if="shown === chosen" class="overview__hear" :from="shown.start" :to="shown.end" :says-none="false" />
					<p><q>{{ shorten(shown.text, 400) }}</q></p>
				</template>
				<p v-else>{{ notice || hint }}</p>
			</div>
			<p v-if="showsTimes" class="overview__note">{{ t('scribe', 'Approximate, calculated from the times in the transcript. Only shown here, not stored.') }}</p>
		</div>
	</section>
</template>

<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, useId, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { NcButton, NcPopover } from '@nextcloud/vue'
import { useIsDarkTheme } from '@nextcloud/vue/composables/useIsDarkTheme'
import DownIcon from 'vue-material-design-icons/ChevronDown.vue'
import UpIcon from 'vue-material-design-icons/ChevronUp.vue'
import PencilIcon from 'vue-material-design-icons/PencilOutline.vue'
import HearButton from './HearButton.vue'
import PersonAvatar from './PersonAvatar.vue'
import PersonForm from './PersonForm.vue'
import TopicField from './TopicField.vue'
import TopicLane from './TopicLane.vue'
import { cleanTitle } from '../utils/agendaDocument.js'
import { currentPerson } from '../utils/currentPerson.js'
import { focusOn, isWithMouse } from '../utils/focus.js'
import { isSamePerson, isUnnamed, listChoices, sectionAt, summarize } from '../utils/overview.js'
import { scrollerOf } from '../utils/keepPlace.js'
import { withPrimary } from '../utils/personColors.js'
import { shorten } from '../utils/shorten.js'
import { bringUp, coverOf } from '../utils/bringUp.js'
import { markElement, markSection } from '../utils/showPassage.js'
import { formatTimestamp, personKey } from '../utils/transcriptDocument.js'
import { offerUndo, tellError } from '../utils/tell.js'
import { labelOf, stepHint, stepLabels, tellAdded, tellStep, whyNoStep, whyNoTopic, whyPassage, whyTaken } from '../utils/topicMoveWords.js'
import { measureTopics, NO_CHOICES, proposalOf } from '../utils/topics.js'
import { SHARED } from '../utils/topicSteps.js'

const props = defineProps({
	/** Element around the text editor */
	document: { type: Object, required: true },
	/** Sections of the open transcript, see listSections() */
	getSections: { type: Function, required: true },
	getElement: { type: Function, required: true },
	/** () => the place of the cursor in what was said, see findTopicPlace(), or null */
	getPlace: { type: Function, default: () => null },
	/** (pos) => the agenda, see readChoices() */
	getChoices: { type: Function, default: () => NO_CHOICES },
	/** (place, title), see addTopicAt() in useSession */
	addTopicAt: { type: Function, default: null },
	/** Headings that divide the transcript, see listTopics() */
	getTopics: { type: Function, default: () => [] },
	/** (change, topic or section, title), see changeTopic() in useTextEditor. Without it nobody can change them. */
	changeTopic: { type: Function, default: null },
	/** (topic, direction), see moveTopic() in useSession */
	moveTopic: { type: Function, default: null },
	/** (topic) => { earlier, later }, see getTopicReach() in useTextEditor */
	getReach: { type: Function, default: () => ({ earlier: true, later: true }) },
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
	/** The section that is heard right now, see useFollowSound() */
	heard: { type: Object, default: null },
	/** The document is closed for a moment, for a new title or a better text. Everything stays as it is. */
	isAway: { type: Boolean, default: false },
	/** Around the slider of the player. The bars begin and end where the slider does, so the line stands exactly below its handle. */
	track: { type: Object, default: null },
	/** How much later the slider begins already, see `scale` below */
	indent: { type: Number, default: 0 },
})

/** people: how many the transcript names. seek: somebody has chosen what was said at this time. scale: { seconds, indent, isNarrow } for the slider */
const emit = defineEmits(['people', 'seek', 'scale'])
const playback = inject('scribePlayback', null)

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

const topics = shallowRef([])
const pointedTopic = shallowRef(null)
const chosenTopic = shallowRef(null)
/** What the mouse is on comes first, and otherwise what was clicked last. Only that can be changed: the way to the buttons leads over the bars. */
const shownTopic = computed(() => {
	if (pointedTopic.value) return pointedTopic.value.index === chosenTopic.value?.index ? chosenTopic.value : pointedTopic.value
	return pointed.value ? null : chosenTopic.value
})
/** The form below the timeline: { topic } to rename one, { section } to begin one there, and the title. isNext: with "New topic" */
const naming = ref(null)
const canEditTopics = computed(() => props.changeTopic !== null && props.canName)
const beginsTopic = ({ pos }) => topics.value.some(({ section }) => section === pos)
const lane = ref(null)
const field = ref(null)
const titleField = ref(null)
const fieldId = useId()

/** One voice without a name: a name can be given in the text, and there is nothing to compare */
const isAlone = computed(() => overview.value.people.length === 1 && isUnnamed(overview.value.people[0].name))

const unnamedCount = computed(() => overview.value.people.filter(({ name }) => isUnnamed(name)).length)
const unnamedText = computed(() => props.canName
	? t('scribe', 'Without a name so far: {count}', { count: unnamedCount.value })
	: t('scribe', 'You can enter names as soon as the more accurate text is ready.'))
const hint = computed(() => props.canName && unnamedCount.value
	? t('scribe', 'Click the timeline to see what was said there. Then click the person on the left and say who it is.')
	: topics.value.length ? t('scribe', 'Click the timeline or a topic to go to that place in the text.') : t('scribe', 'Click the timeline to see what was said there.'))

let last = ''
function refresh() {
	if (props.isAway) return
	const sections = props.getSections().map((section, index) => ({ ...section, index }))
	const divided = props.getTopics()
	const now = JSON.stringify([sections, divided])
	if (now === last) return
	last = now
	pointed.value = null
	chosen.value = sections.find(({ start, key }) => start === chosen.value?.start && key === chosen.value.key) ?? null
	const summary = summarize(sections)
	topics.value = measureTopics(divided, summary?.seconds ?? 0)
	pointedTopic.value = null
	chosenTopic.value = topics.value.find(({ start, title }) => start === chosenTopic.value?.start && title === chosenTopic.value.title)
		// Somebody is typing in its heading
		?? (isFromText.value && topics.value.find(({ start, index }) => start === chosenTopic.value?.start && index === chosenTopic.value.index)) ?? null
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
watch(() => props.isAway, refresh)
onMounted(() => {
	refresh()
	observer.observe(props.document, { childList: true, characterData: true, subtree: true })
})
onBeforeUnmount(() => {
	observer.disconnect()
	clearTimeout(timer)
})

/** How wide the scroll bar of the list is: the lines over it have to end where the bars do */
const list = ref(null)
const scrollBar = ref(0)
const sizes = window.ResizeObserver && new ResizeObserver(() => {
	scrollBar.value = list.value ? list.value.offsetWidth - list.value.clientWidth : 0
	measureTrack()
})
watch([list, root, () => props.track], (elements) => {
	sizes?.disconnect()
	for (const element of elements) if (element) sizes?.observe(element)
}, { flush: 'post', immediate: true })

/**
 * The longer one of text and sound, so that both ends can be reached: the last sentence is often the important one. The length of the sound
 * is known as soon as its file is loaded, and stays while that gets another name.
 */
const soundSeconds = ref(0)
watch(() => playback?.hasTimes.value ? playback.seconds?.value ?? null : 0, (now) => { if (now !== null) soundSeconds.value = now }, { immediate: true })
const seconds = computed(() => Math.max(overview.value?.seconds ?? 0, soundSeconds.value))
const position = (at) => `${at / seconds.value * 100}%`
/** Also before the first word: the handle of the slider stands there as well */
const place = computed(() => playback?.hasTimes.value && (now.value || playback.isUsed?.value) ? playback.position.value : null)

/** Half the handle of the slider: at its beginning and at its end, the middle of it is so far from the edge */
const HANDLE_PX = 8
const BODY_PX = 8
/** Below this, the names stand above the bars instead of beside them, see the style */
const WIDE_PX = 1000
const NAMES_PX = 276
/** Beside the buttons of the player too little is left for the slider, and so for the bars: there it has a line of its own */
const NARROW_PX = 900
const NAMES_TIMED_PX = 500
/** Where the bars begin and end, from the edges of the timeline */
const edges = ref({ start: 0, end: 0 })
function measureTrack() {
	if (!root.value) return
	const names = window.innerWidth <= WIDE_PX ? 0 : props.showsTimes ? NAMES_TIMED_PX : NAMES_PX
	// Of a dictation that went on, each part has a slider of its own
	if (!props.track || !playback?.hasTimes.value || !overview.value || isAlone.value) {
		edges.value = { start: names, end: scrollBar.value }
		return emit('scale', null)
	}
	const style = getComputedStyle(root.value)
	const box = root.value.getBoundingClientRect()
	const slider = props.track.getBoundingClientRect()
	const isRightToLeft = style.direction === 'rtl'
	const start = (isRightToLeft ? box.right - slider.right : slider.left - box.left) - parseFloat(style.paddingInlineStart) - BODY_PX + HANDLE_PX
	const end = (isRightToLeft ? slider.left - box.left : box.right - slider.right) - parseFloat(style.paddingInlineEnd) - BODY_PX + HANDLE_PX
	edges.value = { start, end: Math.max(end, scrollBar.value) }
	// Where the names need more room than the buttons of the player, the slider begins later
	emit('scale', { seconds: seconds.value, isNarrow: box.width < NARROW_PX, indent: Math.max(0, Math.ceil(names - start + props.indent)) })
}
watch([seconds, () => playback?.hasTimes.value], measureTrack, { flush: 'post' })
onBeforeUnmount(() => {
	sizes?.disconnect()
	emit('scale', null)
})

function duration(seconds) {
	return seconds < 60
		? t('scribe', '{seconds} sec', { seconds })
		: t('scribe', '{minutes} min', { minutes: Math.round(seconds / 60) })
}
const lengthOf = ({ start, end }) => duration(end - start)

function timesOf({ same }) {
	const about = (value) => t('scribe', 'about {value}', { value })
	const times = same.map(({ start, end, isAbout }) => `${isAbout ? about(formatTimestamp(start)) : formatTimestamp(start)} – ${formatTimestamp(end)}`).join(', ')
	const total = about(duration(same.reduce((sum, { start, end }) => sum + end - start, 0)))
	return `${times} · ${same.length > 1 ? t('scribe', '{duration} in total', { duration: total }) : total}`
}

const now = computed(() => props.heard && overview.value?.people.flatMap(({ sections }) => sections).find(({ start, key }) => start === props.heard.start && key === props.heard.key))

/** Which passage the form is about: how often somebody has asked for another one */
const others = ref(0)
/** The chosen place if it is from this person, otherwise their longest section, and then the next longest */
function passageOf(person) {
	const longest = person.sections.toSorted((a, b) => b.text.length - a.text.length)
	const own = person.sections.find(({ index }) => index === chosen.value?.index)
	const ordered = own ? [own, ...longest.filter(section => section !== own)] : longest
	return ordered[others.value % ordered.length]
}
const quoteOf = (person) => shorten(passageOf(person).text, 160)
const hearButton = ref(null)
/** What was heard before does not say it, so the next one plays at once */
async function hearAnother() {
	others.value++
	await nextTick()
	;[hearButton.value].flat()[0]?.play()
}

/** Short sections are only a pixel wide, so the closest one counts */
function sectionUnder(event, person) {
	const lane = event.currentTarget.closest('.person__lane')
	const { left, width } = lane.getBoundingClientRect()
	const share = (event.clientX - left) / width
	const isRightToLeft = getComputedStyle(lane).direction === 'rtl'
	return sectionAt(person.sections, (isRightToLeft ? 1 - share : share) * seconds.value)
}

function move(event, step) {
	const buttons = [...event.currentTarget.children]
	buttons[buttons.indexOf(event.target) + step]?.focus()
}

/** Where the sound brings a section to as well, see useFollowSound(): with "Play" nothing moves. A heading a little higher, so that its first section stands there. */
const SECTION_AT = .3
const TOPIC_AT = .2
/** One mark at a time: with a sound, the block behind the section it stands at now is enough */
const isMarkedBySound = () => Boolean(playback?.hasTimes.value)
function jumpTo(section) {
	isFromText.value = false
	chosen.value = section
	lastPlace = 'bar'
	emit('seek', section.start, section.index)
	chosenTopic.value = null
	// Read again: the text may have moved since the last refresh
	const now = props.getSections()[section.index]
	const element = now && props.getElement(now)
	if (!element) return
	bringUp(element, SECTION_AT)
	if (!isMarkedBySound()) markSection(element)
}

function jumpToTopic(topic, isAgain = false) {
	isFromText.value = false
	chosen.value = lastPlace = null
	if (!isAgain) wasWithMouse = isWithMouse()
	chosenTopic.value = topic
	// The first section below its heading is what is heard next
	const sections = props.getSections()
	emit('seek', topic.start, sections.findIndex(({ pos }) => pos === topic.section))
	const now = props.getTopics()[topic.index]
	const element = now && props.getElement(now)
	if (!element) return
	// The next click is the next sentence
	bringUp(element, TOPIC_AT, { keeps: isAgain ? field.value : null })
	if (!isMarkedBySound()) markElement(element)
}

/**
 * The cursor stands in the heading of a topic: it is the chosen one here as well, without anything moving and without the sound going there.
 * It stays as long as the cursor does, see TopicHere.
 */
const isFromText = ref(false)
/** { back, resume, goOn, moved, removed }, see TopicHere: the way back into the text */
let way = null
function chooseInText(topic, wayBack = null) {
	if (!topic) {
		if (isFromText.value) leaveTopic()
		return
	}
	refresh()
	const same = topics.value.filter(({ own, start }) => own === topic.own && start === topic.start)
	const found = same.find(({ pos }) => pos === topic.pos) ?? same[0]
	if (!found || naming.value) return
	notice.value = ''
	chosen.value = null
	chosenTopic.value = found
	isFromText.value = true
	way = wayBack
}

/**
 * A topic is only the chosen one as long as somebody is busy with it, otherwise its name and its buttons would stand there for ever, and
 * it looks as if nothing else could be done. So it goes with Esc, with a click anywhere else, and if the sound goes somewhere else.
 */
function leaveTopic() {
	notice.value = ''
	chosenTopic.value = null
	isFromText.value = false
}
function onClick({ target }) {
	// Beside its heading stands the same as here. If somebody else has moved it there may be none any more.
	if (isFromText.value && chosenTopic.value && (target.closest?.('.topic-here, .topic-here__form, .overview__header') || props.getElement(chosenTopic.value)?.contains(target))) return
	// "Undo" belongs to what was just done, and a short click beside the buttons is none into something else
	if (target.closest?.('.toastify') || (chosenTopic.value && field.value?.contains(target))) return
	leaveTopic()
}
function onKey({ key }) {
	// The form has an Esc of its own
	if (key !== 'Escape' || naming.value || !(chosenTopic.value || notice.value)) return
	if (isFromText.value) {
		if (field.value?.contains(document.activeElement)) way?.back()
		return
	}
	const isBeside = field.value?.contains(document.activeElement)
	const back = findChosen()
	leaveTopic()
	if (!isBeside) return
	// At the heading its name is always shown
	wasWithMouse ? lane.value?.focusBegin() : focusOn(back)
}
/** How the topic was chosen. Esc itself is a key. */
let wasWithMouse = false
/** Nobody hears exactly the second at which it begins */
const AROUND_S = 2
watch(() => playback?.hasTimes.value ? playback.position.value : null, (now) => {
	const topic = chosenTopic.value
	if (now !== null && topic && !naming.value && !isFromText.value && (now < topic.start - AROUND_S || now > topic.end + AROUND_S)) leaveTopic()
}, { flush: 'post' })

/** What somebody has to do before the next topic can begin */
const notice = ref('')
/** Where somebody was last: 'bar' or 'text'. Text puts the cursor at the end of every document it opens, and that says nothing. */
let lastPlace = null
watch(() => props.isAway, (is) => { if (is && lastPlace === 'text') lastPlace = null })
/** Whoever only passes the text has not been there */
const PASSING = ['Tab', 'Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'Escape']
function followCursor({ type, key, target }) {
	if (props.document.contains(target) && !(type === 'keydown' && PASSING.includes(key))) lastPlace = 'text'
}
const LISTENERS = [['click', followCursor], ['keydown', followCursor], ['click', onClick], ['keydown', onKey]]
onMounted(() => LISTENERS.forEach(([event, work]) => document.addEventListener(event, work, true)))
onBeforeUnmount(() => LISTENERS.forEach(([event, work]) => document.removeEventListener(event, work, true)))

/** The passage somebody means: the bar they have chosen or the place of the cursor, whichever came last, otherwise where the sound stands */
function findPlace() {
	const sections = props.getSections().map((section, index) => ({ ...section, index }))
	if (lastPlace === 'bar' && chosen.value) return findSection(chosen.value)
	const current = lastPlace === 'text' && props.addTopicAt ? props.getPlace() : null
	// Exactly there, also in the middle of what somebody says
	if (current) return current.isBegin ? { ...current.section, place: current } : { place: current }
	if (chosen.value) return findSection(chosen.value)
	return place.value !== null && playback.isUsed?.value && sections.length ? now.value ?? sectionAt(sections, place.value) : null
}
function beginNext() {
	const section = findPlace()
	if (section && !beginsTopic(section)) return beginAt({ section, place: section.place, isNext: true })
	pointed.value = chosen.value = null
	notice.value = section
		? whyTaken(section.start, section.place?.isPassage)
		: t('scribe', 'Click in the timeline or in the text where the topic shall begin. Then press “New topic” again.')
}

function beginAt(wanted) {
	const choices = props.getChoices(wanted.place?.pos ?? findSection(wanted.section)?.pos)
	return openForm({ ...wanted, title: proposalOf(choices), choices })
}
let count = 0
async function openForm(wanted) {
	// A key follows in any case: whoever has clicked before types the title all the same
	naming.value = { ...wanted, key: ++count, hasNoMouse: !isWithMouse(), way: wanted.topic && isFromText.value ? way : null }
	await nextTick()
	titleField.value?.focus()
	titleField.value?.select()
}

/** At the heading, its name is always shown. So only whoever works without a mouse gets there, all others to the next one. */
const focusAfter = ({ topic, hasNoMouse }, index = topic?.index) => topic && hasNoMouse ? lane.value?.focusTopic(index) : lane.value?.focusBegin()

/** Where people were: at the topic, or at the bar with which one should begin */
function closeForm() {
	const { topic, section, isNext } = naming.value
	const from = naming.value
	naming.value = null
	leaveTopic()
	if (from.way) return from.way.resume()
	if (topic || isNext) return focusAfter(from)
	nextTick(() => focusOn(root.value?.querySelector(`[data-section="${section.index}"]`)))
}

function saveTopic() {
	const from = naming.value
	const { topic, section, title } = from
	const name = title.trim() && cleanTitle(title)
	if (!name || name === topic?.own) return closeForm()
	if (from.place) return saveAt(from, name)
	naming.value = null
	const place = topic ? findTopic(topic) : findSection(section)
	const isDone = topic
		? change('rename', place, name, t('scribe', 'The topic is now called “{title}”', { title: name }, undefined, plain))
		: change('begin', place, name, t('scribe', 'Topic “{title}” begins at {time}', { title: name, time: formatTimestamp(section.start) }, undefined, plain))
	// What was done is done: the next one may begin anywhere
	leaveTopic()
	if (from.way) return from.way.resume()
	if (!isDone) return
	pointed.value = chosen.value = null
	focusAfter(from, place.index)
}

const isSaving = ref(false)
/** At the cursor. If others have the document open as well, that takes a second: what they are typing has to be known. */
async function saveAt(from, name) {
	if (isSaving.value) return
	isSaving.value = true
	const added = await props.addTopicAt(from.place, name).finally(() => { isSaving.value = false })
	// What was typed stays
	if (typeof added === 'string') {
		const now = added === SHARED && props.getPlace()
		if (now && beginsTopic(now.section)) return tellError(whyTaken(now.section.start, now.isPassage))
		if (now && naming.value === from) naming.value = { ...from, place: now }
		return tellError(whyNoTopic(added))
	}
	if (naming.value === from) naming.value = null
	leaveTopic()
	pointed.value = chosen.value = null
	refresh()
	focusAfter(from)
	tellAdded(name, added, refresh)
}

/**
 * Where it stands now: since it was chosen, others may have put a heading or a section above it, or removed one. So it goes by what
 * it is, never by its number.
 */
function findTopic({ own, start, index }) {
	const all = props.getTopics().map((topic, at) => ({ ...topic, index: at })).filter(topic => topic.own === own && topic.start === start)
	return all.find(topic => topic.index === index) ?? all[0]
}
function findSection({ key, start, end }) {
	const all = props.getSections().filter(section => section.key === key && section.start === start)
	return all.find(section => section.end === end) ?? all[0]
}

const body = ref(null)
/** The topic or the bar that was clicked last */
const findChosen = () => body.value?.querySelector(chosenTopic.value ? `[data-topic="${chosenTopic.value.index}"]` : `[data-section="${chosen.value?.index}"]`)
const goBack = () => focusOn(findChosen())

/**
 * What can be done with a topic or a bar stands below the timeline, and only as long as nothing else is shown there. In the order of
 * the page, everybody else in the list lies in between, and on the way the buttons are gone. So they are the next stop behind it.
 */
function followOrder(event) {
	const actions = [...body.value.querySelectorAll('.overview__action')]
	const from = findChosen()
	if (!actions.length || !from) return
	const place = actions.indexOf(event.target)
	// Whoever has come from the text goes back to it, or on behind it. Otherwise the way would lead round and round.
	if (isFromText.value && way && (event.shiftKey ? place === 0 : place >= 0 && place === actions.length - 1)) {
		event.preventDefault()
		return event.shiftKey ? way.resume() : way.goOn()
	}
	let next
	if (event.target === from && !event.shiftKey) [next] = actions
	else if (place === 0 && event.shiftKey) next = from
	else if (place === actions.length - 1 && !event.shiftKey) {
		// After the last one the browser goes on by itself, behind the timeline
		next = [...body.value.querySelectorAll('button:enabled:not([tabindex="-1"])')]
			.find(button => !actions.includes(button) && button.parentElement !== from.parentElement && from.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING)
	}
	if (!next) return
	event.preventDefault()
	focusOn(next)
}

/** Anew with every change of the text, because the topics are other objects then, and every two seconds: others open the document and leave it */
const LOOK_MS = 2000
const NO_REACH = { earlier: false, later: false }
const reach = shallowRef(NO_REACH)
function lookAround() {
	const now = chosenTopic.value && canEditTopics.value && props.moveTopic && !props.isAway ? props.getReach(chosenTopic.value) : NO_REACH
	if (JSON.stringify(now) !== JSON.stringify(reach.value)) reach.value = now
}
watch([chosenTopic, canEditTopics], lookAround, { flush: 'sync' })
const looking = setInterval(() => { if (chosenTopic.value) lookAround() }, LOOK_MS)
onBeforeUnmount(() => clearInterval(looking))
let isMoving = false
/** The buttons stay where they are, and with them the focus: the next click or Enter is the next sentence. With others in the document a step takes a second. */
async function stepTopic(direction) {
	if (isMoving || !reach.value[direction]) return
	const topic = chosenTopic.value
	const place = topic && canEditTopics.value ? findTopic(topic) : null
	isMoving = true
	const step = await Promise.resolve(place ? props.moveTopic(place, direction) : null).finally(() => { isMoving = false })
	if (step === null) return tellError(t('scribe', 'The topic could not be changed.'))
	if (typeof step === 'string') return tellError(whyNoStep(step))
	// Somebody may have gone on with another one meanwhile
	const isStill = chosenTopic.value?.own === topic.own && chosenTopic.value.start === topic.start
	const wasFromText = isFromText.value
	isStill ? showMoved(topic, step) : refresh()
	offerUndo(tellStep(topic.own, step), () => {
		if (!step.takeBack?.()) return tellError(t('scribe', 'The text has been changed since. Use undo in the text instead.'))
		if (wasFromText) {
			leaveTopic()
			return refresh()
		}
		showMoved(topic, { begins: topic.start })
	})
}
/** With the buttons down here the heading may leave the window: it is brought back, as after a click on a topic, but the sound stays */
async function stepHere(direction) {
	const before = chosenTopic.value
	await stepTopic(direction)
	const now = chosenTopic.value
	if (!isFromText.value || !now || now === before) return
	way?.moved(now)
	const element = props.getElement(now)
	if (!element) return
	bringUp(element, TOPIC_AT, { keeps: field.value })
	if (!isMarkedBySound()) markElement(element)
}
function showMoved({ own, index }, { begins, pos = null }) {
	refresh()
	const all = topics.value.filter(topic => topic.own === own && topic.start === begins)
	chosen.value = null
	chosenTopic.value = all.find(topic => topic.pos === pos) ?? all.find(topic => topic.index === index) ?? all[0] ?? null
	// It is still the chosen one, and stands somewhere else now, also for the sound
	if (chosenTopic.value && !isFromText.value) jumpToTopic(chosenTopic.value, true)
}

function removeTopic(topic) {
	const back = isFromText.value ? way : null
	const isDone = change('remove', findTopic(topic), undefined, t('scribe', 'Topic “{title}” was removed', { title: topic.own }, undefined, plain))
	if (!isDone) return
	leaveTopic()
	if (back) return back.removed()
	if (isWithMouse()) return
	if (topics.value.length) lane.value?.focusTopic(Math.min(topic.index, topics.value.length - 1))
	else focusOn(root.value?.querySelector('.person__lane button'))
}

/** From the text, see TopicHere: the focus stays there. @returns {boolean} whether it has worked */
function renameChosen(title) {
	const name = cleanTitle(title)
	const topic = chosenTopic.value
	if (!topic || !name || name === topic.own) return Boolean(topic)
	return change('rename', findTopic(topic), name, t('scribe', 'The topic is now called “{title}”', { title: name }, undefined, plain))
}
function removeChosen() {
	const topic = chosenTopic.value
	const isDone = Boolean(topic) && change('remove', findTopic(topic), undefined, t('scribe', 'Topic “{title}” was removed', { title: topic.own }, undefined, plain))
	if (isDone) leaveTopic()
	return isDone
}
/**
 * Whether what can be done with the chosen topic is in sight down there. Then it does not stand beside its heading as well, see TopicHere.
 * In a small window the page scrolls, and the timeline with it.
 */
const showsActions = ref(false)
function measureSight() {
	const box = isOpen.value && canEditTopics.value && field.value?.getBoundingClientRect()
	if (!box?.height) return void (showsActions.value = false)
	const scroller = scrollerOf(field.value)
	const top = Math.max(0, scroller ? scroller.getBoundingClientRect().top + coverOf(scroller) : 0)
	const isIn = ({ top: from, bottom: to }) => from >= top - 1 && to <= window.innerHeight + 1
	// A long title may push them out of the field. While the mouse is on a bar they are not there, and that says nothing.
	const actions = [...field.value.querySelectorAll('.overview__action')].map(action => action.getBoundingClientRect())
	showsActions.value = isIn(actions.length ? { top: actions[0].top, bottom: actions.at(-1).bottom } : box) && actions.every(action => action.bottom <= box.bottom + 1)
}
// Only as long as somebody has come from the text: nobody else wants to know, and what was measured for one heading says nothing about the next
watch(() => isFromText.value && [chosenTopic.value, isOpen.value, canEditTopics.value, reach.value], (is) => { is ? measureSight() : showsActions.value = false }, { flush: 'post' })
let isMeasuring = false
function measureSoon() {
	if (isMeasuring || !isFromText.value) return
	isMeasuring = true
	requestAnimationFrame(() => {
		isMeasuring = false
		if (isFromText.value) measureSight()
	})
}
onMounted(() => {
	document.addEventListener('scroll', measureSoon, { capture: true, passive: true })
	window.addEventListener('resize', measureSoon)
})
onBeforeUnmount(() => {
	document.removeEventListener('scroll', measureSoon, { capture: true })
	window.removeEventListener('resize', measureSoon)
})
/** @param {number} at which of them. @returns {boolean} false: there are none in sight */
function focusActions(at = 0) {
	if (!showsActions.value) return false
	const find = () => field.value?.querySelectorAll('.overview__action') ?? []
	const go = () => (naming.value ? titleField.value : find()[at] ?? find()[0])?.focus({ preventScroll: true, focusVisible: true })
	if (find().length) go()
	else {
		// The mouse rests on a bar, and that is not what somebody means with a key
		pointed.value = pointedTopic.value = null
		nextTick(go)
	}
	return true
}
defineExpose({
	/** { title, own, start, end, isAbout, pos }, see listTopics(). Null if none is. */
	chosenTopic, canEditTopics, reach,
	canMove: computed(() => props.moveTopic !== null),
	isFromText, showsActions, focusActions,
	chooseInText, renameChosen, removeChosen, stepTopic,
})

const plain = { escape: false, sanitize: false } // Vue escapes text itself, and so does the message
/** @returns {boolean} whether it has worked */
function change(what, place, title, message) {
	const takeBack = place && canEditTopics.value ? props.changeTopic(what, place, title) : null
	if (!takeBack) {
		tellError(t('scribe', 'The topic could not be changed.'))
		return false
	}
	refresh()
	offerUndo(message, () => {
		if (!takeBack()) tellError(t('scribe', 'The text has been changed since. Use undo in the text instead.'))
		refresh()
	})
	return true
}

function setNaming(key, isShown) {
	if (isShown && props.canName) {
		others.value = 0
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
	/* Whatever lies above something else in here stays below the player, which sticks at the top while the page scrolls */
	isolation: isolate;
	padding: 4px 24px 4px 48px;
	border-bottom: 1px solid var(--color-border);
}
.overview__body {
	container-type: inline-size;
	padding: 4px 8px;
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
	grid-template-columns: calc(var(--lane-start) - 12px) minmax(0, 1fr);
	align-items: center;
	gap: 0 12px;
	min-height: 36px;
	padding-inline-end: calc(var(--lane-end) - var(--scroll-bar));
}
.person--timed {
	grid-template-columns: calc(var(--lane-start) - 236px) 80px 120px minmax(0, 1fr);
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
/* Where the sound is */
.person__lane button.is-now {
	top: 1px;
	height: 22px;
}
.person__hear {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
}
/* In front of the lines between the topics */
.overview__divided .person__lane button {
	z-index: 2;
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
	margin-inline: var(--lane-start) var(--lane-end);
	color: var(--color-text-maxcontrast);
	font-variant-numeric: tabular-nums;
}
.overview__spoken {
	/* Always the same height, so that nothing jumps while pointing */
	height: 4.6em;
	margin-top: 4px;
	overflow-y: auto;
}
.overview__action.overview__action,
.overview__form button {
	min-height: 24px;
	margin: 0 0 0 8px;
	padding: 0 8px;
	font-size: 13px;
	line-height: 20px;
}
.overview__action[aria-disabled="true"] {
	opacity: .5;
	cursor: default;
}
.overview__hear.overview__hear {
	--default-clickable-area: 24px;
	--button-size: 24px;

	/* Beside the name: in a line of its own it pushed what was said out of the field */
	display: inline-flex;
	width: auto;
	min-height: 24px;
	margin-inline-start: 8px;
	vertical-align: middle;
	font-size: 13px;
}
.overview__form {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 2px 0;
}
.overview__form label {
	flex: 1 0 100%;
	font-weight: 600;
}
.overview__form small {
	margin-inline-start: 8px;
	color: var(--color-text-maxcontrast);
	font-weight: normal;
}
.overview__form > :deep(input) {
	flex: 0 1 360px;
	min-width: 0;
	height: 34px;
	margin: 0;
}
.overview__form button {
	height: 34px;
}
/* As much room as that needs and no more, but always the same: in two lines, and on a large screen in one */
@container (min-width: 700px) {
	.overview__spoken {
		height: 58px;
		margin-top: 0;
		overflow: hidden;
	}
	.overview__spoken,
	.overview__spoken > div {
		display: flex;
		flex-wrap: wrap;
		align-content: start;
		align-items: center;
		min-width: 0;
		line-height: 28px;
	}
	.overview__spoken > :is(div, form) {
		flex: 1 0 100%;
	}
	.overview__spoken strong {
		flex: 0 1 auto;
		min-width: 0;
	}
	.overview__spoken button {
		flex: none;
	}
	/* Together with the field exactly as high as the place */
	.overview__form label {
		line-height: 20px;
	}
	.overview__spoken p {
		flex: 1 0 100%;
	}
	.overview__spoken :is(strong, p:not(:only-child)) {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
}
@container (min-width: 1500px) {
	.overview__spoken {
		height: 38px;
	}
	.overview__spoken,
	.overview__spoken > div,
	.overview__form {
		flex-wrap: nowrap;
		align-content: center;
	}
	.overview__spoken strong {
		max-width: 60%;
	}
	.overview__spoken p:not(:only-child) {
		flex: 1 1 0;
		min-width: 0;
		margin-inline-start: 12px;
	}
	.overview__form label {
		flex: none;
		margin-inline-end: 12px;
	}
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
	/* There the names lie over the timeline, and neither the lines of the topics nor the one of the sound must run through them */
	.person :is(.person__name, .person__share, .person__time, .person__me) {
		position: relative;
		z-index: 4;
	}
	.person .person__name {
		width: fit-content;
		max-width: 100%;
	}
	.person :is(.person__name, .person__time):not(:hover) {
		background: var(--color-main-background);
	}
	/* The names have the whole line, only the bars follow the slider */
	.person {
		padding-inline-end: 0;
	}
	.person .person__lane {
		margin-inline: var(--lane-start) calc(var(--lane-end) - var(--scroll-bar));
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
