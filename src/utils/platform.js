import { loadState } from '@nextcloud/initial-state'

/**
 * How users know this Nextcloud. Organisations with their own branding often
 * call it something else. The admin can set the name; otherwise it is the one
 * from Nextcloud's theming.
 *
 * Use it in every text for users: t('scribe', 'People in {platform}', { platform: platformName() }, undefined, { escape: false, sanitize: false })
 */
export const platformName = () => loadState('scribe', 'config', {}).platformName || 'Nextcloud'
