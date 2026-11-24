// Homepage intro: a porcelain tooth draws itself on a full spruce field, takes
// its gold kintsugi vein and a clean shine, then the field folds down into the
// hero's arch niche while the tooth flies to the exact spot where the 3D molar
// stands. The molar takes over with a turn of spin.
//
// The first act is pure CSS, started by a tiny inline script in index.html's
// <head> (html.is-intro), so it plays from the first paint. This module times
// the hand-off. It plays once per browser session, never under reduced motion
// or when the page opens on an anchor. Any click, key, wheel or touch skips it.
// Add ?intro to the URL to see it again.

const FIRST_ACT = 3300; // ms of the CSS first act before the hand-off begins
const MAX_WAIT_FOR_TOOTH = 1600; // extra ms the intro will wait for the 3D tooth
const FLIGHT = 1150;
const SETTLE = 520;
const FLIGHT_EASE = 'cubic-bezier(0.76, 0, 0.24, 1)';
const OUT_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const finished = (animation) => animation.finished.catch(() => {});

/**
 * @param {{ toothReady?: Promise<object|null> }} options
 *   toothReady resolves to the hero-tooth controller (or null without WebGL).
 */
export function runHomeIntro({ toothReady = Promise.resolve(null) } = {}) {
  const root = document.documentElement;
  const intro = document.getElementById('siteIntro');
  if (!root.classList.contains('is-intro') || !intro) {
    intro?.remove();
    return;
  }

  const field = intro.querySelector('.intro-field');
  const tooth = intro.querySelector('.intro-tooth');
  const stage = document.getElementById('toothStage');
  let leaving = false;
  let controller = null;
  toothReady.then((c) => (controller = c)).catch(() => {});

  const cleanup = () => {
    removeSkipListeners();
    root.classList.remove('is-intro', 'is-intro-leaving');
    intro.remove();
  };

  // ---------- Skip ----------
  const skip = () => {
    if (leaving) return;
    leaving = true;
    root.classList.add('is-intro-leaving');
    intro.getAnimations({ subtree: true }).forEach((a) => a.pause());
    finished(intro.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 380, easing: OUT_EASE, fill: 'forwards' })).then(cleanup);
  };
  const skipEvents = ['pointerdown', 'keydown', 'wheel', 'touchstart'];
  const onSkip = (event) => {
    // Let modifier-only presses (a screenshot shortcut, say) through.
    if (event.type === 'keydown' && ['Shift', 'Control', 'Alt', 'Meta'].includes(event.key)) return;
    skip();
  };
  skipEvents.forEach((type) => window.addEventListener(type, onSkip, { passive: true }));
  function removeSkipListeners() {
    skipEvents.forEach((type) => window.removeEventListener(type, onSkip));
  }

  // A restored scroll position means the visitor is mid page: get out of the way.
  if (window.scrollY > 40) {
    skip();
    return;
  }

  // ---------- Act two: the hand-off ----------
  const begin = async () => {
    // Time the hand-off on the first act's own clock: CSS starts at first
    // paint (late on a slow load) and stands still in a background tab, so a
    // timer animation on the same document timeline waits exactly as long.
    const line = intro.querySelector('.intro-tooth-line');
    const elapsed = Number(line?.getAnimations?.()[0]?.currentTime) || 0;
    await finished(intro.animate({ opacity: [1, 1] }, { duration: Math.max(0, FIRST_ACT - elapsed) }));
    if (leaving) return;
    // Give the 3D tooth a moment longer if it is still building.
    await Promise.race([toothReady.catch(() => null), wait(MAX_WAIT_FOR_TOOTH)]);
    if (leaving) return;
    leaving = true;
    removeSkipListeners();
    root.classList.add('is-intro-leaving');

    const target = measureTarget();
    if (target) await flyIntoNiche(target);
    else await liftAway();
    cleanup();
  };

  // Where the niche and the molar are on screen, or null when the niche is
  // hidden (no WebGL) or too far down the page to fly into (small screens).
  function measureTarget() {
    if (!stage || stage.classList.contains('is-failed')) return null;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const niche = stage.getBoundingClientRect();
    if (!niche.width || niche.top > vh * 0.62) return null;

    let spot = controller?.getToothRect?.();
    if (!spot || !(spot.height > 0)) {
      // Before the molar is ready: its usual place in the niche.
      spot = { x: niche.left + niche.width / 2, y: niche.top + niche.height * 0.43, height: niche.height * 0.5 };
    }
    if (spot.y > vh * 0.9) return null;
    return { niche, spot, vw, vh };
  }

  async function flyIntoNiche({ niche, spot, vw, vh }) {
    intro.classList.add('is-landing');

    // The field contracts to the niche: an arch with a round head, square foot.
    const r = niche.width / 2;
    const inset = (t, rgt, b, l, round) => `inset(${t}px ${rgt}px ${b}px ${l}px round ${round})`;
    const fold = field.animate(
      [
        { clipPath: inset(0, 0, 0, 0, '0px 0px 0px 0px') },
        {
          clipPath: inset(
            Math.max(0, niche.top),
            Math.max(0, vw - niche.right),
            Math.max(0, vh - niche.bottom),
            Math.max(0, niche.left),
            `${r}px ${r}px 0px 0px`
          ),
        },
      ],
      { duration: FLIGHT, easing: FLIGHT_EASE, fill: 'forwards' }
    );

    // The tooth flies along a shallow arc and lands front on in the molar's place.
    const from = tooth.getBoundingClientRect();
    const scale = spot.height / from.height;
    const dx = spot.x - (from.left + from.width / 2);
    const dy = spot.y - (from.top + from.height / 2);
    const flight = tooth.animate(
      [
        { transform: 'translate(0, 0) scale(1) rotate(0deg)' },
        { transform: `translate(${dx * 0.42}px, ${dy * 0.42 - 36}px) scale(${1 + (scale - 1) * 0.45}) rotate(-7deg)`, offset: 0.45 },
        { transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(0deg)` },
      ],
      { duration: FLIGHT, easing: FLIGHT_EASE, fill: 'forwards' }
    );

    await Promise.all([finished(fold), finished(flight)]);

    // Hand over to the molar: the field and flat tooth dissolve into the niche
    // beneath them, which is the same spruce, as the molar starts to turn.
    const live = controller && stage.classList.contains('is-ready');
    if (live) controller.playEntrance?.();
    const fadeTooth = tooth.animate([{ opacity: 1 }, { opacity: 0 }], { duration: live ? SETTLE : SETTLE + 200, easing: OUT_EASE, fill: 'forwards' });
    const fadeField = field.animate([{ opacity: 1 }, { opacity: 0 }], { duration: SETTLE + 120, easing: OUT_EASE, fill: 'forwards' });
    await Promise.all([finished(fadeTooth), finished(fadeField)]);
    // Wherever the intro wasn't the one to start it, keep the molar turning.
    if (!live) controller?.playEntrance?.();
  }

  // No niche to land in: the tooth rises and fades as the field lifts away.
  async function liftAway() {
    intro.classList.add('is-landing');
    const lift = field.animate([{ clipPath: 'inset(0 0 0 0)' }, { clipPath: 'inset(0 0 100% 0)' }], {
      duration: 900,
      easing: FLIGHT_EASE,
      fill: 'forwards',
    });
    const rise = tooth.animate(
      [
        { transform: 'none', opacity: 1 },
        { transform: 'translateY(-18vh) scale(0.55)', opacity: 0 },
      ],
      { duration: 760, easing: FLIGHT_EASE, fill: 'forwards' }
    );
    controller?.playEntrance?.();
    await Promise.all([finished(lift), finished(rise)]);
  }

  begin().catch(cleanup);
}
