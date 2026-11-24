// Dentist names as people actually type or say them: "dr kasal me" is
// Dr. Casalme, "Montalvo" is Montalbo. Used by Dr. Quack's offline answers
// (the same matching runs in the dr-quack Edge Function's lookups.ts).

/** Spelling-blind key: "Kasal me", "Casalme" and "Cassalme" all become "casalme". */
function soundKey(value) {
  return String(value ?? '')
    .normalize('NFD')
    .toLowerCase()
    .replace(/[^a-z]/g, '')
    .replace(/ph/g, 'f')
    .replace(/ck|k|q/g, 'c')
    .replace(/z/g, 's')
    .replace(/y/g, 'i')
    .replace(/(.)\1+/g, '$1');
}

function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = row;
  }
  return prev[b.length];
}

const stripTitle = (value) =>
  String(value ?? '')
    .toLowerCase()
    .replace(/^(dr|dra|doctor)\.?\s+/, '')
    .split(/\s+/)
    .filter(Boolean);

/** The ways someone might say a dentist's name: surname, first name, full name. */
function dentistKeys(fullName) {
  const words = stripTitle(fullName);
  const isInitial = (w) => /^[a-z]\.?$/.test(w);
  const initial = words.map(isInitial).lastIndexOf(true);
  const names = words.filter((w) => !isInitial(w));
  const keys = new Set([soundKey(names.join('')), ...names.map(soundKey)]);
  if (initial >= 0) keys.add(soundKey(words.slice(initial + 1).join('')));
  if (names.length > 1) keys.add(soundKey(names.slice(-2).join('')));
  return [...keys].filter((k) => k.length >= 3);
}

/**
 * Dentists a typed or spoken name could mean, allowing for typos and speech.
 * Extra words after the name ("Montalbo tomorrow") are ignored.
 */
export function findDentistsByName(dentists = [], query = '') {
  const words = stripTitle(query).slice(0, 4);
  for (let n = words.length; n >= 1; n--) {
    const asked = soundKey(words.slice(0, n).join(''));
    if (asked.length < 3) continue;
    const allowed = asked.length >= 8 ? 2 : asked.length >= 5 ? 1 : 0;
    const found = dentists.filter((d) => dentistKeys(d.full_name).some((k) => editDistance(asked, k) <= allowed));
    if (found.length) return found;
  }
  return [];
}

const NOT_A_NAME = new Set(
  'is are was were be the a an of for to in on at and or who what which that this can could do does did will would should may might i you me my we our your here there quack available free near open working today tomorrow'.split(
    ' '
  )
);

/** The name after "Dr."/"Doctor" in a question ("do you know who dr kasal me" gives "kasal me"), if any. */
export function dentistNameInQuestion(message) {
  const m = String(message ?? '')
    .toLowerCase()
    .match(/\b(?:dr|dra|doctor)\.?\s+([a-z][a-z .'-]{1,40})/);
  if (!m) return null;
  const name = m[1].split(/[?.!,]/)[0].trim();
  return name && !NOT_A_NAME.has(name.split(/\s+/)[0]) ? name : null;
}

/** "I couldn't find a dentist by that name. Our current dentists are A, B and C." */
export function unknownDentistReply(names = []) {
  if (!names.length) return "I couldn't find a dentist by that name.";
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
  return `I couldn't find a dentist by that name. Our current dentists are ${list}.`;
}
