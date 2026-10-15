// Shared site header + footer, injected into every page.
// This keeps the Sign Up / Log In buttons and nav in ONE place instead of
// copy-pasted across 7 HTML files. Pages only need two empty slots:
//   <div id="header-slot"></div>  (top of <body>)
//   <div id="footer-slot"></div>  (before the scripts)
// The active nav item is derived from the current filename.

// ---------- PART 1: Shared logo artwork ----------
const TOOTH_TEAL =
  '<svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">' +
  '<path d="M16 5c-2-2-6-2.5-8.5 0C5 7.5 5.5 11 6.5 14c1 3 1.5 5 2 8 .4 2.5 1.4 5 3 5s2-3 2.5-5c.3-1.2 1-2 2-2s1.7.8 2 2c.5 2 1 5 2.5 5s2.6-2.5 3-5c.5-3 1-5 2-8 1-3 1.5-6.5-1-9-2.5-2.5-6.5-2-8.5 0z" fill="#137C82" />' +
  '</svg>';

const TOOTH_WHITE =
  '<svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">' +
  '<path d="M16 5c-2-2-6-2.5-8.5 0C5 7.5 5.5 11 6.5 14c1 3 1.5 5 2 8 .4 2.5 1.4 5 3 5s2-3 2.5-5c.3-1.2 1-2 2-2s1.7.8 2 2c.5 2 1 5 2.5 5s2.6-2.5 3-5c.5-3 1-5 2-8 1-3 1.5-6.5-1-9-2.5-2.5-6.5-2-8.5 0z" fill="#ffffff" />' +
  '</svg>';

// ---------- PART 2: Nav links (edit labels/order here) ----------
const NAV = [
  ['index.html', 'Home'],
  ['about.html', 'About'],
  ['services.html', 'Services'],
  ['contact.html', 'Contact'],
];

// ---------- PART 3: Build header + footer into the page slots ----------
export function renderLayout() {
  const page = (location.pathname.split('/').pop() || 'index.html').split(/[?#]/)[0];

  const headerSlot = document.getElementById('header-slot');
  if (headerSlot) {
    const links = NAV.map(([href, label]) =>
      `<a href="${href}"${href === page ? ' aria-current="page"' : ''}>${label}</a>`
    ).join('');
    headerSlot.innerHTML =
      '<header class="site-header">' +
      `<a class="brand" href="index.html" aria-label="DentaCare home">${TOOTH_TEAL}<span>Denta<span class="care">Care</span></span></a>` +
      `<nav aria-label="Main">${links}</nav>` +
      '<div class="auth">' +
      '<a class="btn btn-ghost" href="signup.html">Sign Up</a>' +
      '<a class="btn btn-solid" href="login.html">Log In</a>' +
      '</div></header>';
  }

  const footerSlot = document.getElementById('footer-slot');
  if (footerSlot) {
    const menu = NAV.map(([href, label]) => `<a href="${href}">${label}</a>`).join('');
    footerSlot.innerHTML =
      '<footer class="site-footer" id="contact">' +
      '<div class="footer-brand"><div class="brand brand-light">' +
      `${TOOTH_WHITE}<span>DentaCare Clinic</span>` +
      '</div></div>' +
      '<div class="footer-info"><h3>Information</h3>' +
      '<p><strong>Location</strong><br>Your clinic address here</p>' +
      '<p><strong>Contact number</strong><br>0900 000 0000</p></div>' +
      `<nav class="footer-menu" aria-label="Footer"><h3>Menu</h3>${menu}</nav>` +
      '<p class="copyright">&copy; 2026 DentaCare Clinic. All rights reserved.</p>' +
      '</footer>';
  }
}
