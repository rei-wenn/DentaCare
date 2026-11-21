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
