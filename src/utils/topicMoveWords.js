import { translate as t } from '@nextcloud/l10n'
import { shorten } from './shorten.js'
import { offerUndo, tellError } from './tell.js'
import { BUSY, Direction, LIMIT, REFUSED, SHARED } from './topicSteps.js'
import { formatTimestamp } from './transcriptDocument.js'

const plain = { escape: false, sanitize: false } // Vue escapes text itself, and so does the message
/** What the two buttons are called, and why one of them leads no further. @param {boolean} isPassage others have the document open, see passSection() */
export const stepLabels = (isPassage = false) => isPassage ? { [Direction.EARLIER]: t('scribe', 'One passage earlier'), [Direction.LATER]: t('scribe', 'One passage later') } : ({ [Direction.EARLIER]: t('scribe', 'One sentence earlier'), [Direction.LATER]: t('scribe', 'One sentence later') })
/** What a button says on top of its name. @param {{earlier: boolean, later: boolean, isPassage?: boolean}} reach see getTopicReach() */
export const stepHint = (reach, direction) => !reach[direction] ? stepEnds(reach.isPassage)[direction] : reach.isPassage ? whyPassage() : undefined
export const stepEnds = (isPassage = false) => isPassage ? { [Direction.EARLIER]: whyNoStep(LIMIT), [Direction.LATER]: whyNoStep(LIMIT) } : ({
    [Direction.EARLIER]: t('scribe', 'No further: this is where the transcript begins, or the topic before has only one sentence left.'),
    [Direction.LATER]: t('scribe', 'No further: otherwise nothing would be left below this topic.'),
})

/** Whoever is in the overview does not see the text, so it says with which sentence the topic begins now */
export const tellStep = (title, { quote }) => quote
    ? t('scribe', 'Topic “{title}” now begins with: {quote}', { title, quote: shorten(quote, 100) }, undefined, plain)
    : t('scribe', 'Topic “{title}” begins with the next sentence', { title }, undefined, plain)
/** @param {string} step what stepTopic() has answered instead */
export const whyNoStep = (step) => step === BUSY ? t('scribe', 'Somebody is writing there right now. Please try again in a moment.')
    : step === LIMIT ? t('scribe', 'The topic cannot be moved any further.')
    : t('scribe', 'This did not work just now. Nothing was changed.')

/** @param {string} step what addTopicAt() has answered instead */
export const whyNoTopic = (step) => step === SHARED ? whyPassage() : whyNoStep(step === BUSY ? BUSY : REFUSED)
/** There would be two headings one above the other, and the first one would have nothing below it. @param {boolean} isPassage a place further down would do otherwise */
export const whyTaken = (start, isPassage = false) => t('scribe', 'A topic begins at {time} already. Click in the timeline or in the text where the next one shall begin. Then press “New topic” again.', { time: formatTimestamp(start) }) + (isPassage ? ` ${whyPassage()}` : '')
/**
 * Why it does not begin exactly where the cursor is, or moves over more than a sentence. Mostly it is no other person: their own second
 * window counts, and in Text 8 also their own page from before a reload, for 30 s.
 */
export const whyPassage = () => t('scribe', 'This transcript is open elsewhere as well, or was a moment ago. So for now, topics begin with a whole passage.')

/** What a topic begins with, before anything is saved. @param {{words: string}} place see findTopicPlace() */
export const labelOf = ({ words }) => t('scribe', 'New topic before “{words}”', { words }, undefined, plain)

/** @param {{takeBack: () => boolean, start: number}} added see addTopicAt() */
export function tellAdded(title, { takeBack, start }, after = () => {}) {
    offerUndo(t('scribe', 'Topic “{title}” begins at {time}', { title, time: formatTimestamp(start) }, undefined, plain), () => {
        if (!takeBack()) tellError(t('scribe', 'The text has been changed since. Use undo in the text instead.'))
        after()
    })
}
