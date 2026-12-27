import { afterEach, describe, it, expect, vi } from 'vitest'
import { PRIMARY, withPrimary } from '../../src/utils/personColors.js'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
import { useSpeakers } from '../../src/composables/useSpeakers.js'

const PALETTE = ['#00679e', '#7a3e9d', '#1d6b34', '#a3254a']

describe('colors of people', () => {
    afterEach(() => document.body.removeAttribute('style'))
    it('the first one has the color of the user, and nobody one that looks like it', () => {
        expect(withPrimary(PALETTE, '#568e77')).toEqual([PRIMARY, '#00679e', '#7a3e9d', '#a3254a'])
        expect(withPrimary(PALETTE, ' #C62828')).toEqual([PRIMARY, '#00679e', '#7a3e9d', '#1d6b34'])
        expect(withPrimary(PALETTE, '#00679e')).toEqual([PRIMARY, '#7a3e9d', '#1d6b34', '#a3254a'])
    })
    it('stays as it is for grey, which stands for everybody else, and for colors it cannot read', () => {
        for (const color of ['#777777', '#000000', '', 'red']) expect(withPrimary(PALETTE, color)).toEqual(PALETTE)
    })
    it('reads it from the page', () => {
        document.body.style.setProperty('--color-primary-element', '#c62828')
        const people = useSpeakers()
        expect(people.add().color).toBe(PRIMARY)
        expect(people.add().color).toBe('#00679e')
    })
})
