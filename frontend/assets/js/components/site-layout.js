// Site header + footer, drawn into every page. Loads before anything else
// and needs no backend, so the navigation works even when Supabase is down
// (components/header-auth.js then swaps in "Hi, name" when signed in).
// Also wires the skip-to-content link, sticky header scroll elevation,
// [data-reveal] scroll transitions, bounded [data-parallax] depth, and a
// polite aria-live announcer.

import { ROUTES } from '../core/routes.js';
import { CLINIC_PHONE, CLINIC_EMAIL, CLINIC_SOCIAL, telHref, mailHref } from '../core/clinic-contact.js';

// ---------- PART 1: Shared logo artwork ----------
const TOOTH_TEAL =
  '<svg width="28" height="28" viewBox="0 0 32 32" aria-hidden="true">' +
  '<path d="M16 5c-2-2-6-2.5-8.5 0C5 7.5 5.5 11 6.5 14c1 3 1.5 5 2 8 .4 2.5 1.4 5 3 5s2-3 2.5-5c.3-1.2 1-2 2-2s1.7.8 2 2c.5 2 1 5 2.5 5s2.6-2.5 3-5c.5-3 1-5 2-8 1-3 1.5-6.5-1-9-2.5-2.5-6.5-2-8.5 0z" fill="#1F3B3D" />' +
  '</svg>';

const TOOTH_WHITE =
  '<svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">' +
  '<path d="M16 5c-2-2-6-2.5-8.5 0C5 7.5 5.5 11 6.5 14c1 3 1.5 5 2 8 .4 2.5 1.4 5 3 5s2-3 2.5-5c.3-1.2 1-2 2-2s1.7.8 2 2c.5 2 1 5 2.5 5s2.6-2.5 3-5c.5-3 1-5 2-8 1-3 1.5-6.5-1-9-2.5-2.5-6.5-2-8.5 0z" fill="#ffffff" />' +
  '</svg>';

// Light / dark switch: moon offers dark, sun offers light. core/theme.js
// (in every page's <head>) handles the click and writes the label.
const THEME_TOGGLE =
  '<button class="theme-toggle" type="button" data-theme-toggle title="Switch to dark theme">' +
  '<svg class="theme-icon theme-icon--moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z" /></svg>' +
  '<svg class="theme-icon theme-icon--sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" /><path d="M12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4" /></svg>' +
  '<span class="theme-toggle-label">Switch to dark theme</span></button>';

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
      `<a class="btn btn-ghost" href="${ROUTES.login}">Log in</a>` +
      `<a class="btn btn-ghost" href="${ROUTES.signup}">Sign up</a>` +
      `<a class="btn btn-solid" href="${ROUTES.book}">Book an appointment</a>` +
      THEME_TOGGLE +
      '</div></div>' +
      '<button class="nav-toggle" type="button" aria-expanded="false" aria-controls="siteNavPanel" aria-label="Open menu">' +
      '<span class="nav-toggle-bar" aria-hidden="true"></span><span class="nav-toggle-bar" aria-hidden="true"></span>' +
      '</button></header>';

    const header = headerSlot.querySelector('.site-header');
    if (header) {
      header.querySelectorAll('[data-theme-toggle]').forEach((button) => window.dcTheme?.sync(button));
      wireHeaderElevation(header);
      wireMobileMenu(header);
    }
  }

  const footerSlot = document.getElementById('footer-slot');
  if (footerSlot) {
    const list = (items) => `<ul>${items.map(([href, label]) => `<li><a href="${href}">${label}</a></li>`).join('')}</ul>`;
    footerSlot.innerHTML =
      '<footer class="site-footer" id="contact"><div class="footer-inner">' +
      '<div class="footer-brand">' +
      `<a class="brand brand-light" href="${ROUTES.home}" aria-label="DentaCare Clinic home">${TOOTH_WHITE}<span>DentaCare Clinic</span></a>` +
      '<p class="footer-motto">Where Healthy Smiles Begin</p>' +
      '<p class="footer-summary">Gentle family dental care with live online booking Monday to Saturday.</p>' +
      `<a class="footer-cta" href="${ROUTES.book}">Book an appointment</a>` +
      '</div>' +
      `<nav class="footer-col" aria-labelledby="footerClinicTitle"><h2 id="footerClinicTitle">Clinic</h2>${list(NAV)}</nav>` +
      '<nav class="footer-col" aria-labelledby="footerAccountTitle"><h2 id="footerAccountTitle">Patient account</h2>' +
      list([
        [ROUTES.login, 'Log in'],
        [ROUTES.signup, 'Sign up'],
        [ROUTES.portal, 'Patient Portal'],
        [ROUTES.resetPassword, 'Reset password'],
      ]) +
      '</nav>' +
      '<div class="footer-info">' +
      '<div class="footer-info-head"><h2>Visit and hours</h2></div>' +
      '<dl>' +
      '<div><dt>Location</dt><dd>Alangilan, Batangas, Philippines</dd></div>' +
      `<div><dt>Phone</dt><dd><a href="${telHref(CLINIC_PHONE)}">${CLINIC_PHONE}</a></dd></div>` +
      `<div><dt>Email</dt><dd><a href="${mailHref(CLINIC_EMAIL)}">${CLINIC_EMAIL}</a></dd></div>` +
      '<div><dt>Hours</dt><dd>Mon to Sat, 9:00 AM to 5:00 PM · Sun and public holidays closed</dd></div>' +
      '</dl>' +
      '<ul class="footer-social" aria-label="DentaCare on social media">' +
      CLINIC_SOCIAL.map(
        ({ label, href }) =>
          `<li><a href="${href}" target="_blank" rel="noopener noreferrer">${label}<span class="sr-only"> (opens in a new tab)</span></a></li>`
      ).join('') +
      '</ul>' +
      `<a class="footer-urgent" href="${ROUTES.contact}#urgent">Urgent dental problem?</a>` +
      '</div>' +
      '<div class="copyright"><p>&copy; 2026 DentaCare Clinic. All rights reserved.</p>' +
      `<nav class="footer-legal" aria-label="Legal"><a href="${ROUTES.privacy}">Privacy Policy</a><a href="${ROUTES.terms}">Terms of Care</a></nav>` +
      '</div></div></footer>';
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
  wireParallax();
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
  const mobile = window.matchMedia?.('(max-width: 980px)'); // matches the layout.css menu breakpoint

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

// Homepage (body.home-ap) editorial sections join the same line-by-line reveal.
// The bespoke hero (.hero-title) and the word-by-word promise
// (#taglineRevealText) keep their own choreography in home.js.
const LINE_TEXT_SELECTOR =
  'h1:not(.hero-title), h2:not(#taglineRevealText), h3, .lp-lead, .section-sub, .page-hero p, .about-text p, .mv p, .problem-item p, .benefit-item p, .proof-row p, .values-grid p, .final-cta-inner p, .cta-band p, .service p, .lp-card p, .dentist p, .gallery-grid figcaption, ' +
  '.ap-h1, .ap-h2, .ap-h3, .ap-lead, .promises h3, .promises p, .how-steps h3, .how-steps p, .close-title, .close-text, .ap-close-text, .values-ledger p, .note-list p, .auth-aside-list li, ' +
  '.gate-text, .path-body p, .doc-row p, .doc-close p, .lost-row-text';

const LINE_GROUP_SELECTOR =
  '.lp-head, .problem-item, .benefit-item, .editorial-media-stage, .service, .how-steps > li, .timeline-box, .proof-row, .faq-head, .faq-item, .final-cta-card, .about-text, .about-photo, .mv > div, .dentist, .gallery-grid > figure, .values-grid > div, .services-toolbar, .contact-info, .map, #inquiryForm, ' +
  '.section-head, .split-copy, .promises > li, .index-row, .plate, .visit-head, .timeline-tabs, .visit-panels, .close-inner, ' +
  '.ap-section-head, .ap-plate, .ap-close-inner, .about-story-copy, .values-ledger > li, .note-list > li, .inquiry-copy, ' +
  '.gate-copy, .path-step, .doc-row, .doc-close, .lost-row, .portal-gate-row';

// Groups whose lines carry the motion on their own (no extra group fade/lift).
const TEXT_ONLY_GROUP_SELECTOR =
  '.lp-head, .faq-head, .about-text, .mv > div, .values-grid > div, .section-head, .split-copy, .visit-head, .ap-section-head, .about-story-copy, .inquiry-copy, ' +
  '.path-step, .doc-row';

let isSplittingLines = false;

function tokenizeNodes(nodes) {
  const tokens = [];
  for (const node of nodes) {
    if (node.nodeType === 3) {
      String(node.textContent || '')
        .split(/(\s+)/)
        .forEach((part) => {
          if (!part) return;
          if (/^\s+$/.test(part)) tokens.push({ type: 'space' });
          else tokens.push({ type: 'word', text: part });
        });
    } else if (node.nodeType === 1) {
      if (node.nodeName === 'BR') {
        tokens.push({ type: 'br' });
      } else if (node.nodeName === 'STRONG' || node.nodeName === 'EM' || node.nodeName === 'B') {
        const tag = node.nodeName.toLowerCase();
        const cls = node.className || '';
        String(node.textContent || '')
          .split(/(\s+)/)
          .forEach((part) => {
            if (!part) return;
            if (/^\s+$/.test(part)) tokens.push({ type: 'space' });
            else tokens.push({ type: 'styledWord', tag, className: cls, text: part });
          });
      } else {
        tokens.push({ type: 'element', node: node.cloneNode(true) });
      }
    }
  }
  return tokens;
}

function buildTokenNode(token) {
  if (token.type === 'word') {
    return document.createTextNode(token.text);
  }
  if (token.type === 'styledWord') {
    const el = document.createElement(token.tag);
    if (token.className) el.className = token.className;
    el.textContent = token.text;
    return el;
  }
  if (token.type === 'element') {
    return token.node.cloneNode(true);
  }
  return document.createTextNode('');
}

function splitElementIntoLines(el, startLineIndex = 0, forceResplit = false) {
  if (!el || el.id === 'taglineRevealText' || el.closest('#taglineRevealText')) return 0;
  if (el.closest('[hidden], dialog:not([open])')) return 0;
  // Live regions are rewritten by script (the chosen dentist's name, for one);
  // a resize would otherwise restore the cached first text over the live one.
  if (el.closest('[aria-live]')) return 0;

  if (el.dataset.lineSplit === 'true' && !forceResplit) {
    const existing = el.querySelectorAll(':scope > .scroll-line-mask > .scroll-line');
    existing.forEach((line, i) => {
      line.style.setProperty('--line-i', String(Math.min(startLineIndex + i, 8)));
    });
    return existing.length;
  }

  if (!el._originalNodes) {
    el._originalNodes = [...el.childNodes].map((n) => n.cloneNode(true));
  }

  const sourceNodes = el._originalNodes.map((n) => n.cloneNode(true));
  const rawText = sourceNodes.map((n) => n.textContent || '').join('').trim();
  if (!rawText) return 0;

  const hasLayout = typeof el.getClientRects === 'function' && el.getClientRects().length > 0;
  const tokens = tokenizeNodes(sourceNodes);
  if (!tokens.length) return 0;

  isSplittingLines = true;
  try {
    if (!hasLayout) {
      el.textContent = '';
      const mask = document.createElement('span');
      mask.className = 'scroll-line-mask';
      const line = document.createElement('span');
      line.className = 'scroll-line';
      line.style.setProperty('--line-i', String(Math.min(startLineIndex, 8)));
      sourceNodes.forEach((n) => line.append(n));
      mask.append(line);
      el.append(mask);
      el.dataset.lineSplit = 'true';
      return 1;
    }

    // 1. Render measurement spans in one pass to detect visual line breaks
    el.textContent = '';
    const measured = [];
    for (const token of tokens) {
      if (token.type === 'space') {
        el.append(document.createTextNode(' '));
      } else if (token.type === 'br') {
        const br = document.createElement('br');
        el.append(br);
        measured.push({ token, span: null, forceBreak: true });
      } else {
        const span = document.createElement('span');
        span.className = 'scroll-measure-token';
        span.append(buildTokenNode(token));
        el.append(span);
        measured.push({ token, span, forceBreak: false });
      }
    }

    // 2. Read offsetTop in a single layout pass to group tokens into visual lines
    const lines = [];
    let currentLine = [];
    let currentTop = null;

    for (const item of measured) {
      if (item.forceBreak) {
        if (currentLine.length) {
          lines.push(currentLine);
          currentLine = [];
        }
        currentTop = null;
        continue;
      }
      const top = item.span.offsetTop;
      if (currentTop !== null && Math.abs(top - currentTop) > 5 && currentLine.length) {
        lines.push(currentLine);
        currentLine = [item.token];
        currentTop = top;
      } else {
        currentLine.push(item.token);
        if (currentTop === null) currentTop = top;
      }
    }
    if (currentLine.length) lines.push(currentLine);

    if (!lines.length) {
      el.textContent = '';
      sourceNodes.forEach((n) => el.append(n));
      return 0;
    }

    // 3. Build masked .scroll-line-mask > .scroll-line elements
    el.textContent = '';
    lines.forEach((lineTokens, idx) => {
      const mask = document.createElement('span');
      mask.className = 'scroll-line-mask';

      const line = document.createElement('span');
      line.className = 'scroll-line';
      line.style.setProperty('--line-i', String(Math.min(startLineIndex + idx, 8)));

      lineTokens.forEach((tok, tokIdx) => {
        if (tokIdx > 0) line.append(document.createTextNode(' '));
        line.append(buildTokenNode(tok));
      });

      mask.append(line);
      el.append(mask);
    });

    el.dataset.lineSplit = 'true';
    return lines.length;
  } finally {
    isSplittingLines = false;
  }
}

export function wireScrollReveal() {
  const targets = [...document.querySelectorAll('[data-reveal]')];
  if (!targets.length) return;
  const reduced = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  if (reduced || typeof IntersectionObserver === 'undefined') {
    targets.forEach((el) => {
      el.dataset.reveal = 'visible';
    });
    return;
  }

  const io = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const target = entry.target;
        if (target.hasAttribute('data-reveal')) {
          target.dataset.reveal = 'visible';
        }
        if (target.hasAttribute('data-line-group')) {
          target.dataset.lineGroup = 'visible';
        }
        io.unobserve(target);
      }
    },
    { threshold: 0.12, rootMargin: '0px 0px -32px 0px' }
  );

  const prepareGroup = (group, colOffset = 0, alreadyVisible = false) => {
    if (group.matches?.(TEXT_ONLY_GROUP_SELECTOR)) {
      group.dataset.lineOnly = 'true';
    }
    group.style.setProperty('--group-i', String(Math.min(colOffset, 6)));

    let lineCursor = colOffset;
    const textEls = [...group.querySelectorAll(LINE_TEXT_SELECTOR)].filter(
      (el) => el.closest(LINE_GROUP_SELECTOR) === group
    );
    if (group.matches?.(LINE_TEXT_SELECTOR)) {
      textEls.unshift(group);
    }

    for (const textEl of textEls) {
      const count = splitElementIntoLines(textEl, lineCursor);
      lineCursor += Math.max(1, count);
    }

    if (alreadyVisible || group.dataset.lineGroup === 'visible') {
      group.dataset.lineGroup = 'visible';
    } else {
      group.dataset.lineGroup = 'armed';
      io.observe(group);
    }
  };

  const prepareSection = (section, forceResplit = false) => {
    const sectionDone = section.dataset.reveal === 'visible';
    const groups = [...section.querySelectorAll(LINE_GROUP_SELECTOR)];

    // Split direct standalone text elements inside the section (not owned by a sub-group)
    let standaloneCursor = 0;
    const standaloneTexts = [...section.querySelectorAll(LINE_TEXT_SELECTOR)].filter(
      (el) => !el.closest(LINE_GROUP_SELECTOR)
    );
    for (const textEl of standaloneTexts) {
      const count = splitElementIntoLines(textEl, standaloneCursor, forceResplit);
      standaloneCursor += Math.max(1, count);
    }

    // Measure horizontal row neighbors so side-by-side items cascade line-by-line
    let prevTop = null;
    let colOffset = 0;
    for (const group of groups) {
      const rectTop = Math.round(group.getBoundingClientRect?.().top ?? 0);
      if (prevTop !== null && Math.abs(rectTop - prevTop) <= 24) {
        colOffset = Math.min(colOffset + 1, 5);
      } else {
        colOffset = 0;
        prevTop = rectTop;
      }
      if (forceResplit) {
        const groupTexts = [...group.querySelectorAll(LINE_TEXT_SELECTOR)];
        groupTexts.forEach((t) => splitElementIntoLines(t, colOffset, true));
      } else {
        prepareGroup(group, colOffset, sectionDone);
      }
    }

    if (!sectionDone) {
      section.dataset.reveal = 'armed';
      io.observe(section);
    }
  };

  targets.forEach((section) => prepareSection(section));

  // Sections that start [hidden] (a gate shown only after the sign-in check)
  // could not be measured into lines yet; prepare them the moment they show,
  // before the observer's first callback can mark them visible.
  if (typeof MutationObserver !== 'undefined') {
    const shown = new MutationObserver((records) => {
      for (const { target } of records) {
        if (target.hidden || target.dataset.reveal === 'visible') continue;
        prepareSection(target);
      }
    });
    targets
      .filter((section) => section.hidden)
      .forEach((section) => shown.observe(section, { attributes: true, attributeFilter: ['hidden'] }));
  }

  // Watch dynamically hydrated grids (#homeServiceGrid, #servicesGrid, #teamGrid)
  if (typeof MutationObserver !== 'undefined') {
    const dynamicGrids = document.querySelectorAll('#homeServiceGrid, #servicesGrid, #teamGrid');
    if (dynamicGrids.length) {
      const mo = new MutationObserver((mutations) => {
        if (isSplittingLines) return;
        for (const m of mutations) {
          const grid = m.target.closest?.('#homeServiceGrid, #servicesGrid, #teamGrid') || m.target;
          const parentSection = grid.closest?.('[data-reveal]');
          const sectionVisible = parentSection?.dataset.reveal === 'visible';
          const items = [...grid.querySelectorAll('.service, .dentist')];
          items.forEach((item, idx) => {
            if (item.dataset.lineGroup) return;
            prepareGroup(item, idx % 4, false);
            if (sectionVisible) {
              requestAnimationFrame(() => {
                item.dataset.lineGroup = 'visible';
              });
            }
          });
        }
      });
      dynamicGrids.forEach((g) => mo.observe(g, { childList: true }));
    }
  }

  // Lines measured before the web fonts arrived break in the wrong places once
  // Manrope and Marcellus swap in (ragged one-word lines on phones): measure again.
  if (document.fonts && document.fonts.status !== 'loaded') {
    document.fonts.ready.then(() => {
      targets.forEach((section) => {
        if (!section.hidden) prepareSection(section, true);
      });
    });
  }

  // Re-split visual lines on viewport width change so responsive line wrapping stays exact
  let lastWidth = window.innerWidth || 0;
  let resizeTimer = null;
  window.addEventListener(
    'resize',
    () => {
      const w = window.innerWidth || 0;
      if (Math.abs(w - lastWidth) < 18) return;
      lastWidth = w;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        targets.forEach((section) => prepareSection(section, true));
      }, 140);
    },
    { passive: true }
  );
}

// ---------- Bounded depth parallax ([data-parallax="0.06"]) ----------
// Viewport-gated (IntersectionObserver) and rAF-throttled. Writes only the
// --parallax-y custom property so CSS composes it with hover transforms; the
// image's own CSS scale supplies the headroom that keeps its frame covered.
const PARALLAX_MAX_PX = 22;
// Must stay below half the CSS headroom scale (1.06 => 3% per edge).
const PARALLAX_HEADROOM = 0.025;

export function wireParallax() {
  const nodes = [...document.querySelectorAll('[data-parallax]')];
  if (!nodes.length) return;
  const reduced = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  const compact = () => Boolean(window.matchMedia?.('(max-width: 760px)').matches);
  const active = new Set();
  let queued = false;
  let cleared = false;

  const clear = () => {
    if (cleared) return;
    cleared = true;
    nodes.forEach((n) => n.style.setProperty('--parallax-y', '0px'));
  };

  const update = () => {
    queued = false;
    if (reduced() || compact()) {
      clear();
      return;
    }
    cleared = false;
    const centerY = (window.innerHeight || 900) / 2;
    for (const el of active) {
      const speed = Number.parseFloat(el.dataset.parallax || '0');
      if (!Number.isFinite(speed) || speed === 0) continue;
      // Measure the untransformed frame so the offset never feeds back into itself.
      const rect = (el.parentElement || el).getBoundingClientRect();
      const limit = Math.min(PARALLAX_MAX_PX, rect.height * PARALLAX_HEADROOM);
      const offset = (rect.top + rect.height / 2 - centerY) * speed;
      const clamped = Math.max(-limit, Math.min(limit, offset));
      el.style.setProperty('--parallax-y', `${clamped.toFixed(1)}px`);
    }
  };

  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  };

  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) active.add(entry.target);
          else active.delete(entry.target);
        }
        schedule();
      },
      { rootMargin: '120px 0px' }
    );
    nodes.forEach((n) => io.observe(n));
  } else {
    nodes.forEach((n) => active.add(n));
  }

  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  window.matchMedia?.('(prefers-reduced-motion: reduce)')?.addEventListener?.('change', schedule);
  schedule();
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

// Auto-mount Robi, the one assistant, on every page. It picks patient or
// staff mode from the signed-in user's Supabase role.
if (typeof document !== 'undefined') {
  import('./robi.js')
    .then((m) => m.mountRobi())
    .catch(() => {});
}
