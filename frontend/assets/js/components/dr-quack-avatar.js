// Dr. Quack: the clinic's duck doctor, drawn as a small articulated inline SVG.
//
// A head-and-shoulders portrait facing three-quarters left: cream duck with
// spiky black hair, a head mirror on a dark band, big brown eyes under thick
// brows, round glasses perched on a long open smiling bill, white lab coat
// over light-blue scrubs, stethoscope round the neck. One 64×64 rig, built
// with createElementNS only (no markup strings), under 6 KB per mood. Each
// moving part is its own group so CSS can turn it about a real joint (see
// "Dr. Quack mascot" in dr-quack.css):
//
//   .dq-duck-body                        breathes, hops, nudges    (base 32 64)
//     .dq-duck-coat                      neck, scrubs, coat, stethoscope
//     .dq-duck-head                      tilts and nods            (neck 37 40)
//       hair, .dq-duck-mirror (.dq-duck-glint), .dq-duck-eyes (blinks),
//       brows, .dq-duck-bill > .dq-duck-bill-lower (talks, hinge 41 30.8)
//                                        + .dq-duck-bill-upper, glasses
//     .dq-duck-wing-r                    a wing that rises to wave (shoulder 54 60)
//     .dq-duck-props                     the mood's extra prop
//   .dq-duck-voice-waves                 shown while listening or speaking
//
// Small sizes draw a tighter crop (.quack-duck--bust) so the face carries.
//
// Moods (data-mood): idle | thinking | working | awaiting_approval | celebrating | alert
// Voice (data-voice, independent of mood): listening | speaking
const SVG_NS = 'http://www.w3.org/2000/svg';

export const DR_QUACK_MOODS = Object.freeze([
  'idle',
  'thinking',
  'working',
  'awaiting_approval',
  'celebrating',
  'alert',
]);

export const DR_QUACK_VOICE_STATES = Object.freeze(['listening', 'speaking']);

// Below this size the portrait is cropped tighter to the face.
const BUST_BELOW = 48;

// DESIGN.md palette, plus the duck's own colours.
const TEAL = '#0e7c82';
const WASH = '#c5eef2';
const MIST = '#e8f3f1';
const LIVE = '#22a6b3';
const AMBER = '#f0a23b';
const AMBER_INK = '#9a5b0a';
const WHITE = '#fff';
const CREAM = '#fcefd8';
const HAIR = '#1b2427';
const BROW = '#3b2a1e';
const FACE_LINE = '#6b4326';
const COAT_LINE = '#34495a';

// Where each mood points the eyes: thinking glances up at its thoughts,
// working looks down at the job.
const LOOK = {
  thinking: [-0.7, -0.9],
  working: [-0.8, 0.7],
};

// Brows by mood. Alert lifts the inner ends: concern, not anger.
const BROWS = {
  alert: 'M27.6 16.6c2-.2 3.8-1.2 5.2-2.8M39.6 13.6c1.6 1.4 3.8 2.2 6.4 2',
  thinking: 'M27.4 16c1.6-1.4 4-1.8 6-1M39.4 13.2c2.4-1.6 5.2-1.4 7 .2',
  celebrating: 'M27.4 15.2c1.6-1.6 4-2 6-1.2M39.4 13.2c2.4-1.2 5.2-.8 7 .8',
};
const IDLE_BROWS = 'M27.4 16c1.6-1.4 4-1.8 6-1M39.4 14.6c2.4-1 5.2-.6 7 1';

function el(doc, tag, attrs, ...children) {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (children.length) node.append(...children);
  return node;
}

function eyes(doc, mood) {
  if (mood === 'celebrating') {
    // Happy closed crescents.
    return el(doc, 'g', { class: 'dq-duck-eyes' },
      el(doc, 'path', { d: 'M28.2 22.6c.9-2 4.6-2 5.6 0M39.4 21.8c1-2.2 5.2-2.2 6.2 0', fill: 'none', stroke: BROW, 'stroke-width': 1.8 })
    );
  }
  const [dx, dy] = LOOK[mood] || [0, 0];
  const x1 = +(30.6 + dx).toFixed(1);
  const x2 = +(41.8 + dx).toFixed(1);
  const y1 = +(22 + dy).toFixed(1);
  const y2 = +(21.6 + dy).toFixed(1);
  const dots = (ox, oy) => `M${+(x1 + ox).toFixed(1)} ${+(y1 + oy).toFixed(1)}v.5M${+(x2 + ox).toFixed(1)} ${+(y2 + oy).toFixed(1)}v.5`;
  return el(doc, 'g', { class: 'dq-duck-eyes' },
    el(doc, 'path', { d: 'M27.2 21.8a3.8 4.4 0 1 0 7.6 0 3.8 4.4 0 1 0-7.6 0M38 21.6a4.2 5 0 1 0 8.4 0 4.2 5 0 1 0-8.4 0', fill: WHITE, 'stroke-width': 0.9 }),
    el(doc, 'path', { d: dots(0, 0), stroke: '#7a4a22', 'stroke-width': 5.2 }),
    el(doc, 'path', { d: dots(0, 0.1), stroke: '#2b1a0e', 'stroke-width': 2.6 }),
    el(doc, 'path', { d: dots(0.9, -0.9), stroke: WHITE, 'stroke-width': 1.5 })
  );
}

function props(doc, mood) {
  const g = el(doc, 'g', mood === 'thinking' ? { class: 'dq-duck-props', fill: WASH, stroke: LIVE } : { class: 'dq-duck-props' });
  if (mood === 'thinking') {
    g.append(
      el(doc, 'circle', { cx: 17, cy: 16, r: 1.3 }),
      el(doc, 'circle', { cx: 12.4, cy: 10.6, r: 2.6 })
    );

  } else if (mood === 'awaiting_approval') {
    // The amber dot: this one needs the person's tap.
    g.append(el(doc, 'circle', { class: 'dq-duck-badge', cx: 14.4, cy: 12.6, r: 3, fill: AMBER, stroke: WHITE, 'stroke-width': 1.2 }));
  } else if (mood === 'celebrating') {
    g.append(
      el(doc, 'path', { class: 'dq-duck-sparkle', d: 'M14 7.6l1.2 3 3 1.2-3 1.2-1.2 3-1.2-3-3-1.2 3-1.2z', fill: AMBER, stroke: 'none' }),
      el(doc, 'path', { class: 'dq-duck-sparkle', d: 'M21.6 2.6l.9 2.2 2.2.9-2.2.9-.9 2.2-.9-2.2-2.2-.9 2.2-.9z', fill: LIVE, stroke: 'none' })
    );
  } else if (mood === 'alert') {
    g.append(
      el(doc, 'path', { class: 'dq-duck-caution', d: 'M15 7.6l5.2 9H9.8z', fill: AMBER, stroke: AMBER_INK }),
      el(doc, 'path', { d: 'M15 10.6v2.6M15 14.6h.01', fill: 'none', 'stroke-width': 1.5 })
    );
  }
  return g;
}

/**
 * Builds Dr. Quack as an SVG element.
 * @param {number} size  rendered width and height in px
 * @param {string} mood  one of DR_QUACK_MOODS (anything else draws 'idle')
 * @param {Document} doc
 * @param {{ static?: boolean, welcome?: boolean, voice?: string, bust?: boolean }} opts
 *   static: no continuous motion (message history); welcome: plays the
 *   greeting wave once; voice: 'listening' | 'speaking'; bust: tighter crop
 *   on the face (default below 48px).
 */
export function createDuckSvg(size = 24, mood = 'idle', doc = globalThis.document, opts = {}) {
  const safeMood = DR_QUACK_MOODS.includes(mood) ? mood : 'idle';
  const bust = opts.bust ?? size < BUST_BELOW;
  let cls = `quack-duck-svg quack-duck--${safeMood}`;
  if (bust) cls += ' quack-duck--bust';
  if (opts.static) cls += ' quack-duck--static';
  if (opts.welcome) cls += ' quack-duck--welcome';

  const svg = el(doc, 'svg', {
    width: size,
    height: size,
    viewBox: bust ? '2 -1 56 56' : '0 0 64 64',
    class: cls,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  });
  svg.dataset.mood = safeMood;
  if (DR_QUACK_VOICE_STATES.includes(opts.voice)) svg.dataset.voice = opts.voice;

  // Everything below the chin runs past the frame, so a hop never shows an edge.
  const coat = el(doc, 'g', { class: 'dq-duck-coat' },
    el(doc, 'path', { d: 'M33.6 30H47c-1.6 4-3.4 8-3.6 12l.2 4c.6 2 1.4 3.6 1.8 4.6l-7.6 10-8-10c1.6-1.4 3-3 3.4-4.6z', fill: CREAM }),
    el(doc, 'path', { d: 'M24 52.4l5.8-1.8 8 10 7.6-10 5.4 1.8-6 21.6H30z', fill: '#b3dbf2' }),
    el(doc, 'path', { d: 'M-2 74c0-10 3.6-17 12.4-19.6l15.8-4.6 6.6 24.2zM66 74c0-10-3.6-17-12.4-19.6l-6.6-2-7.6 21.6z', fill: WHITE }),
    // Lapel folds, then the stethoscope round the neck.
    el(doc, 'path', { d: 'M26.2 49.8l-3.6 7 4 1.4M47 51.6l3.2 6.8-3.8 1.6', fill: 'none' }),
    el(doc, 'path', { d: 'M28.4 50.2c-4.2 2.6-7.6 6.2-9.6 8.6M46.4 50.6c3 3.4 4 8 3.2 13.4', fill: 'none', 'stroke-width': 1.8 }),
    el(doc, 'circle', { cx: 17.6, cy: 60.8, r: 2.8, fill: MIST, stroke: TEAL, 'stroke-width': 1.4 })
  );

  const head = el(doc, 'g', { class: 'dq-duck-head', stroke: FACE_LINE },
    // Round head, feathered cheek on the far side, flowing into the neck.
    el(doc, 'path', { d: 'M25.2 21C25.2 12.6 30.8 6.4 38 6.4S51 12.6 51 21c0 1.8-.2 3.4-.6 4.8l1.6.4-1.4 1.6 1.4.8-1.8 1.2c-2 2-5 3.2-8.6 3.4L31.6 38c-4-3.2-6.4-10-6.4-17z', fill: CREAM, 'stroke-width': 1.4 }),
    // Spiky black hair above the band.
    el(doc, 'path', { d: 'M25.6 15.4c-1.6-1.8-2.6-4-3-6.6 1.4.6 2.6 1.4 3.4 2.4-.4-2.4-.2-4.6.6-6.8.8 1.6 1.8 2.8 3 3.6-.2-2.6.6-4.8 1.8-6.6.6 1.8 1.6 3.2 2.8 4.2.6-2 1.8-3.6 3.8-4.8 0 1.6.4 3 1 4.2 1.4-1.6 3.4-2.6 5.6-2.8-.4 1.6-1 3-1.8 4.2 2.2-.6 4.6-.6 6.8-.6-1 1.2-2.2 2.2-3.4 3 2.2.4 4.4 1.4 5.8 2.8-1.4.4-2.4 1.6-2.8 3.8-3-3-7-4.2-11.4-4.2s-8.4 1.4-11.6 4.6z', fill: HAIR, stroke: HAIR }),
    // Head mirror on a dark band.
    el(doc, 'g', { class: 'dq-duck-mirror' },
      // Working: the head-mirror lamp is on.
      ...(safeMood === 'working' ? [el(doc, 'circle', { class: 'dq-duck-beam', cx: 35.6, cy: 9.6, r: 8, fill: WASH, 'fill-opacity': 0.6, stroke: 'none' })] : []),
      el(doc, 'path', { d: 'M26.6 14c3-3 7-4.4 11.2-4.4s8.2 1.4 11 4.4', fill: 'none', stroke: '#3a464c', 'stroke-width': 3 }),
      el(doc, 'circle', { cx: 35.6, cy: 9.6, r: 5, fill: '#c3cdd2', stroke: '#3a464c', 'stroke-width': 1.3 }),
      el(doc, 'circle', { cx: 35.6, cy: 9.6, r: 3.4, fill: '#e9eff1', stroke: 'none' }),
      el(doc, 'circle', { cx: 35.6, cy: 9.6, r: 1.3, fill: '#8b989e', stroke: '#3a464c', 'stroke-width': 0.8 }),
      el(doc, 'path', { class: 'dq-duck-glint', d: 'M32.6 8.2a3.4 3.4 0 0 1 1.8-1.8', fill: 'none', stroke: WHITE })
    ),
    eyes(doc, safeMood),
    el(doc, 'path', { d: BROWS[safeMood] || IDLE_BROWS, fill: 'none', stroke: BROW, 'stroke-width': 2.2 }),
    // Long open smiling bill pointing left; the lower bill hinges to talk.
    el(doc, 'g', { class: 'dq-duck-bill', stroke: AMBER_INK, transform: 'rotate(-8 40 30)' },
      el(doc, 'path', { d: 'M40.8 30.6C33.6 32.2 25.4 33.4 18 34c2 4.2 6.6 6.6 12 6.2 5-.4 9-4 10.8-9.6z', fill: '#8e2f2a', stroke: 'none' }),
      el(doc, 'path', { d: 'M34.8 38.2c-3-2-9.4-1.8-12.2-.4 2.8 2.4 8.8 2.8 12.2.4z', fill: '#f08c7e', stroke: 'none' }),
      el(doc, 'path', { class: 'dq-duck-bill-lower', d: 'M17.6 34c1.8 5.6 7 8.6 12.4 8.2 5.6-.4 9.6-4.8 11.4-10.8l-1.6.2c-1.6 4.2-5.2 7-9.8 7.2-4.4.2-8.2-1.8-10.4-5z', fill: AMBER }),
      el(doc, 'path', { class: 'dq-duck-bill-upper', d: 'M38.4 27.2c-2.8-1.6-6-1.8-9-1.2-5.4 1-11.8 1.6-16 3.6-3.4 1.6-4.2 4.4-2 5.6 2.2 1.2 6 .6 10-.2 6.6-1.2 13.8-2.6 19.2-4.4 1.2-1 .2-2.6-2.2-3.4zM22.8 29.4c.6-.5 1.4-.6 2.2-.4', fill: AMBER })
    ),
    // Smile corner.
    el(doc, 'path', { d: 'M42.4 30.4c1.4-.2 2.6-1 3.4-2.2', fill: 'none', 'stroke-width': 1 }),
    // Big round wire glasses perched on the bill.
    el(doc, 'path', { d: 'M25 28.4a4.4 4.4 0 1 0 8.8 0 4.4 4.4 0 1 0-8.8 0M35.4 28a4.4 4.4 0 1 0 8.8 0 4.4 4.4 0 1 0-8.8 0M33.8 28.2h1.6', fill: WHITE, 'fill-opacity': 0.3, stroke: '#2c3e44', 'stroke-width': 1.1 })
  );

  const body = el(doc, 'g', { class: 'dq-duck-body', stroke: COAT_LINE, 'stroke-width': 1.2 },
    coat,
    head,
    // Hidden below the shoulder until CSS raises it to wave or cheer.
    el(doc, 'g', { class: 'dq-duck-wing-r', opacity: 0 },
      // Coat sleeve, then the feathered wing tip.
      el(doc, 'path', { d: 'M47.6 60l1.4-12c.2-2 2.2-3.2 4-2.6 1.6.6 2.4 2.2 2.2 3.8L53.6 60z', fill: WHITE }),
      el(doc, 'path', { d: 'M49 46.4c-1.8-2-2.2-5-1-7.6l1.4 1.4.2-3.4 1.8 1.8.8-3.2 1.4 2.6 1.4-2.4.4 3.4c1.6 2.4 1.4 5.6-.4 7.6z', fill: CREAM })
    ),
    props(doc, safeMood)
  );

  svg.append(
    body,
    // Hidden until CSS shows them for a voice state, even before the stylesheet loads.
    el(doc, 'g', { class: 'dq-duck-voice-waves', fill: 'none', stroke: LIVE, 'stroke-width': 1.5, opacity: 0 },
      el(doc, 'path', { d: 'M7.2 32c-1 1.4-1 3.4 0 4.8M4.6 30.2c-1.8 2.6-1.8 6 0 8.6' })
    )
  );
  return svg;
}

/**
 * Sets the voice overlay ('listening' | 'speaking' | '') on a container and
 * every duck inside it, without rebuilding the drawing mid-animation.
 */
export function setDuckVoiceState(target, voiceState) {
  if (!target) return;
  const value = DR_QUACK_VOICE_STATES.includes(voiceState) ? voiceState : '';
  const ducks = target.classList?.contains('quack-duck-svg')
    ? [target]
    : [...(target.querySelectorAll?.('.quack-duck-svg') || [])];
  target.dataset.voice = value;
  ducks.forEach((svg) => {
    if (value) svg.dataset.voice = value;
    else delete svg.dataset.voice;
  });
}
