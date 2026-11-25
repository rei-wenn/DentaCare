// Cinematic hero choreography (index.html):
// Beat 1: The tooth mark appears alone at the centre of the dark field, then
//         the DentaCare wordmark slides out of it to the right while the
//         lockup recentres.
// Beat 2: The lockup docks into the top bar while the clinic's own exterior
//         photo opens upward from the bottom edge.
// Beat 3: The tagline settles over the photo as a title card (the sign on the
//         building already names the clinic).
// Beat 4: The 3D molar travels in true perspective from the back of the scene
//         (small and far, out of the clinic entrance) to the front and
//         middle of the screen. The title gives way and the photo dims as it
//         comes forward, so there is one thing to look at.
// Beat 5: The molar glides to its stage beside the hero copy, the photo settles
//         under the veil, and the copy, callout and ledger arrive.
//
// Every beat is a Web Animation, so Skip (button, Escape, or scrolling away)
// can freeze the current frame and ease from there to the settled hero.

const EASE_OUT_EXPO = 'cubic-bezier(0.16, 1, 0.3, 1)';
const EASE_BASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EASE_IN_OUT = 'cubic-bezier(0.65, 0, 0.35, 1)';
// Leaves the centre promptly (clearing the copy's space) and lands softly.
const EASE_DEPART = 'cubic-bezier(0.45, 0, 0.2, 1)';
const MAX_WAIT_FOR_TOOTH = 900;

// Perspective for the tooth's flight: a point at depth z appears at
// PERSPECTIVE / (PERSPECTIVE - z) of its size. BACK_Z reads as roughly a fifth
// of the settled size; FRONT_Z sits just in front of the screen plane.
const PERSPECTIVE = 1200;
const BACK_Z = -5200;

// Where the entrance doors sit in the clinic photo (fractions of the image).
const ENTRANCE = { u: 0.745, v: 0.62 };

// The photo's intro states. Settled is the CSS default: scale(1.06), no clip.
const PHOTO_CLOSED = { clipPath: 'inset(100% 0% 0% 0%)', transform: 'scale(1.16)' };
const PHOTO_OPEN = { clipPath: 'inset(0% 0% 0% 0%)', transform: 'scale(1.1)' };
const PHOTO_SETTLED = { clipPath: 'inset(0% 0% 0% 0%)', transform: 'scale(1.06)' };

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const finished = (anim) => anim?.finished?.catch(() => {}) ?? Promise.resolve();
const atTime = (anim, targetMs) =>
  new Promise((resolve) => {
    if (!anim) {
      resolve();
      return;
    }
    const check = () => {
      const t = Number(anim.currentTime ?? 0);
      if (anim.playState === 'finished' || anim.playState === 'idle' || t >= targetMs) {
        resolve();
        return;
      }
      requestAnimationFrame(check);
    };
    requestAnimationFrame(check);
  });

const depthTransform = (dx, dy, z) => {
  // translate3d offsets are projected by the same factor as the size, so
  // divide them back out to land on the intended screen offset.
  const k = (PERSPECTIVE - z) / PERSPECTIVE;
  return `perspective(${PERSPECTIVE}px) translate3d(${(dx * k).toFixed(1)}px, ${(dy * k).toFixed(1)}px, ${z.toFixed(0)}px)`;
};
const depthForScale = (scale) => PERSPECTIVE - PERSPECTIVE / scale;

/** Screen point of a spot in an object-fit: cover image, or null when cropped away. */
function photoPoint(img, { u, v }) {
  if (!img || !img.naturalWidth) return null;
  const rect = img.getBoundingClientRect();
  const s = Math.max(rect.width / img.naturalWidth, rect.height / img.naturalHeight);
  const cw = img.naturalWidth * s;
  const ch = img.naturalHeight * s;
  const [px = '50%', py = '50%'] = getComputedStyle(img).objectPosition.split(' ');
  const fx = px.endsWith('%') ? parseFloat(px) / 100 : 0.5;
  const fy = py.endsWith('%') ? parseFloat(py) / 100 : 0.5;
  const x = rect.left + (rect.width - cw) * fx + u * cw;
  const y = rect.top + (rect.height - ch) * fy + v * ch;
  const vw = window.innerWidth || 1280;
  const vh = window.innerHeight || 800;
  if (x < vw * 0.08 || x > vw * 0.92 || y < vh * 0.2 || y > vh * 0.9) return null;
  return { x, y };
}

/**
 * @param {{ toothReady?: Promise<object|null> }} options
 */
export function runHomeIntro({ toothReady = Promise.resolve(null) } = {}) {
  const root = document.documentElement;
  const hero = document.getElementById('home');
  const brandIntro = document.getElementById('heroBrandIntro');
  const brandLockup = document.getElementById('heroBrandLockup');
  const monument = document.getElementById('heroMonument');
  const buildingWrap = document.getElementById('heroBuildingWrap');
  const buildingImg = buildingWrap?.querySelector('img');
  const bgVeil = document.getElementById('heroBgVeil');
  const heroCopy = document.getElementById('heroCopy');
  const heroFoot = document.getElementById('heroFoot');
  const toothStage = document.getElementById('toothStage');
  const toothHotspot = document.getElementById('toothHotspot');
  const skipBtn = document.getElementById('heroSkipBtn');
  const replayBtn = document.getElementById('heroReplayBtn');

  if (!hero || !buildingWrap || !toothStage) return;

  if (window.__dcIntroFailsafe) {
    clearTimeout(window.__dcIntroFailsafe);
    window.__dcIntroFailsafe = 0;
  }

  let controller = null;
  toothReady.then((c) => {
    controller = c;
  }).catch(() => {});

  let activeRunId = 0;
  let trackedAnimations = [];

  const track = (anim) => {
    if (anim) trackedAnimations.push(anim);
    return anim;
  };

  const clearTracked = () => {
    for (const anim of trackedAnimations) {
      try {
        anim.cancel();
      } catch {}
    }
    trackedAnimations = [];
  };

  const resetIntroClasses = () => {
    root.classList.remove('is-intro', 'is-intro-header-ready', 'is-intro-tooth-front', 'is-intro-settling');
  };

  const reducedMotion = () => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

  // Skip freezes whatever frame is on screen and eases from it to the settled
  // hero, so nothing jumps however early it is pressed.
  const skipCurrent = () => {
    if (!root.classList.contains('is-intro')) return;
    activeRunId += 1;
    removeSkipListeners();

    const frozen = [
      [buildingWrap, ['transform', 'clipPath'], PHOTO_SETTLED],
      [bgVeil, ['opacity'], { opacity: 1 }],
      [monument, ['opacity', 'transform'], { opacity: 0, transform: 'translate3d(0, -16px, 0)' }],
      [brandIntro, ['opacity'], { opacity: 0 }],
      [toothStage, ['opacity', 'transform'], { opacity: 1, transform: depthTransform(0, 0, 0) }],
      [heroCopy, ['opacity', 'transform'], { opacity: 1, transform: 'translate3d(0, 0, 0)' }],
      [heroFoot, ['opacity', 'transform'], { opacity: 1, transform: 'translate3d(0, 0, 0)' }],
      [toothHotspot, ['opacity', 'transform'], { opacity: 1, transform: 'translate3d(0, 0, 0)' }],
    ]
      .filter(([el]) => el)
      .map(([el, props, to]) => {
        const cs = getComputedStyle(el);
        const from = {};
        for (const prop of props) {
          const value = cs[prop];
          if (value && value !== 'none') from[prop] = value;
        }
        const target = {};
        for (const prop of Object.keys(from)) target[prop] = to[prop];
        return [el, from, target];
      });

    clearTracked();
    root.classList.add('is-intro-header-ready', 'is-intro-settling');

    const settleAnims = frozen
      .filter(([, from]) => Object.keys(from).length)
      .map(([el, from, to]) => el.animate([from, to], { duration: 460, easing: EASE_BASE, fill: 'forwards' }));

    controller?.pulseSpin?.(2.4);
    Promise.all(settleAnims.map(finished)).then(() => {
      settleAnims.forEach((a) => {
        try {
          a.cancel();
        } catch {}
      });
      resetIntroClasses();
    });
  };

  const onKeyDown = (event) => {
    if (event.key === 'Escape') skipCurrent();
  };
  const onScrollAbort = () => {
    if (window.scrollY > 96) skipCurrent();
  };

  function attachSkipListeners() {
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('scroll', onScrollAbort, { passive: true });
  }

  function removeSkipListeners() {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('scroll', onScrollAbort);
  }

  skipBtn?.addEventListener('click', skipCurrent);

  async function playSequence() {
    if (reducedMotion()) {
      resetIntroClasses();
      return;
    }

    const runId = ++activeRunId;
    const aborted = () => runId !== activeRunId;

    clearTracked();
    root.classList.remove('is-intro-header-ready', 'is-intro-tooth-front', 'is-intro-settling');
    root.classList.add('is-intro');
    attachSkipListeners();

    const monumentLine = monument?.querySelector('.hero-monument-line');
    const monumentSub = monument?.querySelector('.hero-monument-sub');
    const brandMark = brandLockup?.querySelector('.hero-brand-mark');
    const brandWord = brandLockup?.querySelector('.hero-brand-word');

    // Hold every layer at its t=0 state so nothing flashes before its beat.
    const hold = (el, frame) => el && track(el.animate([frame, frame], { duration: 1, fill: 'forwards' }));
    hold(buildingWrap, PHOTO_CLOSED);
    hold(bgVeil, { opacity: 0 });
    hold(monument, { opacity: 0 });
    hold(heroCopy, { opacity: 0 });
    hold(heroFoot, { opacity: 0 });
    hold(toothHotspot, { opacity: 0 });
    hold(toothStage, { opacity: 0 });

    // ---------------- BEAT 1: Tooth first, then the wordmark slides out of it ----------------
    if (brandIntro && brandLockup) {
      hold(brandIntro, { opacity: 1 });

      if (brandMark) {
        track(
          brandMark.animate(
            [
              { opacity: 0, transform: 'scale(0.78) rotate(-8deg)' },
              { opacity: 1, transform: 'scale(1) rotate(0deg)' },
            ],
            { duration: 560, easing: EASE_OUT_EXPO, fill: 'forwards' }
          )
        );
      }

      if (brandMark && brandWord) {
        // Everything is in the boxes' own units (%, em), so a late web-font
        // swap cannot throw the choreography off.
        const gap = parseFloat(getComputedStyle(brandLockup).columnGap) || 0;
        const slide = { duration: 940, delay: 520, easing: EASE_BASE, fill: 'both' };

        // While the word is tucked away the lockup sits shifted right by half of
        // (gap + word), which puts the tooth alone at the centre. It eases back
        // as the word comes out, so the finished lockup ends up centred.
        const markHalf = '0.625em'; // half of .hero-brand-mark's 1.25em width
        track(
          brandLockup.animate(
            [
              { opacity: 1, transform: `translate3d(calc(50% - ${markHalf}), 0, 0) scale(1)` },
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
            ],
            slide
          )
        );

        // The word starts fully behind the tooth's right edge and slides out
        // to the right. The clip edge stays pinned to the tooth because the
        // inset moves by exactly the opposite of the translate.
        const wordOut = track(
          brandWord.animate(
            [
              { transform: `translate3d(calc(-100% - ${gap}px), 0, 0)`, clipPath: 'inset(-50% -50% -50% 100%)' },
              { transform: 'translate3d(0, 0, 0)', clipPath: `inset(-50% -50% -50% ${-gap}px)` },
            ],
            slide
          )
        );
        await finished(wordOut);
      } else {
        hold(brandLockup, { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 });
        await wait(560);
      }
      if (aborted()) return;
      await wait(260);
      if (aborted()) return;
    }

    // ---------------- BEAT 2: Lockup docks; the clinic photo opens ----------------
    if (brandIntro && brandLockup) {
      const headerBrand = document.querySelector('.site-header .brand');
      const fromRect = brandLockup.getBoundingClientRect();
      const toRect = headerBrand?.getBoundingClientRect();

      if (toRect && toRect.width > 0 && fromRect.width > 0) {
        const dx = toRect.left + toRect.width / 2 - (fromRect.left + fromRect.width / 2);
        const dy = toRect.top + toRect.height / 2 - (fromRect.top + fromRect.height / 2);
        const scale = Math.max(0.45, Math.min(1, toRect.height / fromRect.height));

        const dockAnim = track(
          brandLockup.animate(
            [
              { transform: 'translate3d(0, 0, 0) scale(1)' },
              { transform: `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0) scale(${scale.toFixed(3)})` },
            ],
            { duration: 760, easing: EASE_BASE, fill: 'forwards' }
          )
        );
        atTime(dockAnim, 460).then(() => {
          if (aborted()) return;
          root.classList.add('is-intro-header-ready');
          track(brandIntro.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: EASE_BASE, fill: 'forwards' }));
        });
      } else {
        root.classList.add('is-intro-header-ready');
        track(brandIntro.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 360, easing: EASE_BASE, fill: 'forwards' }));
      }
    } else {
      root.classList.add('is-intro-header-ready');
    }

    const photoOpen = track(
      buildingWrap.animate([PHOTO_CLOSED, PHOTO_OPEN], { duration: 1500, easing: EASE_OUT_EXPO, fill: 'forwards' })
    );

    // ---------------- BEAT 3: Title card over the photo ----------------
    await atTime(photoOpen, 480);
    if (aborted()) return;

    if (monument) {
      track(monument.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 480, easing: EASE_BASE, fill: 'forwards' }));
      if (monumentLine) {
        track(
          monumentLine.animate(
            [
              { transform: 'translate3d(0, 108%, 0)', opacity: 0 },
              { transform: 'translate3d(0, 0%, 0)', opacity: 1 },
            ],
            { duration: 920, easing: EASE_OUT_EXPO, fill: 'forwards' }
          )
        );
      }
      if (monumentSub) {
        track(
          monumentSub.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 12px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: 720, delay: 220, easing: EASE_OUT_EXPO, fill: 'forwards' }
          )
        );
      }
    }

    await finished(photoOpen);
    if (aborted()) return;
    await Promise.all([wait(380), Promise.race([toothReady.catch(() => null), wait(MAX_WAIT_FOR_TOOTH)])]);
    if (aborted()) return;

    // ---------------- BEAT 4: The molar comes from the back to the front ----------------
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const compact = vw <= 900;

    // The stage's settled berth, measured before any transform is applied to it.
    const home = toothStage.getBoundingClientRect();
    const homeX = home.left + home.width / 2;
    const homeY = home.top + home.height / 2;

    const origin = photoPoint(buildingImg, ENTRANCE) || { x: vw * 0.5, y: vh * 0.6 };
    const front = { x: vw * 0.5, y: vh * (compact ? 0.52 : 0.54) };
    // Large enough to read as "in front". The molar fills about three quarters
    // of its stage's height and less of its width, so the stage may overhang a
    // narrow screen (the hero clips it) while the molar itself stays in view.
    const toothSpan = Math.max(home.height, 1) * 0.75;
    const frontScale = Math.max(1.08, Math.min(compact ? 1.45 : 1.24, (vh * 0.7) / Math.max(home.height, 1), (vw * 0.8) / toothSpan));
    const frontZ = depthForScale(frontScale);

    const backFrame = depthTransform(origin.x - homeX, origin.y - homeY, BACK_Z);
    const frontFrame = depthTransform(front.x - homeX, front.y - homeY, frontZ);

    controller?.pulseSpin?.(5.2);

    const flightDuration = 1500;
    const toothForward = track(
      toothStage.animate(
        [
          { opacity: 0, transform: backFrame },
          { opacity: 1, offset: 0.24 },
          { opacity: 1, transform: frontFrame },
        ],
        { duration: flightDuration, easing: EASE_BASE, fill: 'forwards' }
      )
    );

    // The photo dims a little as the tooth comes forward: a focus pull.
    if (bgVeil) {
      track(bgVeil.animate([{ opacity: 0 }, { opacity: 0.55 }], { duration: flightDuration, easing: EASE_IN_OUT, fill: 'forwards' }));
    }

    // The title gives way before the tooth grows into its space.
    if (monument) {
      track(
        monument.animate(
          [
            { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            { opacity: 0, transform: 'translate3d(0, -16px, 0)' },
          ],
          { duration: 560, delay: 380, easing: EASE_BASE, fill: 'forwards' }
        )
      );
    }

    await finished(toothForward);
    if (aborted()) return;
    await wait(320);
    if (aborted()) return;

    // ---------------- BEAT 5: The molar takes its place; the hero settles ----------------
    root.classList.add('is-intro-settling');
    removeSkipListeners();

    controller?.pulseSpin?.(2.6);

    const settleDuration = 1150;
    const toothHome = track(
      toothStage.animate(
        [
          { opacity: 1, transform: frontFrame },
          { opacity: 1, transform: depthTransform(0, 0, 0) },
        ],
        { duration: settleDuration, easing: EASE_DEPART, fill: 'forwards' }
      )
    );

    const photoSettle = track(
      buildingWrap.animate([PHOTO_OPEN, PHOTO_SETTLED], { duration: settleDuration, easing: EASE_BASE, fill: 'forwards' })
    );

    const veilIn = bgVeil
      ? track(bgVeil.animate([{ opacity: 0.55 }, { opacity: 1 }], { duration: 900, easing: EASE_BASE, fill: 'forwards' }))
      : null;

    const rise = (el, distance, delay, duration) =>
      el
        ? track(
            el.animate(
              [
                { opacity: 0, transform: `translate3d(0, ${distance}px, 0)` },
                { opacity: 1, transform: 'translate3d(0, 0, 0)' },
              ],
              { duration, delay, easing: EASE_OUT_EXPO, fill: 'forwards' }
            )
          )
        : null;

    const copyIn = rise(heroCopy, 28, 380, 860);
    const hotspotIn = rise(toothHotspot, 12, 640, 700);
    const footIn = rise(heroFoot, 20, 480, 820);

    await Promise.all([toothHome, photoSettle, veilIn, copyIn, hotspotIn, footIn].map(finished));
    if (aborted()) return;

    // Release the fill-forwards animations so CSS and the responsive layout own the rest state.
    resetIntroClasses();
    clearTracked();
  }

  replayBtn?.addEventListener('click', () => {
    if (reducedMotion()) return;
    if (window.scrollY > 12) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
    playSequence().catch(resetIntroClasses);
  });

  if (root.classList.contains('is-intro')) {
    if (window.scrollY > 96) {
      resetIntroClasses();
      return;
    }
    playSequence().catch(resetIntroClasses);
  }
}
