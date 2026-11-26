// Clinic contact details shared by the site footer and the Contact page.
// Needs no backend, so the footer can draw it before Supabase loads.
// SAMPLE VALUES: replace the social links with the clinic's own page URLs
// once they exist (the phone, email and address also live in clinic_info).

export const CLINIC_PHONE = '+63 900 000 0000';
export const CLINIC_EMAIL = 'dentacare.clinic01@gmail.com';

export const CLINIC_SOCIAL = [
  { label: 'Facebook', href: 'https://www.facebook.com/' },
  { label: 'Instagram', href: 'https://www.instagram.com/' },
];

// "+63 900 000 0000" -> "tel:+639000000000"
export const telHref = (phone) => `tel:${String(phone || '').replace(/[^\d+]/g, '')}`;
export const mailHref = (email) => `mailto:${String(email || '').trim()}`;
