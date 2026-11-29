// Light / dark theme for the signed-in app pages: the staff dashboard, the
// staff patient record and the patient portal. The public pages stay light,
// so only those three pages load this file.
//
// A classic script loaded in <head> before the stylesheets paint, so a
// stored "dark" never flashes light first. Every button carrying
// [data-theme-toggle] flips the theme (one delegated listener, so buttons
// drawn later by header-auth.js work too) and is relabelled to name the
// theme it now switches to. The choice lives in
// localStorage and follows the person across tabs.
(function () {
  var KEY = 'dc-theme';
  var root = document.documentElement;

  function stored() {
    try {
      return localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light';
    } catch (e) {
      return 'light';
    }
  }

  function current() {
    return root.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
  }

  // The button names the theme it switches to, in its label (sr-only on the
  // icon buttons, visible in the phone menu) and its tooltip.
  function sync(button) {
    var label = current() === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    button.title = label;
    var text = button.querySelector('.theme-toggle-label');
    if (text) text.textContent = label;
    else button.setAttribute('aria-label', label);
  }

  function paint(theme) {
    root.setAttribute('data-theme', theme);
    root.style.colorScheme = theme;
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    for (var i = 0; i < buttons.length; i++) sync(buttons[i]);
  }

  function set(theme) {
    theme = theme === 'dark' ? 'dark' : 'light';
    try {
      localStorage.setItem(KEY, theme);
    } catch (e) {
      /* private mode: the theme still changes for this page */
    }
    var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Same cross-fade as a page change (base.css ::view-transition-*), where supported.
    if (!still && typeof document.startViewTransition === 'function') {
      document.startViewTransition(function () {
        paint(theme);
      });
    } else {
      paint(theme);
    }
  }

  paint(stored());

  document.addEventListener('click', function (event) {
    var button = event.target.closest ? event.target.closest('[data-theme-toggle]') : null;
    if (!button) return;
    set(current() === 'dark' ? 'light' : 'dark');
  });

  // Another tab changed it: follow along without a cross-fade.
  window.addEventListener('storage', function (event) {
    if (event.key === KEY) paint(stored());
  });

  // Buttons in the page's own markup pick up their state once it is parsed.
  document.addEventListener('DOMContentLoaded', function () {
    paint(current());
  });

  window.dcTheme = { get: current, set: set, sync: sync };
})();
