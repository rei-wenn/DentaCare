// Light / dark theme for the whole site: every page loads this file, and
// the switch sits in the site header (site-layout.js) and in the staff
// dashboard's top bar.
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

  // The new theme spreads out as a circle from the switch that was pressed
  // (or the middle of the screen when set() is called without one) until it
  // covers the page. Drawn with a view transition: the old page is a still
  // snapshot, the new one is clipped to a growing circle over it
  // (html.theme-swap in base.css turns off the usual cross-fade). Without
  // view transitions, or under reduced motion, the theme simply changes.
  function set(theme, origin) {
    theme = theme === 'dark' ? 'dark' : 'light';
    try {
      localStorage.setItem(KEY, theme);
    } catch (e) {
      /* private mode: the theme still changes for this page */
    }
    var still = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (still || typeof document.startViewTransition !== 'function') {
      paint(theme);
      return;
    }

    var w = window.innerWidth;
    var h = window.innerHeight;
    var x = w / 2;
    var y = h / 2;
    if (origin && origin.getBoundingClientRect) {
      var box = origin.getBoundingClientRect();
      if (box.width || box.height) {
        x = box.left + box.width / 2;
        y = box.top + box.height / 2;
      }
    }
    // Far enough to reach the farthest corner of the screen.
    var end = Math.hypot(Math.max(x, w - x), Math.max(y, h - y));

    root.classList.add('theme-swap');
    var swap = document.startViewTransition(function () {
      paint(theme);
    });
    swap.ready
      .then(function () {
        root.animate(
          {
            clipPath: [
              'circle(0px at ' + x + 'px ' + y + 'px)',
              'circle(' + end + 'px at ' + x + 'px ' + y + 'px)',
            ],
          },
          {
            duration: 650,
            easing: 'cubic-bezier(0.65, 0, 0.35, 1)',
            pseudoElement: '::view-transition-new(root)',
          }
        );
      })
      .catch(function () {
        /* transition skipped: the theme is already painted */
      });
    function settle() {
      root.classList.remove('theme-swap');
    }
    swap.finished.then(settle, settle);
  }

  paint(stored());

  document.addEventListener('click', function (event) {
    var button = event.target.closest ? event.target.closest('[data-theme-toggle]') : null;
    if (!button) return;
    set(current() === 'dark' ? 'light' : 'dark', button);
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
