import { expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
import { buildOverview } from '../../src/utils/overviewText.js'

it('is a list in e-mails and chats, and plain lines everywhere else', () => {
    const { text, html } = buildOverview('Sommerfest <1>', [
        { kind: 'task', person: 'Paul', text: 'Stadt anrufen (bis 30.12.2026)' },
        { kind: 'decision', person: '', text: 'Fest im Stadtpark & Schulhof' },
        { kind: 'task', person: '', text: 'Zelt bestellen' },
    ])
    expect(text).toBe('Sommerfest <1>\n\nDecisions\n• Fest im Stadtpark & Schulhof\n\nTasks\n• Paul: Stadt anrufen (bis 30.12.2026)\n• Zelt bestellen')
    expect(html).toBe('<p><strong>Sommerfest &lt;1&gt;</strong></p><p><strong>Decisions</strong></p><ul><li>Fest im Stadtpark &amp; Schulhof</li></ul><p><strong>Tasks</strong></p><ul><li>Paul: Stadt anrufen (bis 30.12.2026)</li><li>Zelt bestellen</li></ul>')
})
