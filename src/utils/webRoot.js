/**
 * Several Nextclouds may lie below one address, "/cloud1" and "/cloud2", and share the stores of the browser. So the folder is a
 * part of all names, and of what is locked. "/index.php" belongs to the same one. offlineWorker.js and offlineWorkerOff.js have
 * the same rule.
 *
 * @param {string} pathname of a page of Scribe
 */
export const rootOf = (pathname = window.location.pathname) => pathname.replace(/(?:\/index\.php)?\/apps\/scribe(?:\/.*)?$/, '')
