import { describe, it, expect } from 'vitest'
import { nextTick, ref } from 'vue'
import { createJudge, toShare, useMicMeter } from '../../src/composables/useMicMeter.js'

const amplitude = (db) => 10 ** (db / 20)
/** Speech in frames of 50 ms: syllables, and short gaps with the noise of the room */
function play(judge, { seconds, voice = null, noise = -65, peak = null, share = 0.7, from = 0 }) {
    const answers = []
    for (let i = 0; i < seconds * 20; i++) {
        const speaks = voice !== null && (i % 10) < share * 10
        const db = speaks ? voice + (i % 3) * 2 - 4 : noise + (i % 4)
        answers.push(judge(amplitude(db), speaks && peak !== null ? peak : amplitude(db + 10), from + i * 50))
    }
    return answers
}

describe('how well the microphone hears somebody', () => {
    it('tells quiet, good and loud speech apart', () => {
        expect(play(createJudge(), { seconds: 5, voice: -45 }).at(-1)).toBe('quiet')
        expect(play(createJudge(), { seconds: 5, voice: -24 }).at(-1)).toBe('good')
        expect(play(createJudge(), { seconds: 5, voice: -8, peak: 1 }).at(-1)).toBe('loud')
    })
    it('answers within two seconds, because people look there to see whether it works', () => {
        expect(play(createJudge(), { seconds: 2, voice: -24 })).toContain('good')
    })
    it('says nothing about silence and noise', () => {
        expect(play(createJudge(), { seconds: 20 }).at(-1)).toBe(null)
        expect(play(createJudge(), { seconds: 20, noise: -45 }).at(-1)).toBe(null)
        // Somebody types: short and rare
        expect(play(createJudge(), { seconds: 20, voice: -42, share: 0.1 }).at(-1)).toBe(null)
    })
    it('keeps the answer during a pause', () => {
        const judge = createJudge()
        play(judge, { seconds: 5, voice: -24 })
        expect(new Set(play(judge, { seconds: 30, from: 5000 }))).toEqual(new Set(['good']))
    })
    it('does not flicker: a single bang changes nothing', () => {
        const judge = createJudge()
        play(judge, { seconds: 5, voice: -24 })
        expect(judge(0.5, 1, 5000)).toBe('good')
        expect(new Set(play(judge, { seconds: 5, voice: -24, from: 5050 }))).toEqual(new Set(['good']))
    })
    it('follows when somebody moves away or comes closer', () => {
        const judge = createJudge()
        play(judge, { seconds: 10, voice: -24 })
        expect(play(judge, { seconds: 8, voice: -46, from: 10_000 }).at(-1)).toBe('quiet')
        expect(play(judge, { seconds: 8, voice: -24, from: 18_000 }).at(-1)).toBe('good')
    })
    it('begins anew with every recording', async () => {
        const isActive = ref(true)
        const { loudness, verdict, hear } = useMicMeter(isActive)
        for (let i = 0; i < 100; i++) hear(amplitude(i % 10 < 7 ? -24 : -65), 0.2, i * 50)
        expect(verdict.value).toBe('good')
        expect(loudness.value).toBeGreaterThan(0.3)
        isActive.value = false
        await nextTick()
        expect([loudness.value, verdict.value]).toEqual([0, null])
    })
    it('has a bar between nothing and everything', () => {
        expect([toShare(-100), toShare(-60), toShare(-30), toShare(0)]).toEqual([0, 0, 0.5, 1])
    })
})

it('says nothing any more without fresh sound, and begins anew afterwards', () => {
    const { loudness, verdict, hear } = useMicMeter(ref(true))
    const speak = (from) => { for (let i = 0; i < 100; i++) hear(10 ** ((i % 10 < 7 ? -24 : -65) / 20), 0.2, from + i * 50) }
    speak(0)
    expect(verdict.value).toBe('good')
    hear(null, 0, 5000)
    expect([loudness.value, verdict.value]).toEqual([0, null])
    speak(6000)
    expect(verdict.value).toBe('good')
})
