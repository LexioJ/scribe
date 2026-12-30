import { describe, it, expect } from 'vitest'
import { createFakeTiptap } from './fakeTiptap.js'
import { findSectionEnd, formatTimestamp, writeEnd } from '../../src/utils/transcriptDocument.js'

const blocks = (...texts) => texts.map(text => ({ text, isTextblock: true }))
const HEADING = '(00:00:00 - 00:00:04)'
const section = { range: HEADING, writtenText: 'Wir beginnen mit dem Budget' }

describe('findSectionEnd', () => {
    it('finds the text below its heading', () => {
        expect(findSectionEnd(blocks('Titel', `Anna ${HEADING}`, 'Wir beginnen mit dem Budget'), section))
            .toEqual({ heading: 1, body: 2 })
    })

    it('still finds a section whose name and text were corrected', () => {
        expect(findSectionEnd(blocks(`Frau Berger ${HEADING}`, 'Wir starten mit dem Haushalt'), section))
            .toEqual({ heading: 0, body: 1 })
    })

    it('does not continue in a note typed below the text', () => {
        expect(findSectionEnd(blocks(`Anna ${HEADING}`, 'Wir beginnen mit dem Budget', 'Notiz: nachfragen!'), section).body).toBe(1)
    })

    it('stays inside the section', () => {
        const doc = blocks(`Anna ${HEADING}`, 'Text', 'Ben (00:00:05 - 00:00:06)', 'Wir beginnen mit dem Budget')
        expect(findSectionEnd(doc, section).body).toBe(1)
    })

    it('reports a section the user deleted', () => {
        expect(findSectionEnd(blocks('Titel', 'Wir beginnen mit dem Budget'), section)).toBeNull()
        expect(findSectionEnd(blocks(`Anna ${HEADING}`, ''), section)).toBeNull()
    })

    it('finds the last own words in a document without headings', () => {
        const plain = { ...section, range: null }
        expect(findSectionEnd(blocks('Titel', 'Wir beginnen mit dem Budget', ''), plain).body).toBe(1)
        expect(findSectionEnd(blocks('Titel', 'etwas anderes'), plain)).toBeNull()
    })
})

it('formats times, also missing ones', () => {
    expect([3725.9, 0, undefined].map(formatTimestamp)).toEqual(['01:02:05', '00:00:00', '00:00:00'])
})

describe('the end of a recording', () => {
    const [from, to, later] = [new Date(2026, 11, 25, 14), new Date(2026, 11, 25, 15, 10), new Date(2026, 11, 25, 16, 20)]
    const open = (line) => {
        const editor = createFakeTiptap()
        editor.commands.setContent(`<h1>T</h1><p><em>${line}</em></p><hr>`)
        return editor
    }
    const header = (editor) => editor.getText().split('\n\n')[1]

    // Other separators, other digits
    it.each(['de', 'en', 'da', 'fi', 'id', 'fa', 'ar-EG', 'ja', 'zh'])('is written in the language of the page (%s)', (locale) => {
        const [start, end, last] = [from.toLocaleString(locale), to.toLocaleTimeString(locale), later.toLocaleTimeString(locale)]
        const editor = open(`Scribe - ${start}`)
        writeEnd(editor, start, end)
        expect(header(editor)).toBe(`Scribe - ${start} – ${end}`)
        writeEnd(editor, null, last) // it went on
        expect(header(editor)).toBe(`Scribe - ${start} – ${last}`)
    })

    it('keeps what stands behind it for whoever reads it later', () => {
        const editor = open('Scribe - 25.12.2026, 14:00:00 · Nur das Mikrofon')
        writeEnd(editor, '25.12.2026, 14:00:00', '15:10:00')
        expect(header(editor)).toBe('Scribe - 25.12.2026, 14:00:00 – 15:10:00 · Nur das Mikrofon')
        writeEnd(editor, null, '16:20:00') // it went on
        expect(header(editor)).toBe('Scribe - 25.12.2026, 14:00:00 – 16:20:00 · Nur das Mikrofon')
    })

    it.each([['Scribe - von mir geändert', null], ['Etwas anderes', null], ['Scribe - 24.12.2026, 08:30:37', '25.12.2026, 14:00:00']])('leaves "%s" as it is', (line, started) => {
        const editor = open(line)
        writeEnd(editor, started, '15:10:00')
        expect(header(editor)).toBe(line)
    })
})
