// Small helpers for showing messages on forms.
//   Field message:  <input id="email">  +  <p class="field-msg" id="email-msg"></p>
//   Form message:   <div class="form-status" id="status" role="alert"></div>

export const $ = (id) => document.getElementById(id);

// ---------- PART 1: Per-field messages ----------
export function setFieldError(input, message) {
  const msg = $(`${input.id}-msg`);
  if (msg) {
    msg.textContent = message ?? '';
    msg.classList.remove('ok');
  }
  input.setAttribute('aria-invalid', message ? 'true' : 'false');
  if (msg) input.setAttribute('aria-describedby', msg.id);
}

export function setFieldOk(input, message) {
  const msg = $(`${input.id}-msg`);
  if (msg) {
    msg.textContent = message ?? '';
    msg.classList.toggle('ok', Boolean(message));
  }
  input.setAttribute('aria-invalid', 'false');
}

// Show the first problem in each field; focus the first bad field.
// `checks` is a list of [input, errorMessageOrEmpty].
export function showFieldErrors(checks) {
  let first = null;
  for (const [input, message] of checks) {
    setFieldError(input, message);
    if (message && !first) first = input;
  }
  first?.focus();
  return !first; // true when everything passed
}

export function clearFieldErrors(form) {
  form.querySelectorAll('input, select, textarea').forEach((el) => setFieldError(el, ''));
}

// ---------- PART 2: Form-level message (error / info / success) ----------
// `actions` are optional links or buttons shown after the text:
//   { href: ROUTES.signup, label: 'Create an account' }
//   { label: 'Resend email', onClick: () => ... }
export function setStatus(el, text, kind = 'error', actions = []) {
  if (!el) return;
  el.textContent = '';
  el.className = `form-status ${text ? kind : ''}`.trim();
  if (!text) return;
  el.append(text);
  for (const a of actions) {
    el.append(' ');
    let node;
    if (a.href) {
      node = document.createElement('a');
      node.href = a.href;
    } else {
      node = document.createElement('button');
      node.type = 'button';
      node.className = 'link-btn';
      node.addEventListener('click', a.onClick);
    }
    node.textContent = a.label;
    el.append(node);
  }
}

// ---------- PART 3: Busy buttons (stops double submits) ----------
export function setBusy(button, busy, busyLabel = 'Please wait…') {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.textContent;
    button.textContent = busyLabel;
    button.disabled = true;
    button.setAttribute('aria-busy', 'true');
  } else {
    button.textContent = button.dataset.label ?? button.textContent;
    button.disabled = false;
    button.removeAttribute('aria-busy');
  }
}

// Show / hide password toggles: <button data-toggle-password="password">
export function wirePasswordToggles(root = document) {
  root.querySelectorAll('[data-toggle-password]').forEach((btn) => {
    const input = $(btn.dataset.togglePassword);
    btn.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      btn.textContent = show ? 'Hide' : 'Show';
      btn.setAttribute('aria-pressed', String(show));
    });
  });
}
