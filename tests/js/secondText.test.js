import { expect, it, vi } from 'vitest'
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, vars = {}) => text.replace(/\{(\w+)\}/g, (all, key) => vars[key]) }))
import { secondText } from '../../src/utils/savedText.js'

it('two transcripts: says why, which one is complete, and that a share belongs to the first', () => {
    expect(secondText('Runde', 'Runde (2)')).toBe('There are two transcripts now, because “Runde” was changed, or somebody has it open. Everything that was said is in “Runde (2)”.')
    expect(secondText('Runde', 'Runde (2)', true)).toMatch(/“Runde \(2\)”\. Only the first one is shared, so the others do not see the second\.$/)
})
