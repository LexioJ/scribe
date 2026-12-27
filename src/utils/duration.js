import { translate as t } from '@nextcloud/l10n'

/** E.g. "42 min" or "1 h 5 min", '' if unknown */
export function durationText(seconds) {
    const total = Math.max(1, Math.round(seconds / 60))
    if (!seconds) return ''
    return total < 60
        ? t('scribe', '{minutes} min', { minutes: total })
        : t('scribe', '{hours} h {minutes} min', { hours: Math.floor(total / 60), minutes: total % 60 })
}
