/** The color the user has chosen in Nextcloud. It follows every change by itself. */
export const PRIMARY = 'var(--color-primary-element)'

/** Below this a color looks grey, and grey stands for everybody a palette has no color for */
const MIN_SATURATION = 0.12

/** @returns {{hue: number, saturation: number}|null} null if it is not written as "#rrggbb" */
function readColor(color) {
    const parts = color.trim().match(/^#([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i)?.slice(1).map(part => parseInt(part, 16) / 255)
    if (!parts) return null
    const [r, g, b] = parts
    const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)]
    const range = max - min
    if (!range) return { hue: 0, saturation: 0 }
    const sector = max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range
    return { hue: (sector * 60 + 360) % 360, saturation: range / (1 - Math.abs(max + min - 1)) }
}

/**
 * The first person gets the color of the user, not Nextcloud's blue. The color of the palette that comes closest to it
 * is left out, otherwise two people would look the same.
 *
 * @param {string[]} palette as "#rrggbb"
 * @param {string} primary
 */
export function withPrimary(palette, primary = getComputedStyle(document.body).getPropertyValue('--color-primary-element')) {
    const own = readColor(primary)
    if (!own || own.saturation < MIN_SATURATION) return palette
    const distance = (color) => {
        const apart = Math.abs(readColor(color).hue - own.hue)
        return Math.min(apart, 360 - apart)
    }
    const closest = palette.reduce((best, color) => distance(color) < distance(best) ? color : best)
    return [PRIMARY, ...palette.filter(color => color !== closest)]
}
