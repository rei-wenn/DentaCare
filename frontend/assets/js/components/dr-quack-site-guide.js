// How the DentaCare website works, for Dr. Quack: creating an account,
// logging in, resetting a password, booking, and what the Patient Portal
// holds. Every answer here is taken from the website's own pages (sign-up,
// log-in, reset-password, complete-profile, booking and portal), so "How can
// I create an account?" gets the exact steps instead of a generic menu.
//
// The same facts are in the server prompt (SITE_GUIDE in
// supabase/functions/dr-quack/patient/prompt.ts) so the AI answers them the same way.
//
// Pure data helpers only: no DOM.
import { ROUTES } from '../core/routes.js';

const ACCOUNT = String.raw`(an? |my |new |patient )?(account|profile|sign[- ]?up|register\w*)`;
const HOW = String.raw`\b(how|where|what do i|can i|do i|steps?|way to|want to|need to|help me|i'?d like to)\b`;

/**
 * Each topic: `test` decides if the question is about it, `answer` is the
 * exact reply. Order matters: the first topic that matches answers.
 */
const TOPICS = [
  {
    key: 'about',
    // "What is DentaCare?", "Tell me about the clinic", "What is this website?"
    // Only the whole question: "What is DentaCare's phone number?" is a contact question.
    test: (q) =>
      /^(so,? |and |hi,? |hello,? )?(what('?s| is)|tell me (more )?about|about|who (is|are)|what does|what kind of (clinic|place) is) (the |this |your )?(denta ?care( clinic| website| site)?|clinic|website|site|you guys|dental clinic)( do| is)?( exactly| all about| about)?[\s?.!]*$/.test(q),
    answer: () => ({
      reply:
        'DentaCare Clinic is a family dental clinic in Alangilan, Batangas, Philippines, focused on comfortable treatment and clear communication: before anything begins, you are told what the dentist found, what they recommend and what it costs.\n\nIts team of three dentists covers exams and cleanings, fillings, braces, whitening, crowns and X-rays, Monday to Saturday from 9:00 AM to 5:00 PM. On this website you can book a visit, and keep track of your appointments, records and bills in your Patient Portal.',
      richCards: [{ type: 'cta', label: 'About DentaCare', href: ROUTES.about }],
    }),
  },
  {
    key: 'confirm-email',
    test: (q) =>
      /\b(confirm\w*|verif\w*|activat\w*)\b.*\b(email|link|account)\b|\b(didn'?t|did not|never|no|not|haven'?t|can'?t find)\b.*\b(get|got|receiv\w*|arriv\w*|see|find)\b.*\b(email|link|confirmation)\b/.test(q),
    answer: () => ({
      reply:
        "After you sign up, we email you a confirmation link: open it to activate your account and you'll land on your welcome page. Can't find it? Check your Spam or Promotions folder, or tap **Resend email** on the sign-up page.",
      richCards: [{ type: 'cta', label: 'Go to Sign Up', href: ROUTES.signup }],
    }),
  },
  {
    key: 'reset-password',
    test: (q) =>
      /\b(forgot|forget|forgotten|reset|recover|lost|change|new)\b.*\bpass(word|code)?\b|\bpassword\b.*\b(forgot|reset|recover|lost|change)\b|\blocked out\b|\bcan'?t (log|sign) ?in\b/.test(q),
    answer: () => ({
      reply:
        'To reset your password:\n1. On the Log In page, tap **Forgot password?**\n2. Enter the email on your account and tap **Send reset link**.\n3. Open the link we email you and choose a new password (at least 8 characters, with a letter and a number), then log in.',
      richCards: [{ type: 'cta', label: 'Reset your password', href: ROUTES.resetPassword }],
    }),
  },
  {
    key: 'create-account',
    test: (q) =>
      new RegExp(`${HOW}.*\\b(create|make|open|set ?up|get|register|sign ?up)\\b.*\\b${ACCOUNT}\\b`).test(q) ||
      new RegExp(`${HOW}.*\\b(sign ?up|register)\\b`).test(q) ||
      /^(create|make|open) (an? )?account[\s.!?]*$|^(sign ?up|register)[\s.!?]*$/.test(q) ||
      /\b(do i need|is it free|free|cost|pay)\b.*\baccount\b|\baccount\b.*\b(free|cost|required|needed)\b/.test(q),
    answer: (role) => ({
      reply:
        (role === 'patient' ? "You're already signed in, so you have an account. For someone else: " : '') +
        'Creating a DentaCare account is free:\n1. Open the **Sign Up** page.\n2. Tap **Continue with Google**, or enter a username (3–20 letters, numbers or underscores), your email and a password (at least 8 characters, with a letter and a number). Age is optional.\n3. Tap **Create account**, then open the confirmation link we email you to activate it.\nWith Google, you add a username and your full name on the next screen instead.',
      richCards: [{ type: 'cta', label: 'Create an account', href: ROUTES.signup }],
    }),
  },
  {
    key: 'log-in',
    test: (q) =>
      new RegExp(`${HOW}.*\\b(log ?in|sign ?in|login|signin)\\b`).test(q) || /^(log ?in|sign ?in|login)[\s.!?]*$/.test(q),
    answer: (role) => ({
      reply:
        role === 'patient'
          ? "You're already logged in. Your visits, records and bills are in your Patient Portal."
          : 'Open the **Log In** page and enter your email and password, or tap **Continue with Google**. No account yet? Tap **Create an account** there.',
      richCards: [
        role === 'patient'
          ? { type: 'cta', label: 'Open your patient portal', href: ROUTES.portal }
          : { type: 'cta', label: 'Log in', href: ROUTES.login },
      ],
    }),
  },
  {
    key: 'how-booking-works',
    test: (q) =>
      /\bhow (do|can|does|to|would)\b.*\b(book|booking|make an appointment|set an appointment|schedule an appointment)\b|\bbooking (process|steps?|work)\b|\bsteps? to book\b/.test(q),
    answer: (role) => ({
      reply:
        (role === 'guest' ? '1. Create a free account (or log in). The clinic books each visit to a named patient.\n' : '') +
        `${role === 'guest' ? '2' : '1'}. On the booking page, choose a dentist, a treatment and an open time (Manila time, Monday to Saturday).\n` +
        `${role === 'guest' ? '3' : '2'}. Review the details, add a note for your dentist if you like, and tap **Confirm appointment**.\n` +
        `${role === 'guest' ? '4' : '3'}. Your visit shows as Pending until the front desk confirms it, and we email you when its status changes.`,
      richCards: [{ type: 'cta', label: 'Open the booking page', href: ROUTES.book }],
    }),
  },
  {
    key: 'cancel-reschedule',
    // Only "how/where do I…": "cancel my appointment" from a signed-in patient
    // goes to the assistant, which prepares the cancellation itself.
    test: (q) => /\b(how|where)\b.*\b(cancel\w*|resched\w*|move|change)\b.*\b(appointments?|visits?|bookings?)\b/.test(q),
    answer: (role) => ({
      reply:
        (role === 'guest' ? 'Log in first, then open ' : 'Open ') +
        'your Patient Portal and go to **My Appointments**. Each upcoming visit there has Reschedule and Cancel. Cancelling frees the time right away.' +
        (role === 'patient' ? ' You can also tell me which visit, and I will prepare it for you to confirm.' : ''),
      richCards: [{ type: 'cta', label: role === 'guest' ? 'Log in' : 'Open your patient portal', href: role === 'guest' ? ROUTES.login : ROUTES.portal }],
    }),
  },
  {
    key: 'update-profile',
    test: (q) =>
      /\b(update|change|edit|correct|fix)\b.*\b(profile|name|phone|mobile|number|age|details|info\w*)\b/.test(q) &&
      !/\b(clinic|your|dentist'?s?)\b.*\b(phone|number|name)\b/.test(q),
    answer: (role) => ({
      reply:
        (role === 'guest' ? 'Log in, then open ' : 'Open ') +
        'your Patient Portal and go to **Profile & Preferences**. You can change your full name, mobile number and age there, then tap **Save changes**.',
      richCards: [{ type: 'cta', label: role === 'guest' ? 'Log in' : 'Open your patient portal', href: role === 'guest' ? ROUTES.login : ROUTES.portal }],
    }),
  },
  {
    key: 'reminders',
    test: (q) => /\b(reminders?|notifications?|notify|email updates?|stop (the )?emails?|turn off emails?|unsubscribe)\b/.test(q),
    answer: () => ({
      reply:
        'We email a reminder 24 hours before each visit, plus status emails when a visit is confirmed, rescheduled or cancelled. You can turn either one on or off in your Patient Portal under **Profile & Preferences**.',
      richCards: [{ type: 'cta', label: 'Open your patient portal', href: ROUTES.portal }],
    }),
  },
  {
    key: 'portal',
    test: (q) => /\b(what('?s| is) (in )?(the |my )?(patient )?portal|patient portal|where (can|do) i (see|find|view|check)\b.*\b(appointments?|visits?|records?|history|bills?|receipts?|balances?))\b/.test(q),
    answer: (role) => ({
      reply:
        'Your Patient Portal has four tabs: **My Appointments** (upcoming and past visits, with Reschedule and Cancel), **Treatment History** (the records your dentist logs after each visit), **Bills & Receipts** (each visit’s total, what you paid and any balance) and **Profile & Preferences**.' +
        (role === 'guest' ? ' Log in to open it.' : ''),
      richCards: [{ type: 'cta', label: role === 'guest' ? 'Log in' : 'Open your patient portal', href: role === 'guest' ? ROUTES.login : ROUTES.portal }],
    }),
  },
];

/**
 * The website's exact answer to a "how do I…" question about using the site,
 * or null when the question is about something else.
 */
export function siteGuideReply(question, { role = 'guest' } = {}) {
  const q = String(question || '').trim().toLowerCase().replace(/[’‘]/g, "'");
  if (!q) return null;
  const topic = TOPICS.find((t) => t.test(q));
  if (!topic) return null;
  return { topic: topic.key, ...topic.answer(role) };
}
