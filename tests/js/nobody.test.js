import { describe, expect, it, vi } from 'vitest'
vi.mock('@nextcloud/l10n', () => ({ translate: (app, text, values = {}) => text.replace(/\{(\w+)\}/g, (all, key) => values[key] ?? all) }))
import { parseAnswer, placeholderKind } from '../../src/utils/minutes.js'
import { readSuggestions } from '../../src/utils/notes.js'
import { withoutNobody, withoutPlace } from '../../src/utils/nobody.js'

const ours = (name) => ({ name, ...placeholderKind({ name, instruction: '' }) })

describe('a task of nobody', () => {
    it.each([
        ['N.N.: bei der Feuerwehr anrufen', 'Bei der Feuerwehr anrufen'],
        ['N. N.: Plakat schicken (bis Mitte Jänner)', 'Plakat schicken (bis Mitte Jänner)'],
        ['Person A: Entwurf für das Plakat schicken', 'Entwurf für das Plakat schicken'],
        ['Person A und Person B: Tische bestellen', 'Tische bestellen'],
        ['Eine Person: Das neue Datum auf das Plakat schreiben', 'Das neue Datum auf das Plakat schreiben'],
        ['Speaker 2: call the plumber', 'Call the plumber'],
        ['Nicht genannter Sprecher: Stromzähler ablesen', 'Stromzähler ablesen'],
        ['Nicht namentlich genannte Person: Rampe messen', 'Rampe messen'],
        ['Nicht namentlich genannt: Rampe messen', 'Rampe messen'],
        ['Unbenannter Redner: Presse anrufen', 'Presse anrufen'],
        ['Nicht genannte Person: Kuchen mitbringen', 'Kuchen mitbringen'],
        ['Unidentified speaker: bring the ladder', 'Bring the ladder'],
        ['Sprecher (unbekannt): Saal reservieren', 'Saal reservieren'],
        ['Eine andere Person / N.N.: Saal reservieren', 'Saal reservieren'],
        ['Unknown: order the chairs by 10:30', 'Order the chairs by 10:30'],
        ['Die Person, die sich erkundigte, ob man die Kaffeemaschine reparieren kann: Frage nach, was das kostet', 'Frage nach, was das kostet'],
        ['Ein Teilnehmer: Leiter mitbringen', 'Leiter mitbringen'],
        ['Another participant: bring the ladder', 'Bring the ladder'],
        ['Die Person: Saal reservieren', 'Saal reservieren'],
        ['Der unbekannte Sprecher: Saal reservieren', 'Saal reservieren'],
        ['The person who asked about the van: check the insurance', 'Check the insurance'],
    ])('%s', (line, expected) => expect(withoutNobody(line)).toBe(expected))

    it.each([
        'Person 3: Schlüssel holen', 'Jonas Wolf: Schlüssel holen', 'Alle: Kalender prüfen', 'Whoever is on shift: count the cash', 'Person on shift: count the cash',
        'The person who is on duty: lock the door', 'Die Person, die Dienst hat: Tür zusperren', 'Die Bahn: Gleis sanieren', 'Fridge owner: clean it', 'N. Nowak: Angebot holen', 'Jemand vom Bauamt: Plan schicken',
        'Bis 15:30 anrufen', 'Zelt bestellen: eine Person kümmert sich', 'Personal: Dienstplan schreiben', 'Unidentified prawn owner: clean the fridge', 'Teilnehmer der Schulung: Unterlagen lesen', 'Unbekannte Anrufer: zurückrufen', 'Sprecher Huber: Presse informieren', 'Pressesprecherin: Text schicken',
        // All of them, or an office
        'Teilnehmer: Unterlagen mitbringen', 'Die Teilnehmer: Feedbackbogen ausfüllen', 'Die Redner: Folien schicken', 'Redner: Folien schicken', 'Sprecherin: Pressetext freigeben', 'Der Sprecher: Presse informieren', 'Speaker: send the slides', 'The speaker: send the slides',
        'Eine Person pro Abteilung: Liste abgeben', 'Someone from IT: reset the router', 'Jeder: Schlüssel abgeben', 'May: order the chairs', 'Mark: check the roof', 'Sprecher Bau AG: Angebot prüfen', 'Um 10:30: Tür aufsperren', '14:00: Lieferung annehmen',
        'Person 12: Schlüssel holen', 'Gemeinde (unbenannt): Plan schicken',
    ])('stays: %s', line => expect(withoutNobody(line)).toBe(line))

    it('is one of somebody if a voice is called like that', () => {
        expect(withoutNobody('Person A: Tische bestellen', ['Person A', 'Person B'])).toBe('Person A: Tische bestellen')
    })

    it('is one of somebody if that is the name of a person', () => {
        expect(withoutNobody('Unbekannt: Folien schicken', ['Anna Unbekannt', 'Person 2'])).toBe('Unbekannt: Folien schicken')
        expect(withoutNobody('Person: Folien schicken', ['Person 3', 'Person A'])).toBe('Folien schicken')
        expect(withoutNobody('N.N.: Folien schicken', [undefined, null, ''])).toBe('Folien schicken')
    })

    it('has nobody as a suggestion and in a draft', () => {
        const passages = [{ name: '', start: 65, end: 80, text: 'kannst du bei der Feuerwehr anrufen wegen der Fluchtwege ja mache ich' }]
        expect(readSuggestions('### 2 Tasks\nN.N.: bei der Feuerwehr anrufen [00:01:05]', passages)).toMatchObject([{ kind: 'task', person: '', text: 'Bei der Feuerwehr anrufen', at: 65 }])
        expect(parseAnswer('### 1 Aufgaben\nN.N.: Tische bestellen', [ours('Aufgaben')])).toEqual(['Tische bestellen'])
        expect(parseAnswer('### 1 Beschlüsse\nPerson A: Der Verein zahlt.', [ours('Beschlüsse')])).toEqual(['Person A: Der Verein zahlt.'])
    })

    it('stays if a template has its own instruction for tasks', () => {
        const own = { name: 'Aufgaben', ...placeholderKind({ name: 'Aufgaben', instruction: 'Write N.N. if nobody was named, and the time.' }) }
        expect(parseAnswer('### 1 Aufgaben\nN.N.: Tische bestellen (00:01:05)', [own])).toEqual(['N.N.: Tische bestellen (00:01:05)'])
    })
})

describe('the place of a task', () => {
    it('is not part of it', () => {
        expect(withoutPlace('Person 8: Inhalte ins Netz stellen (01:39:45).')).toBe('Person 8: Inhalte ins Netz stellen.')
        expect(withoutPlace('Tische bestellen [00:01:02 - 00:01:30] (bis Freitag)')).toBe('Tische bestellen (bis Freitag)')
        for (const places of ['[00:01:02]-[00:01:30]', '(00:01:02), (00:05:06)', '(00:01:02; 00:05:06)', '– (00:01:02)']) expect(withoutPlace(`Tische bestellen ${places}`)).toBe('Tische bestellen')
        expect(withoutPlace('Tische-(00:01:02) bestellen')).toBe('Tische- bestellen')
    })
    it.each(['Anrufen (bis 10:30)', 'Treffen (10:00 - 11:30)', 'Lauf in 01:39:45 schaffen', 'Abgabe (bis 12:00:00)', 'Raum (3:15 Stunden)', 'Abgabe am Freitag (23:59:59)', 'Treffen (14:00)', 'Meeting (by 2:00 pm)', 'Kurs (09:00 - 10:30)', 'Lieferung [14:00]', 'Aufnahme kürzen (01:39)'])('is something else: %s', line => expect(withoutPlace(line)).toBe(line))

    it('no longer keeps the same task twice', () => {
        const answer = '### 1 Aufgaben\nPerson 8: Inhalte ins Netz stellen.\nPerson 6: Mittel beschaffen.\nPerson 8: Inhalte ins Netz stellen (01:39:45).'
        expect(parseAnswer(answer, [ours('Aufgaben')])).toEqual(['Person 8: Inhalte ins Netz stellen.\nPerson 6: Mittel beschaffen.'])
    })
})
