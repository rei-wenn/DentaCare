import test from 'node:test';
import assert from 'node:assert/strict';
import {
  showToast,
  dismissToast,
  flushPendingToasts,
  clearToasts,
  getActiveToastCount,
} from '../frontend/assets/js/components/toast.js';

test('Undo cancels pending commit callback and removes toast', () => {
  clearToasts();
  let committed = 0;
  let undone = 0;

  const t = showToast({
    message: 'Marked confirmed — Email queued',
    duration: 5000,
    onCommit: () => committed++,
    onUndo: () => undone++,
  });

  assert.equal(getActiveToastCount(), 1);
  t.undo();
  assert.equal(undone, 1);
  assert.equal(committed, 0);
  assert.equal(getActiveToastCount(), 0);
});

test('Dismiss commits pending undoable action cleanly once', () => {
  clearToasts();
  let committed = 0;
  let undone = 0;

  const t = showToast({
    message: 'Marked completed',
    duration: 5000,
    onCommit: () => committed++,
    onUndo: () => undone++,
  });

  dismissToast(t.id);
  dismissToast(t.id); // idempotent
  assert.equal(committed, 1);
  assert.equal(undone, 0);
  assert.equal(getActiveToastCount(), 0);
});

test('Auto-commit fires after TTL and flushPendingToasts commits remaining items', async () => {
  clearToasts();
  let autoCommitted = 0;
  let flushed = 0;

  showToast({ message: 'Quick', duration: 25, onCommit: () => autoCommitted++, onUndo: () => {} });
  showToast({ message: 'Long', duration: 10000, onCommit: () => flushed++, onUndo: () => {} });

  await new Promise((r) => setTimeout(r, 50));
  assert.equal(autoCommitted, 1);
  assert.equal(flushed, 0);

  flushPendingToasts();
  assert.equal(flushed, 1);
  assert.equal(getActiveToastCount(), 0);
});
