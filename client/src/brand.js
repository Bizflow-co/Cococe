/*
 * The COCOCE logos. During the holiday season the server marks the page <html data-holiday="1">
 * (seasonal.js) and the versions with the Santa hat (client/public/holiday/) are shown instead;
 * they have their own addresses so the service worker's cached normal logos are never mixed up.
 */
const holiday = typeof document !== 'undefined' && Boolean(document.documentElement.dataset.holiday);

/** The round mark (sidebar, browser tab). */
export const LOGO_MARK = holiday ? '/holiday/cococe-mark.png' : '/cococe-mark.png';
/** The full logo with "Your wish is our Priority" (store header, sign-in). */
export const LOGO = holiday ? '/holiday/cococe-logo.png' : '/cococe-logo.png';
