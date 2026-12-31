import { describe, expect, it } from 'vitest'
import { findPlace } from '../../src/utils/placeList.js'

const box = (left, top, width, height) => ({ left, top, right: left + width, bottom: top + height })
const overlap = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const boxOf = ({ left, top, width, height }) => box(left, top, width, height)

describe('where the list of people stands', () => {
    it('right below its field, if there is room', () => {
        expect(findPlace({ field: box(20, 300, 450, 34), form: box(10, 180, 640, 220), text: box(20, 210, 620, 60), width: 1300, height: 800 })).toEqual({ left: 20, top: 336, width: 450, height: 260 })
    })

    it('is never narrower than a name needs, and never leaves the page', () => {
        const { left, width } = findPlace({ field: box(1015, 380, 120, 34), form: box(1000, 270, 280, 300), text: box(1015, 340, 256, 40), width: 1300, height: 800 })
        expect([left, width]).toEqual([1012, 280])
    })

    it('beside the form in a small window with the sidebar of Talk: nothing of the form is covered', () => {
        const form = box(384, 98, 282, 270)
        const place = findPlace({ field: box(397, 250, 120, 34), form, text: box(397, 180, 256, 48), width: 683, height: 384 })
        expect(overlap(boxOf(place), form)).toBe(false)
        expect(place.top).toBeGreaterThanOrEqual(8)
        expect(place.top + place.height).toBeLessThanOrEqual(376)
        expect(place.height).toBeGreaterThanOrEqual(200)
        // … and on the other side if the page goes from right to left
        const mirrored = findPlace({ field: box(150, 250, 120, 34), form: box(17, 98, 282, 270), text: box(30, 180, 256, 48), width: 683, height: 384 })
        expect(mirrored.left).toBeGreaterThanOrEqual(299)
    })

    it('above the text in a small window where the form takes the whole width: text and buttons stay in sight', () => {
        const text = box(34, 185, 614, 48)
        const place = findPlace({ field: box(34, 262, 450, 34), form: box(20, 137, 642, 240), text, width: 683, height: 384 })
        expect(place.top + place.height).toBeLessThanOrEqual(text.top)
        expect(place.top).toBeGreaterThanOrEqual(8)
        expect(place.height).toBeGreaterThanOrEqual(130)
    })
    it('over the text at 400 %, where above it nobody would see who is highlighted', () => {
        const [text, field] = [box(12, 60, 296, 48), box(12, 128, 120, 34)]
        const place = findPlace({ field, form: box(0, 20, 320, 236), text, width: 320, height: 256 })
        expect(place.height).toBeGreaterThanOrEqual(100)
        expect([place.top >= 8, place.top + place.height <= field.top]).toEqual([true, true])
    })
})
