/** A text of at most this many characters, cut at the end of a word */
export const shorten = (text, length) => text.length > length ? `${text.slice(0, length).replace(/[\s,]+\S*$/, '')} …` : text
