import { translate as t } from '@nextcloud/l10n'
import { tellError, tellNews } from './tell.js'

/**
 * The AI has looked through a transcript. It takes minutes, so most people are somewhere else by then.
 *
 * @param {object} run see useLookThrough(). `count` is null if the transcript is not open.
 */
export function tellLooked({ title, state, count, hints, isOff }) {
    const plain = { escape: false, sanitize: false }
    if (state === 'off' || isOff) tellError(t('scribe', 'The administrators have switched off the AI for texts.'))
    else if (state === 'failed') tellError(t('scribe', 'The AI did not answer about “{title}”.', { title }, undefined, plain))
    else if (count === null) tellNews(t('scribe', 'The AI has read “{title}”. Its suggestions stand in the overview there.', { title }, undefined, plain))
    else {
        const news = [count && t('scribe', 'New suggestions: {count}', { count }), hints && (hints === 1 ? t('scribe', 'Something else was said later about one entry in the overview.') : t('scribe', 'Something else was said later about {count} entries in the overview.', { count: hints }))].filter(Boolean)
        tellNews(news.length ? news.join('. ') : t('scribe', 'The AI has found nothing new.'))
    }
}
