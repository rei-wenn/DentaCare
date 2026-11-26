import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function walkCss(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walkCss(full) : full.endsWith('.css') ? [full] : [];
  });
}

test('CSS typography floor: zero font-size declarations below 0.75rem', () => {
  const violations = [];
  for (const file of walkCss(path.resolve('frontend/assets/css'))) {
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      const m = line.match(/font-size:\s*([0-9.]+)rem/);
      if (m && parseFloat(m[1]) < 0.75) {
        violations.push(`${path.relative(process.cwd(), file)}:${idx + 1} (${m[0]})`);
      }
    });
  }
  assert.deepEqual(violations, [], `Found font sizes < 0.75rem:\n${violations.join('\n')}`);
});

test('Design system tokens & utilities exist in base.css and components.css', () => {
  const base = fs.readFileSync(path.resolve('frontend/assets/css/base.css'), 'utf8');
  const comp = fs.readFileSync(path.resolve('frontend/assets/css/components.css'), 'utf8');

  for (const token of ['--bg-canvas', '--bg-card', '--bg-elevated', '--bg-tinted', '--ease-out-expo', '.skeleton', '.skip-link', '.glass-surface']) {
    assert.ok(base.includes(token), `base.css missing ${token}`);
  }
  for (const cls of ['.status-pill', '.toast-region', '.retry-banner', '.overflow-menu', '.stepper', '.slot-pill', '.confirm-dialog']) {
    assert.ok(comp.includes(cls), `components.css missing ${cls}`);
  }
});

test('Reduced-motion media query present in animated stylesheets', () => {
  const animated = [
    'frontend/assets/css/base.css',
    'frontend/assets/css/layout.css',
    'frontend/assets/css/components.css',
    'frontend/assets/css/pages/home.css',
    'frontend/assets/css/pages/admin.css',
    'frontend/assets/css/components/dr-quack.css',
    'frontend/assets/css/pages/about.css',
    'frontend/assets/css/pages/services.css',
    'frontend/assets/css/pages/contact.css',
    'frontend/assets/css/pages/booking.css',
    'frontend/assets/css/pages/portal.css',
    'frontend/assets/css/pages/account.css',
    'frontend/assets/css/editorial.css',
  ];
  for (const rel of animated) {
    const css = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(css.includes('prefers-reduced-motion: reduce'), `${rel} missing prefers-reduced-motion block`);
  }
});

test('Line-by-line scroll reveal contract exists in base.css, home.css, site-layout.js, and home.js', () => {
  const baseCss = fs.readFileSync(path.resolve('frontend/assets/css/base.css'), 'utf8');
  const homeCss = fs.readFileSync(path.resolve('frontend/assets/css/pages/home.css'), 'utf8');
  const siteLayoutJs = fs.readFileSync(path.resolve('frontend/assets/js/components/site-layout.js'), 'utf8');
  const homeJs = fs.readFileSync(path.resolve('frontend/assets/js/pages/home.js'), 'utf8');

  for (const selector of ['.scroll-line-mask', '.scroll-line', '[data-line-group="armed"]', '[data-line-group="visible"]', '--line-i']) {
    assert.ok(baseCss.includes(selector), `base.css missing line-by-line reveal token ${selector}`);
  }
  for (const selector of ['.reveal-line-mask', '.reveal-line', '--line-wipe']) {
    assert.ok(homeCss.includes(selector), `home.css missing tagline line-by-line selector ${selector}`);
  }
  assert.ok(!homeCss.includes('body.has-full-hero [data-reveal]'), 'home.css must not suppress [data-reveal] line-by-line scroll reveals');
  assert.ok(siteLayoutJs.includes('splitElementIntoLines'), 'site-layout.js must split text elements into visual lines');
  assert.ok(homeJs.includes('reveal-line-mask'), 'home.js must wrap tagline lines in .reveal-line-mask for line-by-line scroll reveal');
});

const PATIENT_STYLESHEETS = [
  'frontend/assets/css/base.css',
  'frontend/assets/css/editorial.css',
  'frontend/assets/css/layout.css',
  'frontend/assets/css/components.css',
  'frontend/assets/css/pages/home.css',
  'frontend/assets/css/pages/about.css',
  'frontend/assets/css/pages/services.css',
  'frontend/assets/css/pages/contact.css',
  'frontend/assets/css/pages/booking.css',
  'frontend/assets/css/pages/portal.css',
  'frontend/assets/css/pages/account.css',
];

test('Cross-page view transitions keep the site header anchored', () => {
  const base = fs.readFileSync(path.resolve('frontend/assets/css/base.css'), 'utf8');
  const layout = fs.readFileSync(path.resolve('frontend/assets/css/layout.css'), 'utf8');
  assert.match(base, /@view-transition\s*\{\s*navigation:\s*auto;?\s*\}/, 'base.css must opt into cross-document view transitions');
  assert.ok(base.includes('::view-transition-old(*)'), 'base.css must disable view-transition animation under reduced motion');
  assert.ok(layout.includes('view-transition-name: site-header'), 'layout.css must name .site-header for view transitions');
});

test('Patient-facing transitions use the single DESIGN.md curve, never browser defaults', () => {
  const violations = [];
  for (const rel of PATIENT_STYLESHEETS) {
    // Collapse each declaration onto one line so multi-line shorthands are checked whole.
    const css = fs.readFileSync(path.resolve(rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const decls = css.match(/(?:transition|animation)(?:-timing-function)?\s*:[^;{}]*;/g) || [];
    for (const decl of decls) {
      if (/\b(ease|ease-in|ease-out|ease-in-out)\b(?![-\w])/.test(decl.replace(/var\([^)]*\)/g, ''))) {
        // Infinite ambient loops (skeleton shimmer) are exempt from the interaction curve rule.
        if (/infinite/.test(decl)) continue;
        violations.push(`${rel}: ${decl.replace(/\s+/g, ' ')}`);
      }
    }
  }
  assert.deepEqual(violations, [], `Browser-default easing found:\n${violations.join('\n')}`);
});

test('Scroll narratives write compositor-friendly custom properties', () => {
  const siteLayoutJs = fs.readFileSync(path.resolve('frontend/assets/js/components/site-layout.js'), 'utf8');
  const homeJs = fs.readFileSync(path.resolve('frontend/assets/js/pages/home.js'), 'utf8');
  const homeCss = fs.readFileSync(path.resolve('frontend/assets/css/pages/home.css'), 'utf8');

  assert.ok(siteLayoutJs.includes('export function wireParallax'), 'site-layout.js must export the shared wireParallax()');
  assert.ok(siteLayoutJs.includes("'--parallax-y'"), 'wireParallax() must write --parallax-y');
  assert.ok(!/style\.transform\s*=/.test(siteLayoutJs + homeJs), 'parallax must not overwrite inline style.transform');
  assert.ok(!homeJs.includes('initLayeredParallax'), 'home.js must not keep a duplicate parallax loop');
  assert.ok(homeJs.includes('--step-progress') && homeJs.includes('is-passed'), 'home.js must drive --step-progress and .is-passed');
  assert.ok(homeCss.includes('var(--parallax-y'), 'home.css must compose --parallax-y on plates');
  assert.ok(homeCss.includes('var(--step-progress'), 'home.css must draw the step-progress hairline');
  assert.ok(!/transition:[^;]*\bpadding\b/.test(homeCss), 'home.css must not transition layout-triggering padding');
});

const EDITORIAL_PAGES = [
  'frontend/pages/about.html',
  'frontend/pages/services.html',
  'frontend/pages/contact.html',
  'frontend/account/login.html',
  'frontend/account/signup.html',
];

test('Public inner and auth pages share the Apothecary Editorial layer', () => {
  const editorial = fs.readFileSync(path.resolve('frontend/assets/css/editorial.css'), 'utf8');
  for (const token of ['body.ap-page', '--ap-stone', '--ap-teal', '.ap-page-head', '.ap-close', '.ap-plate', '.ap-btn--primary', '.ap-btn--outline']) {
    assert.ok(editorial.includes(token), `editorial.css missing ${token}`);
  }
  assert.ok(editorial.includes('../fonts/marcellus-400-latin.woff2'), 'editorial.css must self-host Marcellus from assets/fonts');
  for (const rel of EDITORIAL_PAGES) {
    const html = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(html.includes('assets/css/editorial.css'), `${rel} must link editorial.css`);
    assert.match(html, /<body class="ap-page[ "]/, `${rel} must opt into body.ap-page`);
    assert.ok(!html.includes('fonts.googleapis.com'), `${rel} must not load Google Fonts`);
    assert.ok(!/\sstyle="/.test(html), `${rel} must not use inline style attributes`);
    assert.ok(!/>[A-Z ]{12,}</.test(html), `${rel} must not use ALL-CAPS button labels`);
  }
});

test('Shared footer lists legal links once and shows no sample badge', () => {
  const siteLayoutJs = fs.readFileSync(path.resolve('frontend/assets/js/components/site-layout.js'), 'utf8');
  const footer = siteLayoutJs.slice(siteLayoutJs.indexOf("getElementById('footer-slot')"), siteLayoutJs.indexOf("getElementById('siteLiveRegion')"));
  assert.equal(footer.match(/ROUTES\.privacy/g)?.length, 1, 'Privacy Policy must appear once in the footer');
  assert.equal(footer.match(/ROUTES\.terms/g)?.length, 1, 'Terms of Care must appear once in the footer');
  for (const piece of ['footer-inner', 'Where Healthy Smiles Begin', 'ROUTES.portal', 'ROUTES.resetPassword']) {
    assert.ok(footer.includes(piece), `footer missing ${piece}`);
  }
  assert.ok(!/sample/i.test(footer), 'footer must not show a "Sample" badge');
});
