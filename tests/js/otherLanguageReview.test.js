/**
 * What a review has found when Scribe knew many languages and tried to understand what a template asks for. Now it only knows German and
 * English, and only for a whole conversation or draft. Every text is invented, or the answer of a model about an invented conversation.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('@nextcloud/l10n', () => ({ translate: (app, text) => text }))
import { buildPrompt, parseAnswer, placeholderKind } from '../../src/utils/minutes.js'
import { certainLanguage, isDraftInOther } from '../../src/utils/textLanguage.js'
import { languageOf } from '../../src/utils/tidyText.js'

const section = (name, instruction = '') => ({ name, ...placeholderKind({ name, instruction }) })
const GERMAN = 'Anna (00:00:01 - 00:00:09)\nWir haben das Angebot, und ich muss das noch mit der Firma klären. Das ist nicht viel.'
const ENGLISH = 'Anna (00:00:01 - 00:00:09)\nWe have to answer the offer, and that is for the board.'

describe('1: German minutes in headline style are no French: "des" stands in the French list', () => {
    it.each([
        // qwen3.5:9b, minutes-bench/models-results, about meeting2.txt
        'Kündigung der alten Lizenzen zum Ende des Jahres Jänner.\nVerschiebung des Umzugs des Serverraums auf April.',
        // gpt-oss:20b
        'Auswahl des passenden Schulungsanbieters nach Erhalt der Angebote.\nEntscheidung über einen möglichen Wechsel des Telefonanbieters bei Auslaufen des Vertrags im Sommer bleibt offen.',
        'Kündigung des Vertrags\nVerschiebung des Termins\nKauf des Druckers',
    ])('%s', (text) => {
        expect(languageOf(text)).not.toBe('French')
        expect(isDraftInOther([text], 'German')).toBe(false)
    })
})

describe('2: the request for an ordinary meeting stays the same with the templates Scribe brings along', () => {
    it.each([
        ['de/meeting.docx', GERMAN, 'Offene Punkte', 'Welche Fragen wurden angesprochen, aber nicht entschieden?'],
        ['de/note.docx', GERMAN, 'Worum es ging', 'Was war das Thema des Gesprächs? Antworte in ein bis zwei Sätzen.'],
        ['en/note.docx', ENGLISH, 'Topic', 'What was the conversation about? Answer in one or two sentences.'],
    ])('%s', (file, text, name, instruction) => {
        const prompt = buildPrompt([section('Aufgaben'), section(name, instruction)], text)
        expect(prompt).toContain('- Write in the language of the text, in plain sentences')
        expect(prompt).toMatch(/=== End of transcript ===$/)
    })
})

describe('3: a language Scribe does not know is not taken for a similar one. Talk has captions in more languages than Scribe', () => {
    it.each([
        ['Ukrainian', 'Добрий день, починаємо. Нам треба домовитися про дату, бо вже пізно. Я надішлю це до пʼятниці, а ти подивишся договір.'],
        ['Bulgarian', 'Добър ден, започваме. Трябва да се разберем за датата, защото вече е късно.'],
        ['Persian', 'سلام، شروع می‌کنیم. باید درباره تاریخ توافق کنیم چون دیر شده است.'],
        ['Czech', 'Dobrý den, začneme. Musíme se dohodnout na termínu, protože to už je pozdě. Já to pošlu do pátku a ty se podíváš na smlouvu. Je to od firmy z Brna, ale není to levné.'],
        ['Croatian', 'Dobar dan, počinjemo. Moramo se dogovoriti o terminu jer je već kasno. Ja ću to poslati do petka, a ti pogledaj ugovor. To je od firme iz Zagreba, i nije jeftino. Da, to je na redu i za nas.'],
        ['Danish', 'Goddag, vi begynder. Vi skal blive enige om datoen, for det er allerede sent. Jeg sender det på fredag, og du ser på kontrakten. Den er fra firmaet i Aarhus. Er der andet? Nej, det er det.'],
        ['Swedish', 'Hej, vi börjar. Vi måste komma överens om datum, för det är redan sent. Jag skickar det på fredag och du tittar på avtalet. Det är från firman i Malmö, men det är inte billigt.'],
        ['Turkish', 'Merhaba, başlıyoruz. Tarih konusunda anlaşmamız lazım, çünkü geç oldu. Ben cuma gününe kadar gönderirim, sen de sözleşmeye bakarsın.'],
        ['Hungarian', 'Jó napot, kezdjük. Meg kell állapodnunk az időpontban, mert már késő van. Én elküldöm péntekig, te pedig megnézed a szerződést.'],
    ])('%s', (language, text) => { expect(certainLanguage(Array(9).fill(text).join('\n'))).toBeNull() })
})

// 4: a template asks for a language in the words people use: see requests.test.js. Nobody tries to understand them any more.

describe('5: short and in dialect', () => {
    it('"I" is no Polish', () => {
        expect(languageOf("I'm sorry, I can't. I'll do it on Monday. I think I can. Okay, I'll ask Eva.")).not.toBe('Polish')
        // nemotron-3.5-lightning about an invented call
        expect(languageOf('Anna Berger: I will ask them by then\nJonas Wolf: I can call the rental company by Wednesday\nMiriam Kaya: I will send them our list of bugs today\nJonas Wolf: I will tell the two branch managers by tomorrow')).not.toBe('Polish')
    })
    it('"des" for "das", as people speak in Vienna, is no French', () => {
        const text = 'Des is ned so schlimm. I hab des scho gmacht. Na, des geht si aus, aber des mit da Leiter, des mach i morgen.'
        expect(languageOf(text)).not.toBe('French')
        // Not certain, so the request says "the language of the text"
        expect(certainLanguage(text)).toBeNull()
    })
})

afterEach(() => { document.documentElement.lang = '' })
it('6: a model that repeats the instruction of a section has written nothing, also with the language behind it', () => {
    document.documentElement.lang = 'de'
    const sections = [section('Beschlüsse'), section('Kurzfassung', 'Fasse auf Deutsch zusammen.')]
    const asked = buildPrompt(sections, ENGLISH, {}, 'English').split('### 1 Decisions\n')[1].split('\n')[0]
    expect(parseAnswer(`### 1 Decisions\n${asked}\n### 2 Kurzfassung\nKurz.`, sections)[0]).toBe('')
})
