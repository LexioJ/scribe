import { describe, it, expect } from 'vitest'
import { callEngines, improvesLive } from '../../src/utils/engineChoice.js'

const everything = { hasCaptions: true, hasServer: true, hasBrowserSpeech: true }

describe('sources of text in a call', () => {
    it.each([
        ['auto', everything, ['talk-captions', 'whisperlivekit', 'webspeech', 'transformers']],
        ['auto', {}, ['transformers']],
        ['auto', { hasServer: true }, ['whisperlivekit', 'transformers']],
        ['offline', everything, ['webspeech', 'transformers']],
        ['server', everything, ['talk-captions', 'whisperlivekit']],
        ['server', { hasBrowserSpeech: true }, []],
    ])('%s %o', (transcriptionMode, available, expected) => {
        expect(callEngines({ transcriptionMode, ...available })).toEqual(expected)
    })
})

describe('more accurate text after a live recording', () => {
    it.each([
        [true, 'auto', true],
        [true, 'server', true],
        [true, 'offline', false], // the settings promise that sound does not leave the device
        [false, 'auto', false],
    ])('service %s, %s: %s', (improvesTranscripts, transcriptionMode, expected) => {
        expect(improvesLive({ improvesTranscripts, transcriptionMode })).toBe(expected)
    })
})
