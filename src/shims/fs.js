/**
 * fs module shim for Transformers.js
 *
 * Transformers.js checks if fs is available by calling isEmpty(fs),
 * which internally calls Object.keys(fs). If fs is null (as returned
 * by node-stdlib-browser), Object.keys(null) throws TypeError.
 *
 * By exporting an empty object instead, isEmpty(fs) correctly returns
 * true (Object.keys({}).length === 0), and FS_AVAILABLE is set to false.
 */
export default {};
