// Site header + footer, drawn into every page. Loads before anything else
// and needs no backend, so the navigation works even when Supabase is down
// (components/header-auth.js then swaps in "Hi, name" when signed in).
// Also wires the skip-to-content link, sticky header scroll elevation,
// [data-reveal] scroll transitions, and a polite aria-live announcer.

import { ROUTES } from '../core/routes.js';

// ---------- PART 1: Shared logo artwork ----------
const TOOTH_TEAL =
  '<svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">' +
  '<path d="M16 5c-2-2-6-2.5-8.5 0C5 7.5 5.5 11 6.5 14c1 3 1.5 5 2 8 .4 2.5 1.4 5 3 5s2-3 2.5-5c.3-1.2 1-2 2-2s1.7.8 2 2c.5 2 1 5 2.5 5s2.6-2.5 3-5c.5-3 1-5 2-8 1-3 1.5-6.5-1-9-2.5-2.5-6.5-2-8.5 0z" fill="#1F3B3D" />' +
  '</svg>';

const TOOTH_WHITE =
  '<svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">' +
  '<path d="M16 5c-2-2-6-2.5-8.5 0C5 7.5 5.5 11 6.5 14c1 3 1.5 5 2 8 .4 2.5 1.4 5 3 5s2-3 2.5-5c.3-1.2 1-2 2-2s1.7.8 2 2c.5 2 1 5 2.5 5s2.6-2.5 3-5c.5-3 1-5 2-8 1-3 1.5-6.5-1-9-2.5-2.5-6.5-2-8.5 0z" fill="#ffffff" />' +
  '</svg>';

// ---------- PART 2: Nav links (edit labels/order here) ----------
const NAV = [
  [ROUTES.home, 'Home'],
  [ROUTES.about, 'About'],
  [ROUTES.services, 'Services'],
  [ROUTES.contact, 'Contact'],
];

// "/", "/index.html" and "/pages/" style addresses all mean the same page.
const samePage = (href) => {
  const clean = (p) => p.replace(/index\.html$/, '');
  return clean(new URL(href, document.baseURI).pathname) === clean(location.pathname);
};

// ---------- PART 3: Build header + footer + skip link ----------
function renderLayout() {
  const mainEl = document.querySelector('main');
  if (mainEl && !mainEl.id) mainEl.id = 'main-content';

  const headerSlot = document.getElementById('header-slot');
  if (headerSlot) {
    const links = NAV.map(([href, label]) =>
      `<a href="${href}"${samePage(href) ? ' aria-current="page"' : ''}>${label}</a>`
    ).join('');
    const skipHref = mainEl ? `#${mainEl.id}` : '#main-content';
    headerSlot.innerHTML =
      `<a class="skip-link" href="${skipHref}">Skip to main content</a>` +
      '<header class="site-header">' +
      `<a class="brand" href="${ROUTES.home}" aria-label="DentaCare home">${TOOTH_TEAL}<span>Denta<span class="care">Care</span></span></a>` +
      '<div class="nav-panel" id="siteNavPanel">' +
      `<nav aria-label="Main">${links}</nav>` +
      '<div class="auth">' +
      `<a class="btn btn-ghost" href="${ROUTES.signup}">Sign Up</a>` +
      `<a class="btn btn-solid" href="${ROUTES.login}">Log In</a>` +
      '</div></div>' +
      '<button class="nav-toggle" type="button" aria-expanded="false" aria-controls="siteNavPanel" aria-label="Open menu">' +
      '<span class="nav-toggle-bar" aria-hidden="true"></span><span class="nav-toggle-bar" aria-hidden="true"></span>' +
      '</button></header>';

    const header = headerSlot.querySelector('.site-header');
    if (header) {
      wireHeaderElevation(header);
      wireMobileMenu(header);
    }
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
      '<p><strong>Location</strong><br>Batangas, Philippines</p>' +
      '<p><strong>Contact number</strong><br>+63 900 000 0000</p></div>' +
      `<nav class="footer-menu" aria-label="Footer"><h3>Menu</h3>${menu}<a href="${ROUTES.privacy}">Privacy Policy</a><a href="${ROUTES.terms}">Terms of Care</a></nav>` +
      '<div class="copyright"><p>&copy; 2026 DentaCare Clinic. All rights reserved.</p>' +
      `<div class="footer-legal"><a href="${ROUTES.privacy}">Privacy Policy</a><a href="${ROUTES.terms}">Terms of Care</a></div>` +
      '</div></footer>';
  }

  if (!document.getElementById('siteLiveRegion')) {
    const live = document.createElement('p');
    live.id = 'siteLiveRegion';
    live.className = 'sr-only';
    live.setAttribute('aria-live', 'polite');
    live.setAttribute('aria-atomic', 'true');
    document.body.append(live);
  }

  wireScrollReveal();
}

function wireHeaderElevation(header) {
  // Scroll work is throttled to one update per animation frame.
  let queued = false;
  const update = () => {
    queued = false;
    header.classList.toggle('is-scrolled', window.scrollY > 12);
  };
  update();
  window.addEventListener(
    'scroll',
    () => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(update);
    },
    { passive: true }
  );
}

function wireMobileMenu(header) {
  const toggle = header.querySelector('.nav-toggle');
  const panel = header.querySelector('.nav-panel');
  if (!toggle || !panel) return;
  const mobile = window.matchMedia?.('(max-width: 760px)');

  const setOpen = (open) => {
    header.classList.toggle('is-open', open);
    document.body.classList.toggle('has-nav-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    if (open) {
      // Stagger order is computed at open time so items injected later
      // (header-auth.js swaps the auth buttons) still animate in sequence.
      panel.querySelectorAll('nav a, .auth > *').forEach((el, i) => el.style.setProperty('--i', String(i)));
    }
  };

  toggle.addEventListener('click', () => setOpen(!header.classList.contains('is-open')));
  panel.addEventListener('click', (event) => {
    if (event.target.closest('a')) setOpen(false);
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && header.classList.contains('is-open')) {
      setOpen(false);
      toggle.focus();
    }
  });
  mobile?.addEventListener?.('change', (event) => {
    if (!event.matches) setOpen(false);
  });
}

function wireScrollReveal() {
  const targets = document.querySelectorAll('[data-reveal]');
  if (!targets.length) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reduced || typeof IntersectionObserver === 'undefined') {
    targets.forEach((el) => {
      el.dataset.reveal = 'visible';
    });
    return;
  }
  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.dataset.reveal = 'visible';
          io.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.12 }
  );
  targets.forEach((el) => io.observe(el));
}

export function announcePolite(message) {
  const live = document.getElementById('siteLiveRegion');
  if (!live) return;
  live.textContent = '';
  requestAnimationFrame(() => {
    live.textContent = String(message ?? '');
  });
}

renderLayout();

// Auto-mount Den patient assistant on all non-admin pages.
if (typeof location !== 'undefined' && !location.pathname.includes('/admin/')) {
  import('./den-bot.js')
    .then((m) => m.mountDenWidget())
    .catch(() => {});
}
