// Every page address in one place. Scripts link and redirect with these,
// so moving or renaming a page only needs a change here (plus the file).
// Paths are relative to the site root; pages in sub-folders set
// <base href="../"> so the same paths work from every page.

export const ROUTES = {
  home: 'index.html',
  about: 'pages/about.html',
  services: 'pages/services.html',
  contact: 'pages/contact.html',
  book: 'pages/appointment.html',
  login: 'account/login.html',
  signup: 'account/signup.html',
  completeProfile: 'account/complete-profile.html',
  welcome: 'account/welcome.html',
  resetPassword: 'account/reset-password.html',
  portal: 'account/portal.html',
  admin: 'admin/index.html',
  adminPatient: 'admin/patient.html',
  privacy: 'pages/privacy.html',
  terms: 'pages/terms.html',
};

// A page path plus optional query values: route(ROUTES.login, { next: ROUTES.book })
export function route(path, params = {}) {
  const query = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v != null && v !== '')
  ).toString();
  return query ? `${path}?${query}` : path;
}
