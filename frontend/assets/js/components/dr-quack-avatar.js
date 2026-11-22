// Dr. Quack Custom Inline SVG White Duck Mascot (< 6 KB, strict createElementNS DOM builder).
// Six expressive visual states controlled via data-mood:
//   idle | thinking | working | awaiting_approval | celebrating | alert
const SVG_NS = 'http://www.w3.org/2000/svg';

export const DR_QUACK_MOODS = Object.freeze([
  'idle',
  'thinking',
  'working',
  'awaiting_approval',
  'celebrating',
  'alert',
]);

function el(doc, tag, attrs) {
  const node = doc.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  return node;
}

export function createDuckSvg(size = 24, mood = 'idle', doc = globalThis.document) {
  const safeMood = DR_QUACK_MOODS.includes(mood) ? mood : 'idle';
  const svg = el(doc, 'svg', {
    width: size,
    height: size,
    viewBox: '0 0 36 36',
    class: `quack-duck-svg quack-duck--${safeMood}`,
    'aria-hidden': 'true',
  });
  svg.dataset.mood = safeMood;

  // White duck body + crisp DentaCare teal clinical coat (#0e7c82)
  svg.append(
    el(doc, 'path', {
      d: 'M7 23.5c0-4.8 3.2-7.5 7.5-7.5h7c3.6 0 6.5 2.4 6.5 6 0 4.8-4 8.5-10.5 8.5S7 28 7 23.5z',
      fill: '#ffffff',
      stroke: '#1F3B3D',
      'stroke-width': '1.6',
    }),
    el(doc, 'path', {
      d: 'M10.5 20.5c1.6-2 4.2-3 7.5-3s5.8 1 7.2 3.2c.5 1.8.3 3.8-.5 5.4-1.8 2.4-4.7 3.7-8.2 3.7-3.4 0-6-1.2-7.2-3.5-.3-2 .1-4 1.2-5.8z',
      fill: '#0e7c82',
      stroke: '#1F3B3D',
      'stroke-width': '1.2',
    }),
    // Coat lapels & miniature clinical stethoscope loop
    el(doc, 'path', {
      d: 'M15.2 17.5L18 22.8l2.8-5.3',
      fill: '#ffffff',
      stroke: '#1F3B3D',
      'stroke-width': '1.1',
      'stroke-linejoin': 'round',
    }),
    el(doc, 'path', {
      d: 'M13.5 18.2c0 3.2 2 5 4.5 5s4.5-1.8 4.5-5',
      fill: 'none',
      stroke: '#CBEAF0',
      'stroke-width': '1.2',
      'stroke-linecap': 'round',
    }),
    // Duck head + head mirror band
    el(doc, 'circle', {
      cx: '16.5',
      cy: '11.5',
      r: '6',
      fill: '#ffffff',
      stroke: '#1F3B3D',
      'stroke-width': '1.6',
    }),
    el(doc, 'path', {
      d: 'M11.2 9.2c3-1.2 7.5-1.2 10.6 0',
      fill: 'none',
      stroke: '#1F3B3D',
      'stroke-width': '1.2',
    }),
    el(doc, 'circle', {
      cx: '16.5',
      cy: '6.8',
      r: '2.1',
      fill: '#CBEAF0',
      stroke: '#0e7c82',
      'stroke-width': '1.1',
    }),
    // Golden-orange bill (#f0a23b)
    el(doc, 'path', {
      d: 'M6.8 12.2c0-1.3 2.1-2 4.3-1.3l.5 2.7c-2.2.5-4.8-.1-4.8-1.4z',
      fill: '#f0a23b',
      stroke: '#92400e',
      'stroke-width': '1.1',
    })
  );

  // Expressive eye per mood
  if (safeMood === 'celebrating') {
    svg.append(
      el(doc, 'path', {
        d: 'M13.2 11c.6-1 1.8-1 2.4 0',
        fill: 'none',
        stroke: '#1F3B3D',
        'stroke-width': '1.5',
        'stroke-linecap': 'round',
      })
    );
  } else {
    svg.append(
      el(doc, 'circle', {
        cx: '14.4',
        cy: '10.6',
        r: '1.1',
        fill: '#1F3B3D',
      })
    );
  }

  // Wing + mood-specific props & indicators
  if (safeMood === 'thinking') {
    svg.append(
      el(doc, 'path', {
        d: 'M20 21c2.2-2.6 2.8-5.2 1.2-6.5-1.1-.8-2.4.5-2.8 2.2',
        fill: '#ffffff',
        stroke: '#1F3B3D',
        'stroke-width': '1.3',
        'stroke-linecap': 'round',
      }),
      el(doc, 'circle', { cx: '27.5', cy: '8.5', r: '1.2', fill: '#4FB3BE' }),
      el(doc, 'circle', { cx: '30.8', cy: '5.5', r: '1.8', fill: '#CBEAF0', stroke: '#0e7c82', 'stroke-width': '0.9' })
    );
  } else if (safeMood === 'working' || safeMood === 'awaiting_approval') {
    svg.append(
      el(doc, 'rect', {
        x: '24.5',
        y: '15.5',
        width: '7.5',
        height: '9.5',
        rx: '1.5',
        fill: '#F6FAF9',
        stroke: '#0e7c82',
        'stroke-width': '1.2',
      }),
      el(doc, 'path', {
        d: 'M26.5 18.5h3.5M26.5 21h3.5',
        stroke: safeMood === 'awaiting_approval' ? '#f0a23b' : '#0e7c82',
        'stroke-width': '1.2',
        'stroke-linecap': 'round',
      })
    );
    if (safeMood === 'awaiting_approval') {
      svg.append(el(doc, 'circle', { cx: '31.5', cy: '15.2', r: '2.2', fill: '#f0a23b' }));
    }
  } else if (safeMood === 'celebrating') {
    svg.append(
      el(doc, 'path', {
        d: 'M22 20c3-2.5 5-6 3.5-7.5-1.2-1.1-3.2 1-4.5 3.5',
        fill: '#ffffff',
        stroke: '#1F3B3D',
        'stroke-width': '1.3',
      }),
      el(doc, 'path', {
        d: 'M29.5 4.2l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z',
        fill: '#f0a23b',
      })
    );
  } else if (safeMood === 'alert') {
    svg.append(
      el(doc, 'path', {
        d: 'M12.6 8.5l3.2 1',
        stroke: '#1F3B3D',
        'stroke-width': '1.3',
        'stroke-linecap': 'round',
      }),
      el(doc, 'path', {
        d: 'M28.5 5.5l4.2 7.2h-8.4z',
        fill: '#f0a23b',
        stroke: '#92400e',
        'stroke-width': '1',
      }),
      el(doc, 'circle', { cx: '28.5', cy: '10.9', r: '0.8', fill: '#1F3B3D' })
    );
  } else {
    // idle subtle stethoscope chest-piece / clinic cross on coat
    svg.append(
      el(doc, 'path', {
        d: 'M16.2 26.2h3.6M18 24.4v3.6',
        stroke: '#ffffff',
        'stroke-width': '1.5',
        'stroke-linecap': 'round',
      })
    );
  }

  return svg;
}
