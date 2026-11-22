// Dr. Quack — Admin White Duck operational assistant.
// Mounts both a right-hand slide-over drawer (toggled via top bar or 'Q' shortcut)
// and the full-screen #view-dr-quack sidebar workspace. Uses live adminStore data.
import { createDrawer } from './drawer.js';
import { peso } from '../core/format.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function createDuckSvg(size = 22) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 32 32');
  svg.setAttribute('aria-hidden', 'true');

  const body = document.createElementNS(SVG_NS, 'path');
  body.setAttribute('d', 'M7 21c0-4 3-6 7-6h6c3 0 5 2 5 5 0 4-3.5 7-9 7S7 25 7 21z');
  body.setAttribute('fill', '#ffffff');
  body.setAttribute('stroke', '#2F3E3C');
  body.setAttribute('stroke-width', '1.6');

  const head = document.createElementNS(SVG_NS, 'circle');
  head.setAttribute('cx', '13.5');
  head.setAttribute('cy', '11.5');
  head.setAttribute('r', '5.5');
  head.setAttribute('fill', '#ffffff');
  head.setAttribute('stroke', '#2F3E3C');
  head.setAttribute('stroke-width', '1.6');

  const beak = document.createElementNS(SVG_NS, 'path');
  beak.setAttribute('d', 'M6 12.2c0-1.1 1.6-1.7 3.2-1.2l.4 2.4c-1.8.4-3.6-.1-3.6-1.2z');
  beak.setAttribute('fill', '#f59e0b');
  beak.setAttribute('stroke', '#92400e');
  beak.setAttribute('stroke-width', '1');

  const eye = document.createElementNS(SVG_NS, 'circle');
  eye.setAttribute('cx', '12.2');
  eye.setAttribute('cy', '10.6');
  eye.setAttribute('r', '1');
  eye.setAttribute('fill', '#2F3E3C');

  const cross = document.createElementNS(SVG_NS, 'path');
  cross.setAttribute('d', 'M18 19.5h4M20 17.5v4');
  cross.setAttribute('stroke', '#2F3E3C');
  cross.setAttribute('stroke-width', '1.8');
  cross.setAttribute('stroke-linecap', 'round');

  svg.append(body, head, beak, eye, cross);
  return svg;
}

function answerFromStore(prompt, store) {
  const q = String(prompt || '').toLowerCase();
  const pending = store.appts.filter((a) => a.status === 'pending');
  const lowStock = store.stock.filter((i) => i.qty <= i.min);
  const unpaidBills = store.bills.filter((b) => b.status === 'unpaid' || b.status === 'partial');
  const outstanding = unpaidBills.reduce((s, b) => s + Number(b.balance ?? 0), 0);
  const unreadInq = store.inquiries.filter((i) => i.status === 'new');

  if (/pending|confirm|approve/.test(q)) {
    if (!pending.length) return { text: 'Quack! Zero pending appointments right now — the queue is all caught up.', nav: 'appointments' };
    const top = pending.slice(0, 5).map((a) => `• ${a.date} ${a.time} — ${a.name} (${a.service})`).join('\n');
    return {
      text: `You have ${pending.length} pending appointment${pending.length === 1 ? '' : 's'}:\n${top}\n\nTip: Use bulk checkboxes in Appointments to confirm multiple visits at once.`,
      nav: 'appointments',
    };
  }

  if (/stock|invent|supply|expir|low/.test(q)) {
    if (!lowStock.length) return { text: 'All inventory items are above minimum thresholds!', nav: 'stock' };
    const list = lowStock.slice(0, 6).map((i) => `• ${i.name}: ${i.qty} ${i.unit} (min ${i.min})`).join('\n');
    return {
      text: `${lowStock.length} stock item${lowStock.length === 1 ? '' : 's'} need attention:\n${list}`,
      nav: 'stock',
    };
  }

  if (/bill|unpaid|payment|balance|revenue|money/.test(q)) {
    return {
      text: `There are ${unpaidBills.length} unpaid/partial bills totaling ${peso(outstanding)} in outstanding balance. Today's recorded revenue is ${peso(store.stats?.revenue_today ?? 0)}.`,
      nav: 'bills',
    };
  }

  if (/inquir|message|contact/.test(q)) {
    return {
      text: `You have ${unreadInq.length} new patient inquir${unreadInq.length === 1 ? 'y' : 'ies'} awaiting a reply.`,
      nav: 'inquiries',
    };
  }

  return {
    text:
      `Today's clinic briefing:\n` +
      `• Appointments today: ${store.today.length}\n` +
      `• Pending confirmations: ${pending.length}\n` +
      `• Unpaid/partial bills: ${unpaidBills.length} (${peso(outstanding)})\n` +
      `• Low/out-of-stock items: ${lowStock.length}\n` +
      `• Unread inquiries: ${unreadInq.length}`,
    nav: 'overview',
  };
}

function buildChatUi({ getStore, onNavigate }) {
  const wrap = document.createElement('div');
  wrap.className = 'quack-chat';

  const feed = document.createElement('div');
  feed.className = 'quack-feed';
  feed.setAttribute('aria-live', 'polite');

  const quickBar = document.createElement('div');
  quickBar.className = 'quack-quick-bar';

  const form = document.createElement('form');
  form.className = 'quack-form';
  const input = document.createElement('input');
  input.type = 'text';
  input.placeholder = 'Ask Dr. Quack about today’s schedule, pending visits, stock, or bills…';
  input.setAttribute('aria-label', 'Ask Dr. Quack');
  const send = document.createElement('button');
  send.type = 'submit';
  send.className = 'btn btn-solid';
  send.textContent = 'Ask';
  form.append(input, send);

  function addBubble(role, text, navTarget) {
    const div = document.createElement('div');
    div.className = `quack-msg quack-msg--${role}`;
    div.textContent = text;
    if (navTarget && typeof onNavigate === 'function') {
      const br = document.createElement('br');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'link-btn';
      btn.style.marginTop = '0.4rem';
      btn.textContent = `Open ${navTarget} view →`;
      btn.addEventListener('click', () => onNavigate(navTarget));
      div.append(br, btn);
    }
    feed.append(div);
    feed.scrollTop = feed.scrollHeight;
  }

  addBubble(
    'bot',
    'Quack! I’m Dr. Quack, your clinical operations assistant. Ask me for today’s briefing, pending visits, stock alerts, or unpaid balances.'
  );

  function ask(question) {
    const clean = String(question || '').trim();
    if (!clean) return;
    addBubble('user', clean);
    const reply = answerFromStore(clean, getStore());
    addBubble('bot', reply.text, reply.nav);
  }

  ['Today’s briefing', 'Pending approvals', 'Low stock alerts', 'Unpaid balances', 'New inquiries'].forEach(
    (label) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'quack-quick-btn';
      b.textContent = label;
      b.addEventListener('click', () => ask(label));
      quickBar.append(b);
    }
  );

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = input.value;
    input.value = '';
    ask(val);
  });

  wrap.append(feed, quickBar, form);
  return wrap;
}

export function initDrQuack({ getStore, onNavigate }) {
  const drawer = createDrawer({
    id: 'drQuackDrawer',
    title: 'Dr. Quack · Staff Copilot',
    subtitle: 'Live clinic snapshot from your active dashboard',
    width: '30rem',
  });

  const drawerChat = buildChatUi({
    getStore,
    onNavigate: (view) => {
      drawer.close();
      onNavigate?.(view);
    },
  });
  drawer.body.append(drawerChat);

  // Full-screen sidebar view host
  const fullHost = document.getElementById('drQuackFullHost');
  if (fullHost) {
    fullHost.textContent = '';
    fullHost.append(buildChatUi({ getStore, onNavigate }));
  }

  // Trigger button icon
  const iconHost = document.getElementById('quackBtnIcon');
  if (iconHost && !iconHost.hasChildNodes()) {
    iconHost.append(createDuckSvg(20));
  }

  const triggerBtn = document.getElementById('askDrQuackBtn');
  triggerBtn?.addEventListener('click', () => {
    if (drawer.openState) drawer.close();
    else drawer.open();
  });

  return {
    toggleDrawer() {
      if (drawer.openState) drawer.close();
      else drawer.open();
    },
    closeDrawer: () => drawer.close(),
  };
}
