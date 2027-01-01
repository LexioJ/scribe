/**
 * What the server knows a new recording by until the browser has its number. Without that, every try whose answer got lost would
 * take one more of the 20 places a user has.
 */
export const newKey = () => Array.from({ length: 4 }, () => Math.random().toString(36).slice(2, 10)).join('')
