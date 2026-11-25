// Cinematic hero choreography (index.html):
// Beat 1: Centered DentaCare brand lockup reveals letter-by-letter on the dark spruce sky.
// Beat 2: Brand lockup docks into the top navbar as the cutout clinic building emerges
//         upward from the bottom of the screen.
// Beat 3: Oversized "DentaCare Clinic" display typography reveals above the building.
// Beat 4: Existing WebGL 3D rotating porcelain molar emerges from behind the building
//         (occluded by z-index until it clears the curved roofline) and floats toward
//         the right side.
// Beat 5: Building expands and veils into the permanent hero background while the 3D
//         molar animates back into its right-side stage beside the hero copy and ledger.

const EASE_OUT_EXPO = 'cubic-bezier(0.16, 1, 0.3, 1)';
const EASE_BASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const EASE_ARC = 'cubic-bezier(0.32, 0.04, 0.2, 1)';
const MAX_WAIT_FOR_TOOTH = 900;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const finished = (anim) => anim?.finished?.catch(() => {}) ?? Promise.resolve();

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
  const bgVeil = document.getElementById('heroBgVeil');
  const heroCopy = document.getElementById('heroCopy');
  const heroFoot = document.getElementById('heroFoot');
  const toothStage = document.getElementById('toothStage');
  const toothHotspot = document.getElementById('toothHotspot');
  const skipBtn = document.getElementById('heroSkipBtn');
  const replayBtn = document.getElementById('heroReplayBtn');

  if (!hero || !buildingWrap || !toothStage) return;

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

  // Skip cleanly cross-transitions into the settled hero state without abrupt jumps.
  const skipCurrent = () => {
    if (!root.classList.contains('is-intro')) return;
    activeRunId += 1;
    removeSkipListeners();
    root.classList.add('is-intro-header-ready', 'is-intro-tooth-front', 'is-intro-settling');
    clearTracked();

    const settleAnims = [
      buildingWrap.animate(
        [{ transform: 'translate3d(0, 6%, 0) scale(1.03)' }, { transform: 'translate3d(0, 2%, 0) scale(1.06)' }],
        { duration: 420, easing: EASE_BASE, fill: 'forwards' }
      ),
      bgVeil?.animate([{ opacity: 0.35 }, { opacity: 1 }], { duration: 420, easing: EASE_BASE, fill: 'forwards' }),
      heroCopy?.animate(
        [
          { opacity: 0, transform: 'translate3d(0, 14px, 0)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
        ],
        { duration: 420, easing: EASE_BASE, fill: 'forwards' }
      ),
      heroFoot?.animate(
        [
          { opacity: 0, transform: 'translate3d(0, 12px, 0)' },
          { opacity: 1, transform: 'translate3d(0, 0, 0)' },
        ],
        { duration: 420, easing: EASE_BASE, fill: 'forwards' }
      ),
      toothHotspot?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 420, easing: EASE_BASE, fill: 'forwards' }),
    ].filter(Boolean);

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
    const brandLetters = [...(brandLockup?.querySelectorAll('.hero-brand-word span') || [])];

    // Establish deterministic t=0 keyframes via WAAPI so nothing flashes before its beat.
    track(
      buildingWrap.animate(
        [{ transform: 'translate3d(0, 104%, 0) scale(1.02)' }, { transform: 'translate3d(0, 104%, 0) scale(1.02)' }],
        { duration: 1, fill: 'forwards' }
      )
    );
    if (bgVeil) {
      track(bgVeil.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: 'forwards' }));
    }
    if (monument) {
      track(monument.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: 'forwards' }));
    }
    if (heroCopy) {
      track(heroCopy.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: 'forwards' }));
    }
    if (heroFoot) {
      track(heroFoot.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: 'forwards' }));
    }
    if (toothHotspot) {
      track(toothHotspot.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: 'forwards' }));
    }
    track(toothStage.animate([{ opacity: 0 }, { opacity: 0 }], { duration: 1, fill: 'forwards' }));

    // ---------------- BEAT 1: Centered Brand Lockup Reveal ----------------
    if (brandIntro && brandLockup) {
      track(brandIntro.animate([{ opacity: 1 }, { opacity: 1 }], { duration: 1, fill: 'forwards' }));
      track(
        brandLockup.animate(
          [{ transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 }, { transform: 'translate3d(0, 0, 0) scale(1)', opacity: 1 }],
          { duration: 1, fill: 'forwards' }
        )
      );
      if (brandMark) {
        track(
          brandMark.animate(
            [
              { opacity: 0, transform: 'scale(0.78) rotate(-8deg)' },
              { opacity: 1, transform: 'scale(1) rotate(0deg)' },
            ],
            { duration: 540, easing: EASE_OUT_EXPO, fill: 'forwards' }
          )
        );
      }
      const letterAnims = brandLetters.map((span, idx) =>
        track(
          span.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 14px, 0)', filter: 'blur(6px)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)', filter: 'blur(0px)' },
            ],
            { duration: 520, delay: 90 + idx * 38, easing: EASE_OUT_EXPO, fill: 'forwards' }
          )
        )
      );
      await Promise.all(letterAnims.map(finished));
      if (aborted()) return;
      await wait(140);
      if (aborted()) return;
    }

    // ---------------- BEAT 2: Brand Docks to Navbar + Building Emerges Upward ----------------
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
        wait(460).then(() => {
          if (aborted()) return;
          root.classList.add('is-intro-header-ready');
          track(brandIntro.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 320, easing: EASE_BASE, fill: 'forwards' }));
        });
        void dockAnim;
      } else {
        root.classList.add('is-intro-header-ready');
        track(brandIntro.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 360, easing: EASE_BASE, fill: 'forwards' }));
      }
    } else {
      root.classList.add('is-intro-header-ready');
    }

    // Building rises majestically upward from below the bottom of the screen
    const buildingRise = track(
      buildingWrap.animate(
        [
          { transform: 'translate3d(0, 104%, 0) scale(1.02)' },
          { transform: 'translate3d(0, 21%, 0) scale(1)' },
        ],
        { duration: 1420, easing: EASE_OUT_EXPO, fill: 'forwards' }
      )
    );

    // ---------------- BEAT 3: Clinic Name Reveals Above the Building ----------------
    await wait(640);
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

    await finished(buildingRise);
    if (aborted()) return;
    await wait(320);
    if (aborted()) return;

    // ---------------- BEAT 4: 3D Rotating Tooth Emerges Behind Building -> Floats Right ----------------
    await Promise.race([toothReady.catch(() => null), wait(MAX_WAIT_FOR_TOOTH)]);
    if (aborted()) return;

    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const compact = vw <= 900;

    // Measure #toothStage's natural settled right-side berth (before applying spatial transform)
    const settledRect = toothStage.getBoundingClientRect();
    const settledCx = settledRect.left + settledRect.width / 2;
    const settledCy = settledRect.top + settledRect.height / 2;

    // Start hidden behind the solid lower-center of the building (z-index 3 < building z-index 4)
    const startDx = vw * 0.51 - settledCx;
    const startDy = vh * 0.74 - settledCy;

    // Crest right above the building's central curved saddle so emergence from behind is unmistakable
    const crestDx = vw * (compact ? 0.52 : 0.56) - settledCx;
    const crestDy = vh * (compact ? 0.34 : 0.28) - settledCy;

    // Showcase float toward the right side of the viewport
    const floatDx = vw * (compact ? 0.66 : 0.81) - settledCx;
    const floatDy = vh * (compact ? 0.39 : 0.34) - settledCy;

    const toothFlightDuration = 1580;
    controller?.pulseSpin?.(4.6);

    const toothEmerge = track(
      toothStage.animate(
        [
          { opacity: 1, transform: `translate3d(${startDx.toFixed(1)}px, ${startDy.toFixed(1)}px, 0) scale(0.52)` },
          {
            opacity: 1,
            transform: `translate3d(${crestDx.toFixed(1)}px, ${crestDy.toFixed(1)}px, 0) scale(0.88)`,
            offset: 0.46,
          },
          {
            opacity: 1,
            transform: `translate3d(${floatDx.toFixed(1)}px, ${floatDy.toFixed(1)}px, 0) scale(1.12)`,
          },
        ],
        { duration: toothFlightDuration, easing: EASE_ARC, fill: 'forwards' }
      )
    );

    // Promote tooth z-index in front of the building right as it clears the curved roofline
    wait(Math.round(toothFlightDuration * 0.46)).then(() => {
      if (aborted()) return;
      root.classList.add('is-intro-tooth-front');
    });

    await finished(toothEmerge);
    if (aborted()) return;
    await wait(220);
    if (aborted()) return;

    // ---------------- BEAT 5: Building Becomes Background & Tooth Animates Back to Right Side ----------------
    root.classList.add('is-intro-settling');
    removeSkipListeners();

    controller?.pulseSpin?.(2.6);

    const buildingSettle = track(
      buildingWrap.animate(
        [
          { transform: 'translate3d(0, 21%, 0) scale(1)' },
          { transform: 'translate3d(0, 2%, 0) scale(1.06)' },
        ],
        { duration: 1180, easing: EASE_BASE, fill: 'forwards' }
      )
    );

    const veilIn = bgVeil
      ? track(bgVeil.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1080, easing: EASE_BASE, fill: 'forwards' }))
      : null;

    const monumentOut = monument
      ? track(
          monument.animate(
            [
              { opacity: 1, transform: 'translate3d(0, 0, 0) scale(1)' },
              { opacity: 0, transform: 'translate3d(0, -28px, 0) scale(1.03)' },
            ],
            { duration: 680, easing: EASE_BASE, fill: 'forwards' }
          )
        )
      : null;

    const toothDock = track(
      toothStage.animate(
        [
          { opacity: 1, transform: `translate3d(${floatDx.toFixed(1)}px, ${floatDy.toFixed(1)}px, 0) scale(1.12)` },
          { opacity: 1, transform: 'translate3d(0px, 0px, 0) scale(1)' },
        ],
        { duration: 1180, easing: EASE_BASE, fill: 'forwards' }
      )
    );

    const copyIn = heroCopy
      ? track(
          heroCopy.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 28px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: 860, delay: 180, easing: EASE_OUT_EXPO, fill: 'forwards' }
          )
        )
      : null;

    const hotspotIn = toothHotspot
      ? track(
          toothHotspot.animate(
            [
              { opacity: 0, transform: 'translate3d(16px, 12px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: 760, delay: 340, easing: EASE_OUT_EXPO, fill: 'forwards' }
          )
        )
      : null;

    const footIn = heroFoot
      ? track(
          heroFoot.animate(
            [
              { opacity: 0, transform: 'translate3d(0, 20px, 0)' },
              { opacity: 1, transform: 'translate3d(0, 0, 0)' },
            ],
            { duration: 820, delay: 380, easing: EASE_OUT_EXPO, fill: 'forwards' }
          )
        )
      : null;

    await Promise.all([buildingSettle, veilIn, monumentOut, toothDock, copyIn, hotspotIn, footIn].map(finished));
    if (aborted()) return;

    // Release WAAPI fill-forwards animations cleanly so native CSS & responsive layout govern rest state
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
