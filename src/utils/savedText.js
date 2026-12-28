import { translate as t } from '@nextcloud/l10n'

/** Where a transcript or a recording is now */
export const savedText = (folder) => t('scribe', 'Saved in Files › {folder}', { folder: folder.replace(/^\//, '') }, undefined, { escape: false, sanitize: false })

/** … or not */
export const unsavedText = () => t('scribe', 'Not everything could be saved. What is missing only stands on this page: copy the text before you leave.')
