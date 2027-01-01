<template>
	<!-- Without topics it is nothing but a box around the people -->
	<div class="topics">
		<template v-if="topics.length">
			<!-- One layer over the whole height, so each line is a single piece. The bars lie above it. -->
			<div class="topics__layer" aria-hidden="true">
				<span v-for="topic in topics" :key="topic.index" class="topics__area" :class="{ 'is-pointed': isPointed(topic) }" :style="place(topic)" />
				<span v-for="topic in topics" :key="topic.index" class="topics__line" :style="{ insetInlineStart: position(topic.start) }" />
			</div>
			<div class="topics__row">
				<div class="topics__start">
					<span :id="labelId" class="topics__label">{{ t('scribe', 'Topics') }}</span>
					<button v-if="canBegin" ref="beginButton" type="button" class="topics__begin" @click="$emit('begin')">{{ t('scribe', 'New topic') }}</button>
				</div>
				<!-- One tab stop; the arrow keys go through the topics -->
				<div
					ref="lane"
					class="topics__heads"
					role="group"
					:aria-labelledby="labelId"
					@keydown.left.prevent="move(-1)"
					@keydown.right.prevent="move(1)">
					<button
						v-for="topic in topics"
						:key="topic.index"
						type="button"
						class="topic"
						:class="{ 'is-pointed': isPointed(topic) }"
						:data-topic="topic.index"
						:tabindex="topic.index === stop ? 0 : -1"
						:style="{ ...place(topic), zIndex: rank(topic) }"
						:aria-label="labelOf(topic)"
						@pointerenter="event => { if (event.pointerType !== 'touch') hovered = topic.index }"
						@pointerleave="hovered = null"
						@focus="focus(topic)"
						@blur="focused = null"
						@click="$emit('choose', topic)">
						<span>
							<b v-if="topic.number">{{ topic.number }}</b>
							<i>{{ topic.name }}</i>
							<em>{{ lengthOf(topic) }}</em>
						</span>
					</button>
				</div>
			</div>
		</template>
		<!-- Where the sound is: one line from the topics to the time below. In pieces, one for each person, it looked dashed. -->
		<div v-if="now !== null" class="topics__layer topics__layer--now" aria-hidden="true">
			<span class="topics__now" :style="{ insetInlineStart: position(Math.min(now, seconds)) }" />
		</div>
		<slot />
	</div>
</template>

<script setup>
import { computed, nextTick, ref, useId, watch } from 'vue'
import { translate as t } from '@nextcloud/l10n'
import { focusOn, isWithMouse } from '../utils/focus.js'
import { formatTimestamp } from '../utils/transcriptDocument.js'

/** What the transcript is divided into: a thin line where each topic begins, behind the bars of the people */
const props = defineProps({
	/** see measureTopics() */
	topics: { type: Array, required: true },
	/** of the whole timeline */
	seconds: { type: Number, required: true },
	/** Where the sound is, in seconds */
	now: { type: Number, default: null },
	/** "25 min" */
	lengthOf: { type: Function, required: true },
	/** The next one can begin somewhere */
	canBegin: { type: Boolean, default: false },
})
const emit = defineEmits(['point', 'choose', 'begin'])

const plain = { escape: false, sanitize: false }
const labelId = useId()
const lane = ref(null)
const beginButton = ref(null)
const hovered = ref(null)
const focused = ref(null)
const stop = ref(0)

/** Only as long as the mouse or the focus is on it. Nothing stays after a click, that would say something about the text. */
const pointed = computed(() => props.topics[hovered.value ?? focused.value] ?? null)
const isPointed = (topic) => pointed.value?.same.some(({ start, end }) => start === topic.start && end === topic.end) ?? false
watch(pointed, topic => emit('point', topic))
watch(() => props.topics, (topics) => {
	hovered.value = focused.value = null
	if (stop.value >= topics.length) stop.value = 0
})

const position = (seconds) => `${seconds / props.seconds * 100}%`
const place = ({ start, end }) => ({ insetInlineStart: position(start), width: position(end - start) })
/** A short one reaches over its neighbours, otherwise nobody could hit it */
const rank = ({ start, end }) => 1 + Math.round((1 - (end - start) / props.seconds) * 100)

function labelOf(topic) {
	const minutes = Math.round((topic.end - topic.start) / 60)
	const duration = minutes < 1 ? t('scribe', 'less than a minute') : minutes === 1 ? t('scribe', '1 minute') : t('scribe', '{count} minutes', { count: minutes })
	const values = { title: topic.title, duration, time: formatTimestamp(topic.start) }
	// TRANSLATORS: What a screen reader says at a topic in the timeline: "2. Budget, 25 minutes, from 00:03:00. Go to the text"
	return topic.isAbout ? t('scribe', '{title}, {duration}, from about {time}. Go to the text', values, undefined, plain) : t('scribe', '{title}, {duration}, from {time}. Go to the text', values, undefined, plain)
}

function focus({ index }) {
	stop.value = index
	// The focus after a click would keep the frame
	if (!isWithMouse()) focused.value = index
}

function move(step) {
	lane.value.querySelector(`[data-topic="${stop.value + step}"]`)?.focus()
}

defineExpose({
	/** @param {number} index */
	async focusTopic(index) {
		await nextTick()
		focusOn(lane.value?.querySelector(`[data-topic="${index}"]`))
	},
	async focusBegin() {
		await nextTick()
		focusOn(beginButton.value)
	},
})
</script>

<style scoped>
.topics {
	position: relative;
}
.topics__layer {
	position: absolute;
	z-index: 1;
	inset-block: 0;
	inset-inline: var(--lane-start) var(--lane-end);
	pointer-events: none;
}
.topics__line {
	position: absolute;
	inset-block: 0;
	width: 1px;
	background: color-mix(in srgb, var(--color-main-text) 24%, transparent);
}
/* Over the bars, but quiet: in the color of the player, with a little light beside it, because the bars of the user have the same one */
.topics__layer--now {
	z-index: 3;
}
.topics__now {
	position: absolute;
	inset-block: 0;
	width: 2px;
	margin-inline-start: -1px;
	background: var(--color-primary-element);
	box-shadow: 0 0 0 1px color-mix(in srgb, var(--color-main-background) 55%, transparent);
}
.topics__now::before {
	content: '';
	position: absolute;
	top: -4px;
	inset-inline-start: -4px;
	width: 10px;
	height: 10px;
	border-radius: 50%;
	background: inherit;
}
.topics__area {
	position: absolute;
	inset-block: 0;
	border-radius: 6px;
}
/* Clear as glass, because the thin line of each person goes on behind it */
.topics__area.is-pointed {
	background: color-mix(in srgb, var(--color-main-text) 6%, transparent);
}
.topics__row {
	position: relative;
	z-index: 2;
	padding-inline: var(--lane-start) var(--lane-end);
}
/* In the room of the names */
.topics__start {
	position: absolute;
	inset-inline-start: 4px;
	display: flex;
	align-items: center;
	gap: 8px;
	height: 28px;
}
.topics__label {
	line-height: 28px;
	color: var(--color-text-maxcontrast);
}
.topics__begin.topics__begin {
	min-height: 24px;
	margin: 0;
	padding: 0 8px;
	font-size: 13px;
	line-height: 20px;
	white-space: nowrap;
}
.topics__heads {
	position: relative;
	isolation: isolate;
	height: 28px;
}
.topic.topic {
	position: absolute;
	top: 0;
	box-sizing: border-box;
	min-width: 0;
	height: 28px;
	min-height: 0;
	margin: 0;
	padding: 0;
	border: 0;
	border-radius: 3px;
	background: none;
	color: var(--color-main-text);
	font-size: 13px;
	font-weight: normal;
	text-align: start;
	cursor: pointer;
}
/* However short it is, a mouse and a finger have to hit it */
.topic::after {
	content: '';
	position: absolute;
	inset-block: 0;
	inset-inline-start: 50%;
	width: max(100%, 24px);
	transform: translateX(-50%);
}
.topic:dir(rtl)::after {
	transform: translateX(50%);
}
.topic.topic:focus-visible {
	z-index: 200 !important;
	outline: 2px solid var(--color-main-text);
	outline-offset: -1px;
}
/* What has no room slips into the next line, which nobody sees: first the length, then the title, at last the number */
.topic > span {
	display: flex;
	flex-wrap: wrap;
	gap: 0 5px;
	height: 28px;
	padding-inline-start: 5px;
	overflow: hidden;
	line-height: 28px;
	cursor: inherit;
}
.topic > span::before {
	content: '';
	width: 0;
	height: 28px;
	margin-inline-end: -5px;
}
.topic b {
	flex: none;
	font-weight: 600;
}
.topic i {
	/* A short title needs no more than its own width, a long one is cut off, but never to less than a few letters */
	flex: 1 1 40px;
	min-width: 0;
	max-width: max-content;
	overflow: hidden;
	font-style: normal;
	text-overflow: ellipsis;
	white-space: nowrap;
}
.topic em {
	flex: none;
	margin-inline-start: auto;
	padding-inline-end: 6px;
	color: var(--color-text-maxcontrast);
	font-style: normal;
	font-variant-numeric: tabular-nums;
	white-space: nowrap;
}
/* Bold by a line around the letters: with a bold font they would be wider, and a title might be cut for it */
.topic.is-pointed :is(b, i) {
	-webkit-text-stroke: 0.55px currentColor;
}
@media (max-width: 1000px) {
	.topics__start {
		position: static;
		width: fit-content;
		padding-inline: 4px;
		background: var(--color-main-background);
	}
}
</style>
