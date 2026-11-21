// Global Toast + 5-second Undo queue + inline per-section Retry banners.
// Uses strict DOM construction (textContent and createElement only) so user/DB text is always XSS-safe.

const DEFAULT_DURATION_MS = 4500;
const UNDO_DURATION_MS = 5000;

let nextId = 1;
const activeToasts = new Map();

function ensureRegion() {
  if (typeof document === 'undefined') return null;
  let region = document.getElementById('dcToastRegion');
  if (!region) {
    region = document.createElement('div');
    region.id = 'dcToastRegion';
    region.className = 'toast-region';
    region.setAttribute('aria-live', 'polite');
    region.setAttribute('aria-atomic', 'false');
    document.body.append(region);
  }
  return region;
}

// Show a toast notification.
// Supports either:
//  - Simple toast: showToast({ message: 'Saved', tone: 'success' })
//  - Action toast: showToast({ message: '...', actionLabel: 'View', onAction })
//  - 5s Undo toast: showToast({ message: 'Marked confirmed — Email queued', onCommit, onUndo })
export function showToast({
  message,
  tone = 'info',
  duration,
  actionLabel,
  onAction,
  onCommit,
  onUndo,
} = {}) {
  const id = nextId++;
  const hasUndo = typeof onUndo === 'function';
  const ttl = duration ?? (hasUndo ? UNDO_DURATION_MS : DEFAULT_DURATION_MS);

  const entry = {
    id,
    message: String(message ?? ''),
    tone,
    hasUndo,
    settled: false,
    timer: null,
    node: null,
    onCommit,
    onUndo,
  };

  const commit = () => {
    if (entry.settled) return;
    entry.settled = true;
    clearTimeout(entry.timer);
    removeNode(entry);
    activeToasts.delete(id);
    try {
      entry.onCommit?.();
    } catch (err) {
      console.error('[DentaCare Toast] Commit handler failed:', err);
    }
  };

  const undo = () => {
    if (entry.settled) return;
    entry.settled = true;
    clearTimeout(entry.timer);
    removeNode(entry);
    activeToasts.delete(id);
    try {
      entry.onUndo?.();
    } catch (err) {
      console.error('[DentaCare Toast] Undo handler failed:', err);
    }
  };

  entry.commit = commit;
  entry.undo = undo;
  activeToasts.set(id, entry);

  const region = ensureRegion();
  if (region) {
    const toast = document.createElement('div');
    toast.className = `toast toast--${tone}`;
    toast.setAttribute('role', tone === 'error' ? 'alert' : 'status');
    toast.dataset.toastId = String(id);
    toast.style.setProperty('--toast-duration', `${ttl}ms`);

    const msg = document.createElement('span');
    msg.className = 'toast-msg';
    msg.textContent = entry.message;
    toast.append(msg);

    if (hasUndo || (actionLabel && typeof onAction === 'function')) {
      const actionBtn = document.createElement('button');
      actionBtn.type = 'button';
      actionBtn.className = 'toast-action';
      actionBtn.textContent = actionLabel || 'Undo';
      actionBtn.addEventListener('click', () => {
        if (hasUndo) {
          undo();
        } else {
          dismissToast(id);
          onAction?.();
        }
      });
      toast.append(actionBtn);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'toast-close';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => commit());
    toast.append(closeBtn);

    if (ttl > 0 && hasUndo) {
      const bar = document.createElement('span');
      bar.className = 'toast-progress';
      bar.setAttribute('aria-hidden', 'true');
      toast.append(bar);
    }

    entry.node = toast;
    region.append(toast);
  }

  if (ttl > 0) {
    entry.timer = setTimeout(commit, ttl);
  }

  return {
    id,
    dismiss: commit,
    undo,
  };
}

function removeNode(entry) {
  if (!entry.node) return;
  const el = entry.node;
  entry.node = null;
  el.classList.add('is-leaving');
  setTimeout(() => el.remove(), 170);
}

// Dismiss a toast by id. If it had an uncommitted Undo action, commits it cleanly.
export function dismissToast(id) {
  const entry = activeToasts.get(id);
  if (entry) entry.commit();
}

// Flush all active toasts (committing pending undoable actions).
export function flushPendingToasts() {
  for (const entry of [...activeToasts.values()]) {
    entry.commit();
  }
}

// Clear all active toasts immediately without invoking commit callbacks (useful in tests/teardown).
export function clearToasts() {
  for (const entry of [...activeToasts.values()]) {
    entry.settled = true;
    clearTimeout(entry.timer);
    entry.node?.remove();
    activeToasts.delete(entry.id);
  }
}

export function getActiveToastCount() {
  return activeToasts.size;
}

// Build an inline per-section Retry banner element.
export function createRetryBanner({
  message = 'Could not load this section. Check your connection and try again.',
  retryLabel = 'Retry',
  onRetry,
} = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'retry-banner';
  wrap.setAttribute('role', 'alert');

  const text = document.createElement('span');
  text.className = 'retry-banner__text';
  text.textContent = message;
  wrap.append(text);

  if (typeof onRetry === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'retry-banner__btn';
    btn.textContent = retryLabel;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      btn.textContent = 'Retrying…';
      try {
        await onRetry();
      } finally {
        btn.disabled = false;
        btn.textContent = retryLabel;
      }
    });
    wrap.append(btn);
  }

  return wrap;
}
