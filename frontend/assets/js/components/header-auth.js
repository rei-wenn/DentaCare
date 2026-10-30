// Header sign-in state (every page). Signed out: Sign Up / Log In.
// Signed in: "Hi, username", Log Out, plus Dashboard for admins and
// "Finish sign-up" for Google users who have not picked a username yet.
import { getProfile, displayName, signOut } from '../core/auth.js';
import { ROUTES } from '../core/routes.js';

const authBox = document.querySelector('.auth');

async function showSignedIn() {
  let profile;
  try {
    profile = await getProfile();
  } catch {
    return; // backend unreachable: keep the default buttons
  }
  if (!profile || !authBox) return;

  authBox.textContent = '';

  if (profile.role === 'admin') authBox.append(link('Dashboard', ROUTES.admin));
  const onSetupPage = location.pathname.includes('complete-profile');
  if (!profile.username && !onSetupPage) authBox.append(link('Finish sign-up', ROUTES.completeProfile));

  const hi = document.createElement('span');
  hi.className = 'hello';
  hi.textContent = 'Hi, ' + displayName(profile);

  const out = document.createElement('button');
  out.type = 'button';
  out.className = 'btn btn-ghost';
  out.textContent = 'Log Out';
  out.addEventListener('click', async () => {
    out.disabled = true;
    await signOut();
    location.href = ROUTES.home;
  });

  authBox.append(hi, out);
}

function link(label, href) {
  const a = document.createElement('a');
  a.className = 'btn btn-ghost';
  a.href = href;
  a.textContent = label;
  return a;
}

if (authBox) showSignedIn();
