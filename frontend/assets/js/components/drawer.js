// Accessible slide-over Drawer panel with focus trap, Escape/backdrop close,
// and focus restoration. Uses strict DOM construction (textContent and createElement only).

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

let activeDrawer = null;

function getFocusable(root) {
  return [...root.querySelectorAll(FOCUSABLE_SELECTOR)].filter(
    (el) => !el.hidden && el.offsetParent !== null
  );
}

export function createDrawer({
  id = `drawer-${Date.now()}`,
  title = '',
  subtitle = '',
  width = '28rem',
  onOpen,
  onClose,
} = {}) {
  const backdrop = document.createElement('div');
  backdrop.className = 'drawer-backdrop';
  backdrop.id = id;
  backdrop.hidden = true;
  backdrop.dataset.open = 'false';

  const panel = document.createElement('aside');
  panel.className = 'drawer';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'true');
  panel.setAttribute('aria-labelledby', `${id}-title`);
  panel.style.setProperty('--drawer-w', width);

  const head = document.createElement('div');
  head.className = 'drawer-head';

  const headingWrap = document.createElement('div');
  const titleEl = document.createElement('h2');
  titleEl.className = 'drawer-title';
  titleEl.id = `${id}-title`;
  titleEl.textContent = title;
  headingWrap.append(titleEl);

  const subtitleEl = document.createElement('p');
  subtitleEl.className = 'drawer-subtitle';
  subtitleEl.textContent = subtitle;
  subtitleEl.hidden = !subtitle;
  headingWrap.append(subtitleEl);

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'drawer-close';
  closeBtn.setAttribute('aria-label', 'Close dialog');
  const closeSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  closeSvg.setAttribute('viewBox', '0 0 24 24');
  closeSvg.setAttribute('fill', 'none');
  closeSvg.setAttribute('stroke', 'currentColor');
  closeSvg.setAttribute('stroke-width', '2');
  closeSvg.setAttribute('stroke-linecap', 'round');
  closeSvg.setAttribute('stroke-linejoin', 'round');
  closeSvg.setAttribute('aria-hidden', 'true');
  for (const d of ['M18 6 6 18', 'm6 6 12 12']) {
    const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    closeSvg.append(p);
  }
  closeBtn.append(closeSvg);

  head.append(headingWrap, closeBtn);

  const body = document.createElement('div');
  body.className = 'drawer-body';

  const foot = document.createElement('div');
  foot.className = 'drawer-foot';

  panel.append(head, body, foot);
  backdrop.append(panel);
  document.body.append(backdrop);

  let previousFocus = null;
  let isOpen = false;

  const handleKeyDown = (event) => {
    if (!isOpen) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    if (event.key !== 'Tab') return;
    const focusables = getFocusable(panel);
    if (!focusables.length) {
      event.preventDefault();
      closeBtn.focus();
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  function open(opts = {}) {
    if (activeDrawer && activeDrawer !== api) {
      activeDrawer.close();
    }
    if (opts.title !== undefined) titleEl.textContent = opts.title;
    if (opts.subtitle !== undefined) {
      subtitleEl.textContent = opts.subtitle;
      subtitleEl.hidden = !opts.subtitle;
    }
    if (opts.content !== undefined) {
      body.textContent = '';
      if (Array.isArray(opts.content)) body.append(...opts.content);
      else if (opts.content) body.append(opts.content);
    }
    if (opts.footer !== undefined) {
      foot.textContent = '';
      if (Array.isArray(opts.footer)) foot.append(...opts.footer);
      else if (opts.footer) foot.append(opts.footer);
    }

    previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    backdrop.hidden = false;
    // Force layout frame so CSS transform transition runs smoothly.
    void backdrop.offsetWidth;
    backdrop.dataset.open = 'true';
    document.body.classList.add('has-drawer-open');
    document.addEventListener('keydown', handleKeyDown);
    isOpen = true;
    activeDrawer = api;

    const focusables = getFocusable(body);
    (focusables[0] || closeBtn).focus();
    onOpen?.(api);
  }

  function close() {
    if (!isOpen) return;
    isOpen = false;
    backdrop.dataset.open = 'false';
    document.body.classList.remove('has-drawer-open');
    document.removeEventListener('keydown', handleKeyDown);
    if (activeDrawer === api) activeDrawer = null;

    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const hideAfter = () => {
      if (!isOpen) backdrop.hidden = true;
    };
    if (prefersReduced) hideAfter();
    else setTimeout(hideAfter, 280);

    previousFocus?.focus?.();
    previousFocus = null;
    onClose?.(api);
  }

  function destroy() {
    close();
    backdrop.remove();
  }

  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop) close();
  });

  const api = {
    id,
    backdrop,
    panel,
    body,
    foot,
    setTitle(text) {
      titleEl.textContent = text;
    },
    setSubtitle(text) {
      subtitleEl.textContent = text ?? '';
      subtitleEl.hidden = !text;
    },
    open,
    close,
    destroy,
    get openState() {
      return isOpen;
    },
  };

  return api;
}

export function closeActiveDrawer() {
  activeDrawer?.close();
}
