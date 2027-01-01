import { translate as t } from '@nextcloud/l10n'
import { clockOf } from './moment.js'
import { platformName } from './platform.js'

/** Where a transcript or a recording is now */
export const savedText = (folder) => t('scribe', 'Saved in Files › {folder}', { folder: folder.replace(/^\//, '') }, undefined, { escape: false, sanitize: false })

/**
 * Text was wanted, but not a word was recognized: why there is none, what became of the sound, and what can be done.
 *
 * @param {{hasFile: boolean, hasSound: boolean, hasMicrophone: boolean, hasHeardVoice: boolean}} options hasFile: something was written down, so there is
 *   more than the sound; hasMicrophone: otherwise only a tab or the computer was recorded;
 *   hasHeardVoice: the sound was loud enough, so the microphone is not the reason
 */
export const silentText = ({ hasFile = false, hasSound, hasMicrophone, hasHeardVoice }) => [
    t('scribe', 'Not a word was recognized, so there is no text from speech.'),
    hasFile ? '' : hasSound ? t('scribe', 'Only the sound recording is saved.') : t('scribe', 'The sound was not kept.'),
    hasHeardVoice ? t('scribe', 'Check which language is selected, or try it once more.') : hasMicrophone ? t('scribe', 'If somebody was speaking, check which microphone is selected.') : t('scribe', 'Check whether the meeting can be heard on this computer.'),
].filter(Boolean).join(' ')

/** … or not */
export const unsavedText = () => t('scribe', 'Not everything could be saved. What is missing only stands on this page: copy the text before you leave.')

/** … and trying again does not help, because somebody else has written the file. See isOlderState() for when Scribe decides that itself. */
export const changedElsewhereText = () => t('scribe', 'The file was changed elsewhere while it was open here, and since then nothing more can be saved. “Keep this text” puts what stands here into the file. What was changed there is lost then.')
/** … and the administrators sign out whoever sits still, see useNotIdle(). Then nothing is left of it. */
export const lostText = (until) => t('scribe', 'Not everything is stored yet, and what is missing only stands on this page. Scribe tries it until about {time}. Then {platform} signs you out, and it is lost. “Copy text” saves the text.', { time: clockOf(new Date(until)), platform: platformName() }, undefined, { escape: false, sanitize: false })
/** Nextcloud lets these browsers delete everything with a sign-out, also the copy of a recording */
export const forgetsWithSignOut = () => / Edg\/|Firefox\//.test(navigator.userAgent)

/** … but this device has it */
export const keptText = () => t('scribe', 'Not everything is stored yet. It is kept on this device, and Scribe stores it as soon as it can.')

/** @param {{isSomebodyElse: boolean, userName: string}} session see useSignedOut() */
export const whySignedOut = ({ isSomebodyElse, userName }) => isSomebodyElse
    ? t('scribe', 'Somebody else is signed in now. Please sign in as {name} again.', { name: userName }, undefined, { escape: false, sanitize: false })
    : t('scribe', 'You have been signed out. Please sign in again in another tab.')

/**
 * Nothing typed and nothing said may get lost, so there are two.
 *
 * @param {boolean} isShared the first one. A share does not come along.
 */
export const secondText = (first, second, isShared = false) => [
    t('scribe', 'There are two transcripts now, because “{first}” was changed, or somebody has it open. Everything that was said is in “{second}”.', { first, second }, undefined, { escape: false, sanitize: false }),
    isShared && t('scribe', 'Only the first one is shared, so the others do not see the second.'),
].filter(Boolean).join(' ')
/** Long enough to be read */
export const SECOND_MS = 20_000
