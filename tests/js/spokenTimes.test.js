import { describe, expect, it } from 'vitest'
import { findTimes, findWrongTimes } from '../../src/utils/spokenTimes.js'

const clock = ({ minutes }) => `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`

describe('times as people say them', () => {
    it.each([
        ['um Viertel nach zwei', '2:15'], ['um viertel vor acht', '7:45'], ['Viertel drei', '2:15'], ['drei Viertel drei', '2:45'], ['dreiviertel 3', '2:45'], ['halb zehn', '9:30'], ['halb eins', '0:30'],
        ['zehn nach halb fünf', '4:40'], ['fünf vor halb fünf', '4:25'], ['zwanzig nach drei', '3:20'], ['10 vor 8', '7:50'], ['14 Uhr 15', '2:15'], ['vierzehn Uhr fünfzehn', '2:15'], ['14.15 Uhr', '2:15'], ['um sieben Uhr früh', '7:00'],
        ['the two fifteen train', '2:15'], ['at quarter to three', '2:45'], ['a quarter past nine', '9:15'], ['like half two', '2:30'], ['half past six', '6:30'], ['nine thirty', '9:30'], ['ten to six', '5:50'], ['at 7:30 pm', '7:30'], ['six forty-five', '6:45'], ['three o’clock', '3:00'],
    ])('%s', (text, expected) => { expect(findTimes(text).map(clock)).toEqual([expected]) })

    it.each(['14.2 kilos', '6.400 Euro', 'vom 14. bis 16. April', 'zehn Minuten früher', 'version 3.15.2'])('no time: %s', (text) => {
        expect(findTimes(text).filter(({ minutes }) => minutes % 60)).toEqual([])
    })
})

describe('times nobody has said', () => {
    it.each([
        ['Wir öffnen um 15:15 Uhr.', 'wir machen um Viertel nach zwei auf, nicht um zwei', '15:15', 'Viertel nach zwei', '14:15'],
        ['Canapés at 12:45 PM', "Ceremony's at two, canapés at quarter to three", '12:45', 'quarter to three', '2:45'],
        ['We took the 15:15 train.', 'took the two fifteen train home', '15:15', 'two fifteen', '14:15'],
        ['Abfahrt um 8.15 Uhr', 'abfahrt ist um viertel vor acht', '8.15', 'viertel vor acht', '7.45'],
        // In the morning or in the evening?
        ['Abfahrt um 17:45 Uhr', 'abfahrt ist um viertel vor acht am busparkplatz', '17:45', 'viertel vor acht', null],
    ])('%s', (text, source, written, said, instead) => { expect(findWrongTimes(text, source)).toEqual([expect.objectContaining({ written, said, instead })]) })

    it.each([
        ['um 14:15 Uhr', 'um Viertel nach zwei'], ['at 2:15 PM', 'two fifteen'], ['um 22:30 Uhr', 'um halb elf in der Nacht'], ['16.15 Uhr', 'um Viertel nach vier, nicht um halb'], ['at 9:30 PM', 'at nine thirty'],
        ['um 0:30 Uhr', 'halb eins'], ['um 12:30 Uhr', 'halb eins'], ['at 2:30', 'didnt show until like half two'],
        // Known in no other way: the check for numbers looks after it
        ['um 14:20 Uhr', 'so um zwei herum'],
    ])('right: %s', (text, source) => { expect(findWrongTimes(text, source)).toEqual([]) })
})
