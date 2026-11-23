// Header sign-in state (every page). Signed out: Log in / Book an appointment
// (sign-up is linked from the login and booking pages).
// Signed in: avatar pill, My Portal (for patients), Book, Dashboard (for admins),
// "Finish sign-up" (for Google users without a username), and Log Out.
import { getProfile, displayName, signOut } from '../core/auth.js';
import { ROUTES } from '../core/routes.js';

const authBox = document.querySelector('.auth');

function initialsFor(name) {
  const clean = String(name || '').trim();
  if (!clean) return 'DC';
  const parts = clean.split(/\s+/);
  return (parts[0][0] + (parts[1]?.[0] || parts[0][1] || '')).toUpperCase();
}

async function showSignedIn() {
  let profile;
  try {
    profile = await getProfile();
  } catch {
    return; // backend unreachable: keep default buttons
  }
  if (!profile || !authBox) return;

  authBox.textContent = '';

  if (profile.role === 'admin') {
    authBox.append(link('Dashboard', ROUTES.admin, 'btn btn-solid'));
  } else {
    authBox.append(link('My Portal', ROUTES.portal, 'btn btn-ghost'));
    authBox.append(link('Book', ROUTES.book, 'btn btn-solid'));
  }

  const onSetupPage = location.pathname.includes('complete-profile');
  if (!profile.username && !onSetupPage) {
    authBox.append(link('Finish sign-up', ROUTES.completeProfile, 'btn btn-ghost'));
  }

  const name = displayName(profile);
  const pill = document.createElement('a');
  pill.className = 'user-pill';
  pill.href = profile.role === 'admin' ? ROUTES.admin : ROUTES.portal;
  pill.setAttribute('aria-label', `Signed in as ${name}`);

  const avatar = document.createElement('span');
  avatar.className = 'user-avatar';
  avatar.setAttribute('aria-hidden', 'true');
  avatar.textContent = initialsFor(profile.full_name || name);

  const label = document.createElement('span');
  label.className = 'hello';
  label.textContent = name;

  pill.append(avatar, label);

  const out = document.createElement('button');
  out.type = 'button';
  out.className = 'btn btn-ghost';
  out.textContent = 'Log Out';
  out.addEventListener('click', async () => {
    out.disabled = true;
    await signOut();
    location.href = ROUTES.home;
  });

  authBox.append(pill, out);
}

function link(label, href, className = 'btn btn-ghost') {
  const a = document.createElement('a');
  a.className = className;
  a.href = href;
  a.textContent = label;
  return a;
}

if (authBox) showSignedIn();
