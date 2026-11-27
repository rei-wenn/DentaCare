/**
 * Robi's "I'm listening" light on the chat composer: a ring of blue light
 * travelling round the field's edge, a soft glow, and thin ribbons of light
 * flowing along its top and bottom edges like a voice wave. It is drawn
 * once and stays hidden; `.dq-composer.is-listening` shows it and runs it
 * (dr-quack.css), and under reduced motion it holds still.
 */

const SVG_NS = 'http://www.w3.org/2000/svg';
// The strip is two identical tiles wide, so sliding it half its width loops seamlessly.
const TILE = 200;
const HEIGHT = 14;

// Each ribbon's wavelength divides the tile, so it joins up across the seam.
const RIBBONS = [
  { wavelength: 100, amplitude: 4.2, phase: 0, width: 1.4, cls: 'dq-listen-ribbon--a' },
  { wavelength: 200, amplitude: 5.2, phase: 1.7, width: 1, cls: 'dq-listen-ribbon--b' },
  { wavelength: 200 / 3, amplitude: 3, phase: 0.6, width: 0.8, cls: 'dq-listen-ribbon--c' },
];

/** A sine across two tiles as a polyline path, centred on the strip. */
function wavePath({ wavelength, amplitude, phase }) {
  const mid = HEIGHT / 2;
  const points = [];
  for (let x = 0; x <= TILE * 2; x += 2) {
    const y = mid + amplitude * Math.sin((x / wavelength) * Math.PI * 2 + phase);
    points.push(`${x === 0 ? 'M' : 'L'}${x} ${y.toFixed(2)}`);
  }
  return points.join(' ');
}

function ribbonStrip(doc, edge, gradientId) {
  const strip = doc.createElement('span');
  strip.className = `dq-listen-waves dq-listen-waves--${edge}`;
  const svg = doc.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${TILE * 2} ${HEIGHT}`);
  svg.setAttribute('preserveAspectRatio', 'none');
  svg.setAttribute('focusable', 'false');

  const defs = doc.createElementNS(SVG_NS, 'defs');
  const gradient = doc.createElementNS(SVG_NS, 'linearGradient');
  gradient.id = gradientId;
  gradient.setAttribute('x1', '0');
  gradient.setAttribute('x2', '1');
  // Electric blue to cyan to near white and back, twice: one sweep per tile.
  [
    ['0', '#1e6bff'],
    ['0.18', '#4fb3ff'],
    ['0.27', '#e8f6ff'],
    ['0.38', '#4fb3ff'],
    ['0.5', '#1e6bff'],
    ['0.68', '#4fb3ff'],
    ['0.77', '#e8f6ff'],
    ['0.88', '#4fb3ff'],
    ['1', '#1e6bff'],
  ].forEach(([offset, color]) => {
    const stop = doc.createElementNS(SVG_NS, 'stop');
    stop.setAttribute('offset', offset);
    stop.setAttribute('stop-color', color);
    gradient.append(stop);
  });
  defs.append(gradient);
  svg.append(defs);

  RIBBONS.forEach((ribbon) => {
    const path = doc.createElementNS(SVG_NS, 'path');
    path.setAttribute('class', `dq-listen-ribbon ${ribbon.cls}`);
    path.setAttribute('d', wavePath(ribbon));
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', `url(#${gradientId})`);
    path.setAttribute('stroke-width', String(ribbon.width));
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('vector-effect', 'non-scaling-stroke');
    svg.append(path);
  });
  strip.append(svg);
  return strip;
}

let fxCount = 0;

/** The listening light for one composer. Decorative: hidden from assistive tech. */
export function createListenFx(doc = document) {
  fxCount += 1;
  const fx = doc.createElement('span');
  fx.className = 'dq-listen-fx';
  fx.setAttribute('aria-hidden', 'true');

  const glow = doc.createElement('span');
  glow.className = 'dq-listen-glow';
  glow.append(Object.assign(doc.createElement('span'), { className: 'dq-listen-ring' }));
  const ring = Object.assign(doc.createElement('span'), { className: 'dq-listen-ring' });

  fx.append(
    glow,
    ring,
    ribbonStrip(doc, 'top', `dqListenWaveTop${fxCount}`),
    ribbonStrip(doc, 'bottom', `dqListenWaveBottom${fxCount}`)
  );
  return fx;
}
