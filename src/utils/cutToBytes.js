/** Shorten a text to this many bytes, without cutting a character in two. Some take up to four of them. */
export function cutToBytes(text, max) {
    const encoder = new TextEncoder()
    let size = 0
    let end = 0
    for (const character of text) {
        size += encoder.encode(character).length
        if (size > max) return text.slice(0, end).trimEnd()
        end += character.length
    }
    return text
}
