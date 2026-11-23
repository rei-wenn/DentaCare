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
    'frontend/assets/css/components/den-widget.css',
    'frontend/assets/css/components/dr-quack.css',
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
