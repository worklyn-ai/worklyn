/* global document, matchMedia */
// Apply the saved theme before first paint to avoid a flash. Dark is the default.
// A file, not an inline script, so the Content-Security-Policy can forbid inline code.
(function () {
  var t = 'dark';
  try {
    t = localStorage.getItem('worklyn-theme') || 'dark';
  } catch {
    // Storage blocked: keep the default.
  }
  var dark = t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  if (dark) document.documentElement.classList.add('dark');
})();
