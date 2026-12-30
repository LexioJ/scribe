import { similarity } from './notes.js'

/** Two lines of the same section: 0 if they have nothing to do with each other, 2 for the same words */
const fit = (a, b) => similarity({ kind: '', text: a, person: '', at: null }, { kind: '', text: b, person: '', at: null })

/** Pairs of places in two lists of lines. The best ones come first, each line is used once. */
function pairPlaces(left, right, isAllowed = () => true) {
    const candidates = left
        .flatMap((a, i) => right.map((b, j) => ({ i, j, value: isAllowed(i, j) ? fit(a, b) : 0 })))
        .filter(({ value }) => value > 0)
        .sort((x, y) => y.value - x.value || Math.abs(x.i - x.j) - Math.abs(y.i - y.j))
    const [pairs, used] = [new Map(), new Set()]
    for (const { i, j } of candidates) {
        if (pairs.has(i) || used.has(j)) continue
        pairs.set(i, j)
        used.add(j)
    }
    return pairs
}

/**
 * The overview has changed since somebody has worked on their minutes. What is new, changed or removed there is taken
 * over, everything else stays as it is: what the AI has written, what people have corrected, and what they have left out.
 *
 * If somebody has corrected a line here and its entry there, both stay, one below the other: nobody but them knows which one
 * is right.
 *
 * @param {string} text of the section, one line for each entry
 * @param {string[]} before the entries of its kind when the draft was made
 * @param {string[]} now … and as they are now
 * @param {string[]} drafted lines of the AI: they come from no entry, although they may sound like one
 * @returns {{text: string, added: string[], changed: string[], removed: string[], kept: string[]}}
 *   kept: corrected lines whose entry is gone
 */
export function mergeOverview(text, before, now, drafted = []) {
    const lines = text.split('\n').filter(line => line.trim())
    const entries = pairPlaces(before, now)
    const taken = new Set(entries.values())
    /** Place of the entry a line comes from → place of the line */
    const lineOf = new Map([...pairPlaces(lines, before, i => before.includes(lines[i]) || !drafted.includes(lines[i]))].map(([line, entry]) => [entry, line]))
    /** What becomes of each line. In front of the first one there is a place as well. */
    const result = [[], ...lines.map(line => [line])]
    const [added, changed, removed, kept] = [[], [], [], []]

    before.forEach((entry, i) => {
        const place = lineOf.get(i)
        const next = entries.has(i) ? now[entries.get(i)] : null
        if (next === entry) return
        if (next === null) {
            // What somebody has corrected here is theirs. The entry may also be there still, in quite different words.
            if (place !== undefined && lines[place] !== entry) kept.push(lines[place])
            else {
                removed.push(entry)
                if (place !== undefined) result[place + 1].shift()
            }
            return
        }
        changed.push(next)
        if (place === undefined) taken.delete(entries.get(i)) // left out here, but now it says something else
        else if (lines[place] === entry) result[place + 1][0] = next
        else if (lines[place] !== next) result[place + 1].push(next)
    })
    // Behind the entry that stands before it there, otherwise at the end
    let last = lines.length
    now.forEach((entry, j) => {
        const known = [...entries].find(([, other]) => other === j)?.[0]
        if (taken.has(j)) {
            if (lineOf.has(known)) last = lineOf.get(known) + 1
            return
        }
        if (known === undefined) added.push(entry)
        if (!lines.includes(entry)) result[last].push(entry)
    })
    return { text: result.flat().join('\n'), added, changed, removed, kept }
}
