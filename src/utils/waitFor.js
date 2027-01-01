/** Look ten times a second; null if it does not come in time */
export async function waitFor(find, ms) {
    for (const end = Date.now() + ms; ; await new Promise(resolve => setTimeout(resolve, 100))) {
        const found = find()
        if (found) return found
        if (Date.now() >= end) return null
    }
}
