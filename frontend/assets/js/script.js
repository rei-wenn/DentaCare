import { supabase, getSession } from './supabase.js';
// NOTE: the shared header/footer boots separately via layout-boot.js, so the
// nav and auth buttons render even when the Supabase CDN is unreachable.
// This file only upgrades the auth box once a session is known.

// ---------- PART 1: Service details modal (index.html, services.html) ----------
const modal = document.getElementById('serviceModal');
if (modal) {
  const photo = document.getElementById('modalPhoto');
  const title = document.getElementById('modalTitle');
  const desc = document.getElementById('modalDesc');
  document.querySelectorAll('.media').forEach((btn) => {
    btn.addEventListener('click', () => {
      title.textContent = btn.dataset.title;
      desc.textContent = btn.dataset.desc;
      photo.className = 'photo modal-photo ' + btn.dataset.photo;
      modal.showModal();
    });
  });
  // Close with the X, the Book button, or by clicking outside the box (Esc also works)
  modal.addEventListener('click', (e) => {
    if (e.target === modal || e.target.closest('[data-close]')) modal.close();
  });
}

// ---------- PART 2: Header sign-in state (Supabase session) ----------
const authBox = document.querySelector('.auth');
if (authBox) {
  const session = await getSession();
  if (session) {
    let first = (session.user.email ?? 'Hi').split('@')[0];
    let isAdmin = false;
    try {
      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name, role')
        .eq('id', session.user.id)
        .single();
      if (profile?.full_name) first = profile.full_name.split(' ')[0];
      isAdmin = profile?.role === 'admin';
    } catch {
      // Profile unreadable (RLS) — fall back to the email prefix.
    }
    authBox.textContent = '';
    const hi = document.createElement('span');
    hi.className = 'hello';
    hi.textContent = 'Hi, ' + first;
    const out = document.createElement('button');
    out.type = 'button';
    out.className = 'btn btn-ghost';
    out.textContent = 'Log Out';
    out.addEventListener('click', async () => {
      await supabase.auth.signOut();
      location.href = 'index.html';
    });
    authBox.append(hi, out);
    if (isAdmin) {
      const dash = document.createElement('a');
      dash.className = 'btn btn-ghost';
      dash.href = 'admin.html';
      dash.textContent = 'Dashboard';
      authBox.prepend(dash);
    }
  }
}
