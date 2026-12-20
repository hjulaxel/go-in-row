/*
 * Sets the colour scheme before the first paint, so a light-mode page never
 * flashes dark. Kept in sync with src/lib/colorScheme.ts (same storage key,
 * same theme colours). A plain file, not inline: the CSP only allows scripts
 * from 'self'.
 */
(function () {
  var scheme = 'dark';
  try {
    if (localStorage.getItem('gir:color-scheme') === 'light') scheme = 'light';
  } catch (e) {
    /* storage unavailable: dark */
  }
  document.documentElement.dataset.scheme = scheme;
  var meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', scheme === 'light' ? '#edf4f5' : '#0b1416');
})();
