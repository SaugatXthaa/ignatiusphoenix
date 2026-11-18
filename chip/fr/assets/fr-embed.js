/* FR-INTEGRATION (Task 594) — Stream Badge save law for the embedded editors.
   Owner: "only save in database when user pressed saved configuration, and if user doesn't
   saves configuration or reload the configuration ui page then don't save in the local
   browser or local storage and don't save in database as well, until user saves in their
   uuid credentials."

   The vendored FR pages (stylepack.js fr_sp/fr_nv, create.js fr_cur/fr_drafts/fr_uid)
   persist their editor drafts in localStorage. Inside the Stream Badge app those drafts
   must NOT outlive the page — a reload without the owner's Save Configuration has to boot
   the last COMMITTED pack (the Task-515 law every other section obeys). When this page
   runs embedded (the app's studio / badge-editor iframes are always embedded), the whole
   localStorage API is swapped for an in-memory shim BEFORE any vendored script runs, so
   every existing localStorage call in the vendored code keeps working verbatim — it just
   no longer reaches the disk. Standalone visits (the page opened directly, window.parent
   === window) keep the real FR behaviour unchanged. */
(function () {
  'use strict';
  if (window.parent === window) return; // standalone — the real FR page, real storage
  var mem = Object.create(null);
  var shim = {
    getItem: function (k) { k = String(k); return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null; },
    setItem: function (k, v) { mem[String(k)] = String(v); },
    removeItem: function (k) { delete mem[String(k)]; },
    clear: function () { mem = Object.create(null); },
    key: function (i) { return Object.keys(mem)[i] || null; },
    get length() { return Object.keys(mem).length; },
  };
  try {
    Object.defineProperty(window, 'localStorage', { value: shim, configurable: true });
    window.FREMBED = true;
  } catch (e) {
    /* engine refused the swap — the flag stays off and the page keeps its native
       storage. Nothing else in the integration depends on the swap succeeding. */
  }
})();
