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
export function findDentistsByName(dentists = [], query = '', { wholeQuery = false } = {}) {
  const words = stripTitle(query).slice(0, 4);
  for (let n = words.length; n >= (wholeQuery ? words.length : 1); n--) {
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

/** How a dentist is said in a sentence: "Dr." and the surname ("Dr. De Guzman"). */
function shortName(fullName) {
  const words = String(fullName ?? '')
    .replace(/^(dr|dra|doctor)\.?\s+/i, '')
    .split(/\s+/)
    .filter(Boolean);
  const initial = words.map((w) => /^[a-z]\.?$/i.test(w)).lastIndexOf(true);
  const surname = initial >= 0 ? words.slice(initial + 1) : words.slice(-1);
  return `Dr. ${surname.join(' ')}`;
}

/**
 * Puts the right spelling on dentist names the mic misheard: "who is dr
 * kasal me" becomes "who is Dr. Casalme". Only a name after "Dr."/"Doctor"
 * that clearly means one dentist is changed; everything else is left as said.
 */
export function correctDentistNames(text, dentists = []) {
  const source = String(text ?? '');
  if (!dentists.length) return source;
  return source.replace(/\b(dr|dra|doctor)\.?\s+([a-z][a-z'-]*(?:\s+[a-z][a-z'-]*){0,3})/gi, (whole, _title, rest) => {
    const words = rest.split(/\s+/);
    if (NOT_A_NAME.has(words[0].toLowerCase())) return whole;
    // Shortest name first, so the words after it ("tomorrow", "free") stay.
    for (let n = 1; n <= words.length; n++) {
      const said = words.slice(0, n);
      const found = findDentistsByName(dentists, said.join(' '), { wholeQuery: true });
      if (found.length !== 1) continue;
      // Already spelled right ("Dr. Bianca"): leave it as the person said it.
      const nameWords = String(found[0].full_name).toLowerCase().split(/\s+/);
      if (said.every((w) => nameWords.includes(w.toLowerCase()))) return whole;
      const tail = words.slice(n).join(' ');
      return `${shortName(found[0].full_name)}${tail ? ` ${tail}` : ''}`;
    }
    // A name swapped for a common word that starts the same ("Casalme" heard
    // as "Cassandra"): the one dentist whose name opens with those sounds.
    const opening = soundKey(words[0]).slice(0, OPENING_SOUNDS);
    if (opening.length === OPENING_SOUNDS) {
      const alike = dentists.filter((d) => dentistKeys(d.full_name).some((k) => k.startsWith(opening)));
      if (alike.length === 1) {
        const tail = words.slice(1).join(' ');
        return `${shortName(alike[0].full_name)}${tail ? ` ${tail}` : ''}`;
      }
    }
    return whole;
  });
}

/** Sounds a misheard name must share with a dentist's name to be read as theirs. */
const OPENING_SOUNDS = 4;
