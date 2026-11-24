// Dr. Quack: the clinic's duck doctor, drawn as a small articulated inline SVG.
//
// A head-and-shoulders portrait facing the viewer, so the face always reads.
// He is drawn as the voice sounds: a composed senior consultant, not a
// cartoon chick. Neat silver hair swept to one side, calm heavy-lidded eyes,
// grey brows, gold half-moon spectacles resting on a sculpted bill and a
// knowing half-smile, over a shaded white coat, a collar and clinic-teal club
// tie, a stethoscope and a pen in the breast pocket. Light falls from the top
// left: soft gradients round the head, bill, hair and coat, and the head
// casts a shadow on the collar. The gradients live once per page in a hidden
// <svg> (ensureDuckDefs), so each duck stays small.
//
// One 64×64 rig, built with createElementNS only (no markup strings), under
// 8 KB per mood. Each moving part is its own group so CSS can turn it about a
// real joint (see "Dr. Quack mascot" in dr-quack.css):
//
//   .dq-duck-body                        breathes, hops, nudges    (base 32 64)
//     .dq-duck-coat                      collar, tie, coat, stethoscope
//     .dq-duck-head                      tilts and nods            (neck 32 44)
//       hair, .dq-duck-mirror (.dq-duck-glint), .dq-duck-eyes (blinks),
//       brows, .dq-duck-bill > .dq-duck-bill-lower (talks, hinge 32 36.2)
//                                        + .dq-duck-bill-upper, spectacles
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
const LIVE = '#22a6b3';
const AMBER = '#f0a23b';
const AMBER_INK = '#9a5b0a';
const WHITE = '#fff';
const LID = '#ecd0a4';
const BROW = '#56626a';
const EYE_INK = '#3b2a1e';
const FACE_LINE = '#6b4326';
const COAT_LINE = '#34495a';
const STRAP = '#3a464c';
const GOLD = '#b8862e';

// Shared gradients, one set per page. objectBoundingBox units, so each
// shape is lit from its own top left.
const DEFS_ID = 'dq-duck-defs';
const fillOf = (name) => `url(#dqg-${name})`;
const GRADIENTS = [
  // [name, tag, attrs, stops]
  ['head', 'radialGradient', { cx: 0.42, cy: 0.36, r: 0.7, fx: 0.36, fy: 0.26 }, [[0, '#fffaf0'], [0.55, '#f6e2bf'], [1, '#cfa673']]],
  ['hair', 'linearGradient', { x2: 0.3, y2: 1 }, [[0, '#fbfcfc'], [0.55, '#c6cfd4'], [1, '#8a979e']]],
  ['bill', 'linearGradient', { x2: 0, y2: 1 }, [[0, '#ffd894'], [0.5, AMBER], [1, '#c4741a']]],
  ['coat', 'linearGradient', { x2: 1, y2: 0 }, [[0, '#bccbd4'], [0.3, WHITE], [0.7, WHITE], [1, '#bccbd4']]],
  ['metal', 'radialGradient', { cx: 0.38, cy: 0.34, r: 0.72 }, [[0, WHITE], [0.5, '#d3dce0'], [1, '#7a8890']]],
];

// Where each mood points the eyes: thinking glances up at its thoughts,
// working looks down at the job.
const LOOK = {
  thinking: [-0.8, -1],
  working: [0, 0.9],
};

// Brows by mood. Thinking raises one, drily; alert lifts the inner ends:
// concern, not anger.
const BROWS = {
  alert: 'M21 20c2.4 0 4.8-.8 7-2.8M43 20c-2.4 0-4.8-.8-7-2.8',
  thinking: 'M21 18c2-2 4.8-2.6 7-1.6M43 20.2c-2-1-4.8-1.2-7-.4',
  celebrating: 'M21 18.6c2-1.8 4.8-2.2 7-1.4M43 18.6c-2-1.8-4.8-2.2-7-1.4',
};
const IDLE_BROWS = 'M21 19.8c2-1.4 4.8-1.6 7-.8M43 19.8c-2-1.4-4.8-1.6-7-.8';

// Upper lids: calm and half-lowered at rest, raised when alert.
const lids = (top, dip) =>
  `M22.2 25.6c.2-${top} 1.8-4 3.8-4s3.6 1.4 3.8 4c-2.4-${dip}-5.2-${dip}-7.6 0zM34.2 25.6c.2-${top} 1.8-4 3.8-4s3.6 1.4 3.8 4c-2.4-${dip}-5.2-${dip}-7.6 0z`;
const LIDS = { alert: lids(1.4, 0.2), awaiting_approval: lids(2, 0.6) };
const IDLE_LIDS = lids(2.6, 1.2);

function el(doc, tag, attrs, ...children) {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (children.length) node.append(...children);
  return node;
}

/** The page's one set of Dr. Quack gradients, in a hidden zero-size SVG. */
export function createDuckDefs(doc = globalThis.document) {
  return el(doc, 'svg', { id: DEFS_ID, width: 0, height: 0, 'aria-hidden': 'true', focusable: 'false', style: 'position:absolute;width:0;height:0;overflow:hidden' },
    el(doc, 'defs', {}, ...GRADIENTS.map(([name, tag, attrs, stops]) =>
      el(doc, tag, { id: `dqg-${name}`, ...attrs },
        ...stops.map(([offset, color]) => el(doc, 'stop', { offset, 'stop-color': color }))
      )
    ))
  );
}

/** Adds the shared gradients to the page once. A no-op without a real DOM. */
export function ensureDuckDefs(doc = globalThis.document) {
  if (!doc?.body || typeof doc.getElementById !== 'function' || doc.getElementById(DEFS_ID)) return;
  doc.body.append(createDuckDefs(doc));
}

function eyes(doc, mood) {
  if (mood === 'celebrating') {
    // Contented closed eyes under relaxed lids.
    return el(doc, 'g', { class: 'dq-duck-eyes' },
      el(doc, 'path', { d: 'M22.4 26.4c1.2-2.2 6-2.2 7.2 0M34.4 26.4c1.2-2.2 6-2.2 7.2 0', fill: 'none', stroke: EYE_INK, 'stroke-width': 1.8 })
    );
  }
  const [dx, dy] = LOOK[mood] || [0, 0];
  const x1 = +(26 + dx).toFixed(1);
  const x2 = +(38 + dx).toFixed(1);
  const y = +(26.4 + dy).toFixed(1);
  const dots = (ox, oy) => `M${+(x1 + ox).toFixed(1)} ${+(y + oy).toFixed(1)}v.4M${+(x2 + ox).toFixed(1)} ${+(y + oy).toFixed(1)}v.4`;
  return el(doc, 'g', { class: 'dq-duck-eyes' },
    el(doc, 'path', { d: 'M22.4 26a3.6 3.9 0 1 0 7.2 0 3.6 3.9 0 1 0-7.2 0M34.4 26a3.6 3.9 0 1 0 7.2 0 3.6 3.9 0 1 0-7.2 0', fill: '#fdfaf3', 'stroke-width': 0.8 }),
    // Iris, pupil, then two catchlights so the eyes look wet and round.
    el(doc, 'path', { d: dots(0, 0), stroke: '#6e4523', 'stroke-width': 4.4 }),
    el(doc, 'path', { d: dots(0, 0.1), stroke: '#1f130a', 'stroke-width': 2.4 }),
    el(doc, 'path', { d: dots(0.9, -0.9), stroke: WHITE, 'stroke-width': 1.3 }),
    el(doc, 'path', { d: dots(-0.9, 0.9), stroke: WHITE, 'stroke-width': 0.6, 'stroke-opacity': 0.7 }),
    el(doc, 'path', { d: LIDS[mood] || IDLE_LIDS, fill: LID, 'stroke-width': 0.8 })
  );
}

function props(doc, mood) {
  const g = el(doc, 'g', mood === 'thinking' ? { class: 'dq-duck-props', fill: WASH, stroke: LIVE } : { class: 'dq-duck-props' });
  if (mood === 'thinking') {
    g.append(
      el(doc, 'circle', { cx: 14.6, cy: 18.6, r: 1.3 }),
      el(doc, 'circle', { cx: 11.2, cy: 12.8, r: 2.6 })
    );
  } else if (mood === 'awaiting_approval') {
    // The amber dot: this one needs the person's tap.
    g.append(el(doc, 'circle', { class: 'dq-duck-badge', cx: 12.4, cy: 13, r: 3, fill: AMBER, stroke: WHITE, 'stroke-width': 1.2 }));
  } else if (mood === 'celebrating') {
    g.append(
      el(doc, 'path', { class: 'dq-duck-sparkle', d: 'M11.6 9.6l1.2 3 3 1.2-3 1.2-1.2 3-1.2-3-3-1.2 3-1.2z', fill: AMBER, stroke: 'none' }),
      el(doc, 'path', { class: 'dq-duck-sparkle', d: 'M19.4 3.6l.9 2.2 2.2.9-2.2.9-.9 2.2-.9-2.2-2.2-.9 2.2-.9z', fill: LIVE, stroke: 'none' })
    );
  } else if (mood === 'alert') {
    g.append(
      el(doc, 'path', { class: 'dq-duck-caution', d: 'M12.4 7.6l5.2 9H7.2z', fill: AMBER, stroke: AMBER_INK }),
      el(doc, 'path', { d: 'M12.4 10.6v2.6M12.4 14.6h.01', fill: 'none', 'stroke-width': 1.5 })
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
  ensureDuckDefs(doc);
  const safeMood = DR_QUACK_MOODS.includes(mood) ? mood : 'idle';
  const bust = opts.bust ?? size < BUST_BELOW;
  let cls = `quack-duck-svg quack-duck--${safeMood}`;
  if (bust) cls += ' quack-duck--bust';
  if (opts.static) cls += ' quack-duck--static';
  if (opts.welcome) cls += ' quack-duck--welcome';

  const svg = el(doc, 'svg', {
    width: size,
    height: size,
    viewBox: bust ? '7 3 50 50' : '0 0 64 64',
    class: cls,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  });
  svg.dataset.mood = safeMood;
  if (DR_QUACK_VOICE_STATES.includes(opts.voice)) svg.dataset.voice = opts.voice;

  // Everything below the chin runs past the frame, so a hop never shows an edge.
  const coat = el(doc, 'g', { class: 'dq-duck-coat' },
    // Shirt, then the club tie: clinic teal with gold stripes.
    el(doc, 'path', { d: 'M24 48h16L32 74z', fill: '#dfeaf2' }),
    el(doc, 'path', { d: 'M26.2 38h11.6l1 10.4-6.8 6-6.8-6z', fill: '#e8c999', stroke: 'none' }),
    el(doc, 'path', { d: 'M29.8 53.8h4.4l1.8 10L32 67.6l-4-3.8z', fill: TEAL, stroke: '#08494d', 'stroke-width': 0.8 }),
    el(doc, 'path', { d: 'M29.4 57.4l5.2-2.2M28.8 61.4l6.6-2.8', fill: 'none', stroke: '#e2b660', 'stroke-width': 0.9 }),
    el(doc, 'path', { d: 'M30.2 50.6h3.6l.6 3.4h-4.8z', fill: '#0a5f64', stroke: '#08494d', 'stroke-width': 0.8 }),
    // Shaded white coat, lapel folds and a pen in the breast pocket.
    el(doc, 'path', { d: 'M-2 74c0-10 3.6-16.4 12.4-19l14-4 7.6 23zM66 74c0-10-3.6-16.4-12.4-19l-14-4L32 74z', fill: fillOf('coat') }),
    el(doc, 'path', { d: 'M24.4 51l-3 6.6 3.6 1.2M39.6 51l3 6.6-3.6 1.2M44.6 64.6h7.2', fill: 'none' }),
    el(doc, 'path', { d: 'M47 64.4v-5', fill: 'none', stroke: TEAL, 'stroke-width': 1.6 }),
    // Shirt collar points over the knot.
    el(doc, 'path', { d: 'M25.8 46.2l4.8 4.6-1.8 3.6-4.6-5.8zM38.2 46.2l-4.8 4.6 1.8 3.6 4.6-5.8z', fill: WHITE, 'stroke-width': 0.9 }),
    // The stethoscope round the neck, with a steel chest piece.
    el(doc, 'path', { d: 'M25.4 50.4c-2.6 3-4 6.6-4.2 10.4M38.6 50.4c2.4 2.8 3.4 6.4 3.4 10', fill: 'none', stroke: '#2b3a43', 'stroke-width': 1.8 }),
    el(doc, 'circle', { cx: 21, cy: 62.6, r: 2.9, fill: fillOf('metal'), stroke: '#55646c', 'stroke-width': 1 }),
    // The head's shadow on the collar.
    el(doc, 'ellipse', { cx: 32, cy: 43.2, rx: 5.8, ry: 2.6, fill: '#0d2a33', 'fill-opacity': 0.24, stroke: 'none' })
  );

  const head = el(doc, 'g', { class: 'dq-duck-head', stroke: FACE_LINE },
    // Round head, facing front, shaded from the top left.
    el(doc, 'path', { d: 'M32 10.2c9.4 0 16.6 6.8 16.6 16.2 0 3-.8 5.8-2.2 8.2-2.8 4.8-8 8-14.4 8s-11.6-3.2-14.4-8c-1.4-2.4-2.2-5.2-2.2-8.2 0-9.4 7.2-16.2 16.6-16.2z', fill: fillOf('head'), 'stroke-width': 1.1 }),
    // Silver hair, combed back and swept to one side.
    el(doc, 'path', { d: 'M16.4 24.2c-.8-8 5.4-15.6 14.8-16.4 6.6-.6 12 1.8 14.8 5.6-2.4-.2-4.6.2-6.6.8.6-.9.7-1.9.4-2.8-1.8 2-4.4 3.2-7.4 3.6.7-.8 1-1.7.8-2.6-2.4 2.2-5.4 3.4-8.6 4.2.5-.8.7-1.7.5-2.6-2.4 2.8-4 6-4.7 10.2z', fill: fillOf('hair'), stroke: '#77848b', 'stroke-width': 0.9 }),
    el(doc, 'path', { d: 'M19.8 17.4c3-3.8 7.8-6 13-6.4M24.6 11.8c3.8-1.8 8.4-2.4 12.6-1.6', fill: 'none', stroke: '#9aa6ad', 'stroke-width': 0.7 }),
    // Head mirror clipped to the top-right, clear of the face.
    el(doc, 'g', { class: 'dq-duck-mirror' },
      // Working: the head-mirror lamp is on.
      ...(safeMood === 'working' ? [el(doc, 'circle', { class: 'dq-duck-beam', cx: 45.6, cy: 11.4, r: 7.4, fill: WASH, 'fill-opacity': 0.6, stroke: 'none' })] : []),
      el(doc, 'path', { d: 'M38.8 11.2c4.2.8 7.8 3.4 10 7', fill: 'none', stroke: STRAP, 'stroke-width': 2.4 }),
      el(doc, 'circle', { cx: 45.6, cy: 11.4, r: 4.2, fill: fillOf('metal'), stroke: STRAP, 'stroke-width': 1.1 }),
      el(doc, 'circle', { cx: 45.6, cy: 11.4, r: 1, fill: '#6f7d84', stroke: 'none' }),
      el(doc, 'path', { class: 'dq-duck-glint', d: 'M43.2 10.4a2.6 2.6 0 0 1 1.4-1.4', fill: 'none', stroke: WHITE })
    ),
    eyes(doc, safeMood),
    el(doc, 'path', { d: BROWS[safeMood] || IDLE_BROWS, fill: 'none', stroke: BROW, 'stroke-width': 2.4 }),
    // A sculpted bill and a knowing half-smile; the lower bill drops to talk.
    el(doc, 'g', { class: 'dq-duck-bill', stroke: AMBER_INK },
      el(doc, 'path', { d: 'M23.8 36.2c2.2 3.8 5.2 5.8 8.2 5.8s6-2 8.2-5.8z', fill: '#7e2a26', stroke: 'none' }),
      el(doc, 'path', { d: 'M27.6 40c1.4-1.2 7.4-1.2 8.8 0-1.8 1.4-7 1.4-8.8 0z', fill: '#e07a6c', stroke: 'none' }),
      el(doc, 'path', { class: 'dq-duck-bill-lower', d: 'M24 36.2c1.6 3.4 4.6 5.2 8 5.2s6.4-1.8 8-5.2c-1.8 1.4-4.6 2.4-8 2.4s-6.2-1-8-2.4z', fill: AMBER, 'stroke-width': 1 }),
      el(doc, 'g', { class: 'dq-duck-bill-upper' },
        el(doc, 'path', { d: 'M32 29.6c4.8 0 9.6.6 11 2.4 1.2 1.6 0 3.4-2.6 4.2-2.6.8-5.6 1.4-8.4 1.4s-5.8-.6-8.4-1.4c-2.6-.8-3.8-2.6-2.6-4.2 1.4-1.8 6.2-2.4 11-2.4z', fill: fillOf('bill'), 'stroke-width': 1 }),
        el(doc, 'path', { d: 'M26 31.4c3.8-.9 8.2-.9 12 0', fill: 'none', stroke: WHITE, 'stroke-opacity': 0.6, 'stroke-width': 1.1 }),
        el(doc, 'path', { d: 'M29 33.2c.4-.3.8-.3 1.2 0M33.8 33.2c.4-.3.8-.3 1.2 0M21.6 35c.4.9 1.1 1.4 2 1.6M42.4 35c-.4.9-1.1 1.4-2 1.6', fill: 'none', 'stroke-width': 0.8 })
      )
    ),
    // Gold half-moon spectacles resting on the bill, so he looks over them.
    el(doc, 'path', { d: 'M21 28.8h10a5 3.8 0 0 1-10 0zM33 28.8h10a5 3.8 0 0 1-10 0zM31 29c.6-.7 1.4-.7 2 0M21 28.8l-5.2-2.6M43 28.8l5.2-2.6', fill: WHITE, 'fill-opacity': 0.16, stroke: GOLD, 'stroke-width': 1.1 }),
    el(doc, 'path', { d: 'M23.4 31.4l1.6-1.4M35.4 31.4l1.6-1.4', fill: 'none', stroke: WHITE, 'stroke-opacity': 0.8, 'stroke-width': 0.8 })
  );

  const body = el(doc, 'g', { class: 'dq-duck-body', stroke: COAT_LINE, 'stroke-width': 1.2 },
    coat,
    head,
    // Hidden below the shoulder until CSS raises it to wave or cheer.
    el(doc, 'g', { class: 'dq-duck-wing-r', opacity: 0 },
      // Coat sleeve, then the feathered wing tip.
      el(doc, 'path', { d: 'M47.6 60l1.4-12c.2-2 2.2-3.2 4-2.6 1.6.6 2.4 2.2 2.2 3.8L53.6 60z', fill: fillOf('coat') }),
      el(doc, 'path', { d: 'M49 46.4c-1.8-2-2.2-5-1-7.6l1.4 1.4.2-3.4 1.8 1.8.8-3.2 1.4 2.6 1.4-2.4.4 3.4c1.6 2.4 1.4 5.6-.4 7.6z', fill: fillOf('head') })
    ),
    props(doc, safeMood)
  );

  svg.append(
    body,
    // Hidden until CSS shows them for a voice state, even before the stylesheet loads.
    el(doc, 'g', { class: 'dq-duck-voice-waves', fill: 'none', stroke: LIVE, 'stroke-width': 1.5, opacity: 0 },
      el(doc, 'path', { d: 'M12.6 33c-1 1.4-1 3.4 0 4.8M10 31.2c-1.8 2.6-1.8 6 0 8.6' })
    )
  );
  return svg;
}

const POKE_CLASS = 'is-poked';
const POKE_MS = 700;

/**
 * Plays Dr. Quack's "quack" once on a container holding a duck: a squash
 * and bounce, a wide-open bill and a ripple off the medallion. Restarts if
 * clicked again mid-animation. The class lives on the container, so a duck
 * redrawn for a new mood mid-poke keeps playing it.
 */
export function pokeDuck(target) {
  if (!target?.classList) return;
  target.classList.remove(POKE_CLASS);
  // Force a reflow so a second click restarts the animation.
  void target.offsetWidth;
  target.classList.add(POKE_CLASS);
  clearTimeout(target._dqPokeTimer);
  target._dqPokeTimer = setTimeout(() => target.classList.remove(POKE_CLASS), POKE_MS);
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
