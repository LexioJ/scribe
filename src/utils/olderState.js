import { countWords, withoutMarkup } from './transcriptText.js'

/** Between two saves that have crossed. The clock is the one of the server in both cases, in whole seconds. */
const CROSSED_S = 2

/**
 * Text refuses to store anything (409) once the file is another one than it knows. In Text 8, two saves at the same moment are enough
 * for that: both write, and Text remembers the wrong one. Then the file has only an older state of what stands here, and may be
 * replaced. If anybody else has written it, in another program or by restoring a version, nobody may do that without a word.
 *
 * So both have to be the case: it was written in the very moment in which Text has stored the document last, and has no word that does
 * not stand here, or did when the document was stored last. The last word may be cut off, somebody was just typing it.
 *
 * @param {{content: string|null, mtime: number|undefined}} file as it is stored right now
 * @param {{text: string, before: string|undefined, savedAt: number|undefined}} page what stands here, what stood here when it was stored
 *   last, and when Text has stored the document last, in seconds
 */
export function isOlderState({ content, mtime }, { text, before = '', savedAt }) {
    if (typeof content !== 'string' || !content.trim() || !mtime || !savedAt || Math.abs(mtime - savedAt) > CROSSED_S) return false
    const [stored, now, old] = [withoutMarkup(content), text, before].map(countWords)
    const known = [...now.keys(), ...old.keys()]
    return [...stored].every(([word, count]) => count <= Math.max(now.get(word) ?? 0, old.get(word) ?? 0) || known.some(other => other !== word && other.startsWith(word)))
}
