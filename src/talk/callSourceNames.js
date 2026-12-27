import { translate as t } from '@nextcloud/l10n'
import { Provider, TALK_CAPTIONS } from '../utils/engineChoice.js'

export const runsInBrowser = (provider) => [Provider.WEBSPEECH, Provider.TRANSFORMERS].includes(provider)

/** What people in a call know a source of text as */
export function sourceName(provider) {
    if (provider === TALK_CAPTIONS) return t('scribe', 'Server of your organization (Talk)') // "Captions of Talk" told people nothing
    return runsInBrowser(provider)
        ? t('scribe', 'Recognition in your browser')
        : t('scribe', 'Server of your organization')
}
