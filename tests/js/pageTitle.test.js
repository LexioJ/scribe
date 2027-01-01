import { expect, it } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'
import { usePageTitle } from '../../src/composables/usePageTitle.js'
import { readTranscript } from '../../src/utils/minutes.js'

it('says something in the title, and gives it back unless somebody else has changed it', async () => {
    document.title = 'Scribe'
    const text = ref(null)
    const scope = effectScope()
    scope.run(() => usePageTitle(() => text.value))
    text.value = 'Bereit'
    await nextTick()
    expect(document.title).toBe('Bereit – Scribe')
    text.value = null
    await nextTick()
    expect(document.title).toBe('Scribe')
    text.value = 'Bereit'
    await nextTick()
    document.title = 'Talk'
    scope.stop()
    expect(document.title).toBe('Talk')
})

it('in the window of the installed app the state stands alone: the browser puts the name of the app beside it', async () => {
    document.title = 'Scribe'
    const text = ref('● 00:12')
    const scope = effectScope()
    scope.run(() => usePageTitle(() => text.value, { isAlone: true }))
    text.value = '● 00:13'
    await nextTick()
    expect(document.title).toBe('● 00:13')
    text.value = null
    await nextTick()
    expect(document.title).toBe('Scribe')
    scope.stop()
})

it('the minutes read day and time without what stands behind them', () => {
    const read = readTranscript('Titel\n\nScribe - 28.12.2026, 08:30:37 – 09:15:02 · Nur das Mikrofon wurde aufgenommen, nicht der Videoanruf\n\nAnna (00:00:01 - 00:00:05)\n\nGuten Morgen.')
    expect(read).toMatchObject({ date: '28.12.2026', start: '08:30', end: '09:15', remark: 'Nur das Mikrofon wurde aufgenommen, nicht der Videoanruf', body: 'Anna (00:00:01 - 00:00:05)\nGuten Morgen.' })
    expect(readTranscript('Titel\n\nScribe - 12/24/2026, 8:30:37 AM\n\nHallo')).toMatchObject({ date: '12/24/2026', start: '8:30 AM', end: '', remark: '' })
})
