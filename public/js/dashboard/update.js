// After the server is upgraded, an open dashboard would keep running the code it was loaded with
// against the new server. Every snapshot carries the server's build fingerprint (server/build.js);
// when it changes, the page reloads itself. If someone is typing (a search, a note, a form), it
// doesn't: the banner says a new version is ready and offers the reload, and the page tries again
// on each later refresh, so it reloads as soon as nothing would be lost.

let loadedWith = null;

/** A field with text the person typed, or the one they are typing in now. */
export function typing(doc = document) {
  const a = doc.activeElement;
  if (a && a.matches?.('textarea, select, [contenteditable=""], [contenteditable="true"], input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]):not([type=hidden])')) return true;
  return [.../** @type {NodeListOf<HTMLInputElement | HTMLTextAreaElement>} */ (doc.querySelectorAll('input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=button]):not([type=submit]), textarea'))]
    .some((el) => el.value !== el.defaultValue && el.getClientRects().length > 0);
}

/**
 * Call with each snapshot's build. Returns true when a new version is waiting for the person to
 * finish typing (show the banner); reloads the page when it can.
 * @param {string | undefined} build
 * @param {{ reload?: () => void, busy?: () => boolean }} [o]
 */
export function checkBuild(build, { reload = () => location.reload(), busy = typing } = {}) {
  if (!build) return false;
  if (loadedWith == null) { loadedWith = build; return false; }
  if (build === loadedWith) return false;
  if (busy()) return true;
  reload();
  return false;
}

/** For tests: forget the build the page was loaded with. */
export function resetBuild() { loadedWith = null; }
