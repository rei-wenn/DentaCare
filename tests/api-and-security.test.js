import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

function walk(dir, ext) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(full, ext) : full.endsWith(ext) ? [full] : [];
  });
}

function existsCaseExact(filePath) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) return false;
  const parts = path.relative(process.cwd(), resolved).split(path.sep);
  let cur = process.cwd();
  for (const part of parts) {
    const entries = fs.readdirSync(cur);
    if (!entries.includes(part)) return false;
    cur = path.join(cur, part);
  }
  return true;
}

test('Security: zero native alert() or confirm() calls in frontend JS', () => {
  const violations = [];
  for (const file of walk(path.resolve('frontend/assets/js'), '.js')) {
    const src = fs.readFileSync(file, 'utf8');
    if (/(?:^|[^\w.])(?:alert|confirm)\s*\(/.test(src)) {
      violations.push(path.relative(process.cwd(), file));
    }
  }
  assert.deepEqual(violations, [], `Found native alert/confirm in: ${violations.join(', ')}`);
});

test('Security: zero .innerHTML = in admin, AI, booking, portal, toast, and drawer modules', () => {
  const strictFiles = [
    'frontend/assets/js/pages/admin.js',
    'frontend/assets/js/pages/admin-analytics.js',
    'frontend/assets/js/pages/admin-billing.js',
    'frontend/assets/js/pages/admin-stock.js',
    'frontend/assets/js/pages/admin-records.js',
    'frontend/assets/js/pages/booking.js',
    'frontend/assets/js/pages/portal.js',
    'frontend/assets/js/components/toast.js',
    'frontend/assets/js/components/drawer.js',
    'frontend/assets/js/components/dr-quack.js',
    'frontend/assets/js/components/dr-quack-client.js',
    'frontend/assets/js/components/dr-quack-patient.js',
    'frontend/assets/js/components/dr-quack-staff.js',
    'frontend/assets/js/components/dr-quack-avatar.js',
    'frontend/assets/js/components/dr-quack-orb.js',
    'frontend/assets/js/components/dr-quack-voice.js',
    'frontend/assets/js/components/dr-quack-instant.js',
  ];
  for (const rel of strictFiles) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(!/\.innerHTML\s*=/.test(src), `Disallowed .innerHTML = found in ${rel}`);
  }
});

test('Assets: all referenced local image paths exist with exact case and responsive variants < 180 KB', () => {
  assert.equal(fs.existsSync(path.resolve('frontend/assets/images/brand/favicon.jpg')), false, 'Legacy favicon.jpg must be deleted');
  assert.equal(existsCaseExact('frontend/assets/images/brand/favicon.svg'), true, 'favicon.svg must exist');

  const htmlFiles = walk(path.resolve('frontend'), '.html');
  for (const file of htmlFiles) {
    const html = fs.readFileSync(file, 'utf8');
    const matches = html.matchAll(/assets\/images\/[A-Za-z0-9_./-]+\.(?:svg|webp|jpg|jpeg|png)/g);
    for (const m of matches) {
      const target = path.join('frontend', m[0]);
      assert.ok(existsCaseExact(target), `Missing or wrong-case image "${m[0]}" referenced in ${path.relative(process.cwd(), file)}`);
    }
  }

  const photosDir = path.resolve('frontend/assets/images/photos');
  const variants = fs.readdirSync(photosDir).filter((f) => /-(480|960|1440)\.(webp|jpg)$/.test(f) || f.startsWith('hero-poster.'));
  assert.ok(variants.length >= 92, `Expected >= 92 responsive photo variants + hero posters, found ${variants.length}`);
  for (const v of variants) {
    const kb = fs.statSync(path.join(photosDir, v)).size / 1024;
    assert.ok(kb <= 180, `${v} is ${kb.toFixed(1)} KB (must be <= 180 KB)`);
  }
});

test('Syntax: every JS module under frontend/assets/js passes node --check', () => {
  for (const file of walk(path.resolve('frontend/assets/js'), '.js')) {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  }
});
