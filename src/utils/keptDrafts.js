/**
 * Drafts of minutes whose dialog was closed, for whoever only wanted to look something up in the transcript. They contain
 * what was said, so they stay in the memory of this page and are gone with it.
 */
const drafts = new Map()

/**
 * @param {number} fileId of the transcript
 * @param {string} text of the transcript the draft was made from, or only what was said there: whatever makes the draft worthless when it changes
 * @param {object} draft
 */
export const keepDraft = (fileId, text, draft) => drafts.set(fileId, { text, draft })

export const forgetDraft = (fileId) => drafts.delete(fileId)

/** @returns {object|null} nothing if the transcript has changed: people may have got names, or words were corrected. It is there again if the change is taken back. */
export function findDraft(fileId, text) {
    const kept = drafts.get(fileId)
    return kept?.text === text ? kept.draft : null
}
