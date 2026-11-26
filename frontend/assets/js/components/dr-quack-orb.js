// Robi's face: a glossy white molar inside a ring of glowing blue light,
// drawn as one inline SVG with createElementNS only. It is the launcher, the
// chat header, the welcome card, every reply's avatar, the staff dashboard's
// top-bar button and its Robi card.
//
// The ring is two twisted ribbons of thin lines (blue and cyan) that pinch
// together at nodes and bulge apart between them, so it reads as woven light.
// The ribbons turn in opposite directions round the tooth, a tilted orbit
// sweeps in front of the roots and behind the crown, and a spark runs along
// it. All motion lives in dr-quack.css ("Tooth orb"); this file only draws.
//
//   .dq-orb                      the <svg>, 100×100
//     .dq-orb-halo               soft blue band behind the ring (pulses)
//     .dq-orb-rings              glow filter, static
//       .dq-orb-boost            spins fast only while Robi is busy
//         .dq-orb-ring--cyan     turns anticlockwise
//         .dq-orb-ring--blue     turns clockwise
//     .dq-orb-orbit--back        the far half of the tilted orbit
//     .dq-orb-tooth
//     .dq-orb-orbit--front       the near half, clipped, over the roots
const SVG_NS = 'http://www.w3.org/2000/svg';

const C = 50; // centre of the 100×100 drawing
const ORBIT = { cx: 50, cy: 55, tilt: -20 };

// Each orb (launcher, chat header) carries its own gradients and filter, with
// ids unique to it, so one orb never paints from another that is hidden.
// createToothOrb sets the suffix and builds synchronously, so it never mixes.
let orbCount = 0;
let suffix = '';
const idOf = (name) => `dq-orb-${name}${suffix}`;
const url = (name) => `url(#${idOf(name)})`;

function el(doc, tag, attrs = {}, ...children) {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  if (children.length) node.append(...children);
  return node;
}

function stops(doc, list) {
  return list.map(([offset, color, opacity = 1]) =>
    el(doc, 'stop', { offset, 'stop-color': color, 'stop-opacity': opacity })
  );
}

/**
 * One line of a twisted ribbon: a circle of radius r whose radius swings by
 * amp·t·sin(lobes·θ). Lines with different t meet at the same nodes, which is
 * what makes the ribbon look woven.
 */
export function ribbonPath(r, amp, t, lobes, phase = 0, samples = 120) {
  let d = '';
  for (let i = 0; i < samples; i += 1) {
    const a = (i / samples) * Math.PI * 2;
    const rr = r + amp * t * Math.sin(lobes * a + phase);
    const x = (C + rr * Math.cos(a)).toFixed(2);
    const y = (C + rr * Math.sin(a)).toFixed(2);
    d += `${i ? 'L' : 'M'}${x} ${y}`;
  }
  return `${d}Z`;
}

function ribbon(doc, cls, { r, amp, lines, lobes, phase, stroke, width }) {
  const g = el(doc, 'g', { class: `dq-orb-ring ${cls}`, fill: 'none', stroke, 'stroke-width': width });
  for (let k = 0; k < lines; k += 1) {
    // Lines bunch towards the ribbon's edges, as a ribbon seen edge-on does.
    const t = Math.cos((Math.PI * (k + 0.5)) / lines);
    g.append(el(doc, 'path', { d: ribbonPath(r, amp, t, lobes, phase), 'stroke-opacity': (0.45 + 0.55 * Math.abs(t)).toFixed(2) }));
  }
  return g;
}

// A full ellipse as a path, so pathLength (and the spark's dash) works everywhere.
const ellipsePath = (rx, ry) =>
  `M${ORBIT.cx - rx} ${ORBIT.cy}a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0`;

function orbit(doc, cls, extra = {}) {
  return el(doc, 'g', { class: `dq-orb-orbit ${cls}`, transform: `rotate(${ORBIT.tilt} ${ORBIT.cx} ${ORBIT.cy})`, fill: 'none', ...extra },
    el(doc, 'path', { d: ellipsePath(33, 10.5), stroke: url('cyan'), 'stroke-width': 0.6, 'stroke-opacity': 0.55 }),
    el(doc, 'path', { d: ellipsePath(31.5, 9.2), stroke: url('cyan'), 'stroke-width': 1, 'stroke-opacity': 0.9 }),
    el(doc, 'path', { d: ellipsePath(30, 8), stroke: url('blue'), 'stroke-width': 0.6, 'stroke-opacity': 0.6 }),
    // The spark that runs round the orbit.
    el(doc, 'path', { class: 'dq-orb-spark', d: ellipsePath(31.5, 9.2), pathLength: 100, stroke: '#a8ecff', 'stroke-width': 1.6, 'stroke-dasharray': '9 91', 'stroke-linecap': 'round', filter: url('glow') })
  );
}

const TOOTH =
  'M50 31.2C46.2 27.6 41.2 26.2 37.6 27.6 33.6 29.2 32.4 34 33 39 33.5 44 35.4 48 37 52.2 38.2 57 38.3 63 39.3 69.2 40 73.6 41.3 76.2 43.1 75.7 44.7 75.2 45.1 72 45.5 68 46 63 47.2 58.6 50 58.6 52.8 58.6 54 63 54.5 68 54.9 72 55.3 75.2 56.9 75.7 58.7 76.2 60 73.6 60.7 69.2 61.7 63 61.8 57 63 52.2 64.6 48 66.5 44 67 39 67.6 34 66.4 29.2 62.4 27.6 58.8 26.2 53.8 27.6 50 31.2Z';

function tooth(doc) {
  // Drawn at 1:1, shown a little larger so it carries at launcher size.
  return el(doc, 'g', { class: 'dq-orb-tooth', transform: 'translate(50 51) scale(1.12) translate(-50 -51)' },
    // Porcelain body, lit from the top left, edged so it reads on white.
    el(doc, 'path', { d: TOOTH, fill: url('enamel'), stroke: '#93a2ae', 'stroke-width': 0.6 }),
    // Shade down the right flank and under the crown, for the 3D turn.
    el(doc, 'path', { d: TOOTH, fill: url('shade') }),
    // The fork between the roots.
    el(doc, 'path', { d: 'M45.8 66c.6-4.4 1.8-6.4 4.2-6.4s3.6 2 4.2 6.4', fill: 'none', stroke: '#8796a2', 'stroke-opacity': 0.5, 'stroke-width': 1.1 }),
    // The groove between the cusps.
    el(doc, 'path', { d: 'M46.6 32.2c1.4 1.4 5.4 1.4 6.8 0', fill: 'none', stroke: '#b7c3cc', 'stroke-width': 0.8, 'stroke-linecap': 'round' }),
    // Highlights: the long gloss down the crown, the cusp tip and a root.
    el(doc, 'path', { d: 'M38.6 33.4c-.8 5-.2 10.4 2.6 15.2-1-4.8-1.2-9.8-.6-14.8z', fill: '#fff', 'fill-opacity': 0.95 }),
    el(doc, 'ellipse', { cx: 41.6, cy: 29.8, rx: 2.8, ry: 1.1, transform: 'rotate(-18 41.6 29.8)', fill: '#fff' }),
    el(doc, 'ellipse', { cx: 57.4, cy: 29.4, rx: 1.8, ry: 0.7, transform: 'rotate(14 57.4 29.4)', fill: '#fff', 'fill-opacity': 0.8 }),
    el(doc, 'path', { d: 'M41 58.6c.3 4.6.9 9 1.8 13', fill: 'none', stroke: '#fff', 'stroke-width': 1.1, 'stroke-linecap': 'round', 'stroke-opacity': 0.85 })
  );
}

function defs(doc) {
  return el(doc, 'defs', {},
    el(doc, 'radialGradient', { id: idOf('enamel'), cx: 0.36, cy: 0.26, r: 0.85 },
      ...stops(doc, [[0, '#ffffff'], [0.42, '#f6f9fb'], [0.78, '#dbe3e9'], [1, '#b3c0ca']])),
    el(doc, 'linearGradient', { id: idOf('shade'), x1: 0, y1: 0, x2: 1, y2: 0.35 },
      ...stops(doc, [[0, '#7d8f9c', 0], [0.6, '#7d8f9c', 0], [1, '#6e8190', 0.4]])),
    el(doc, 'radialGradient', { id: idOf('halo') },
      // Clear in the middle, so the white tooth is never washed out; blue only behind the ring.
      ...stops(doc, [[0, '#3a9bff', 0], [0.58, '#3a9bff', 0], [0.78, '#2f8cff', 0.2], [0.9, '#3a7bff', 0.1], [1, '#3a7bff', 0]])),
    el(doc, 'linearGradient', { id: idOf('blue'), x1: 0, y1: 0, x2: 1, y2: 1 },
      ...stops(doc, [[0, '#4d8bff'], [0.5, '#1e3fd6'], [1, '#2fa4f5']])),
    el(doc, 'linearGradient', { id: idOf('cyan'), x1: 1, y1: 0, x2: 0, y2: 1 },
      ...stops(doc, [[0, '#2fd6f5'], [0.5, '#8cf1ff'], [1, '#1fb0ec']])),
    // Glow: two blurred copies under the crisp lines.
    el(doc, 'filter', { id: idOf('glow'), x: '-25%', y: '-25%', width: '150%', height: '150%' },
      el(doc, 'feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 1.6, result: 'soft' }),
      el(doc, 'feGaussianBlur', { in: 'SourceGraphic', stdDeviation: 0.6, result: 'tight' }),
      el(doc, 'feMerge', {},
        el(doc, 'feMergeNode', { in: 'soft' }),
        el(doc, 'feMergeNode', { in: 'soft' }),
        el(doc, 'feMergeNode', { in: 'tight' }),
        el(doc, 'feMergeNode', { in: 'SourceGraphic' })
      )
    ),
    // The near half of the orbit: below its own axis, in the orbit's tilted frame.
    el(doc, 'clipPath', { id: idOf('near'), clipPathUnits: 'userSpaceOnUse' },
      el(doc, 'rect', { x: 0, y: ORBIT.cy, width: 100, height: 50 })
    )
  );
}

/**
 * Builds the glowing tooth orb as an SVG element (decorative: aria-hidden).
 * @param {Document} doc
 * @param {{ static?: boolean }} opts  static: drawn glowing but never moving
 *   (past replies in the conversation).
 */
export function createToothOrb(doc = globalThis.document, opts = {}) {
  orbCount += 1;
  suffix = `-${orbCount}`;
  const cls = opts.static ? 'dq-orb dq-orb--static' : 'dq-orb';
  return el(doc, 'svg', { class: cls, viewBox: '0 0 100 100', 'aria-hidden': 'true', focusable: 'false' },
    defs(doc),
    el(doc, 'circle', { class: 'dq-orb-halo', cx: C, cy: C, r: 49, fill: url('halo') }),
    el(doc, 'g', { class: 'dq-orb-rings', filter: url('glow') },
      el(doc, 'g', { class: 'dq-orb-boost' },
        // Cyan bulges where the blue pinches, so the two colours alternate.
        ribbon(doc, 'dq-orb-ring--cyan', { r: 39, amp: 6, lines: 5, lobes: 4, phase: Math.PI / 2, stroke: url('cyan'), width: 0.7 }),
        ribbon(doc, 'dq-orb-ring--blue', { r: 39.5, amp: 7, lines: 7, lobes: 4, phase: 0, stroke: url('blue'), width: 0.6 }),
        // The bright circle the ribbons weave round.
        el(doc, 'circle', { class: 'dq-orb-core', cx: C, cy: C, r: 39.2, fill: 'none', stroke: '#5cc8ff', 'stroke-width': 0.8, 'stroke-opacity': 0.8 })
      )
    ),
    orbit(doc, 'dq-orb-orbit--back', { opacity: 0.75 }),
    tooth(doc),
    orbit(doc, 'dq-orb-orbit--front', { 'clip-path': url('near') })
  );
}
