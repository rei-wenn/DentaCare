// Scroll-linked step path ([data-scroll-path] on an <ol> of .path-step items,
// each holding one .path-node). A reading line sits at 72% of the viewport:
// every node it has passed is lit, and the connector after each node fills in
// teal in step with the scroll, both ways. The path reads as the route ahead.
//
// Viewport-gated (IntersectionObserver), one rAF per scroll frame, and it
// writes only a class and a --seg custom property per step. Under reduced
// motion every node is lit and no connector fills, so the list stays a
// plain, readable sequence.

const READING_LINE = 0.72;

export function wireScrollPath(root = document) {
  const paths = [...root.querySelectorAll('[data-scroll-path]')];
  if (!paths.length) return;

  const reducedQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  const active = new Set();
  let queued = false;

  const update = () => {
    queued = false;
    const reduced = Boolean(reducedQuery?.matches);
    const line = (window.innerHeight || 900) * READING_LINE;

    for (const path of active) {
      const steps = [...path.querySelectorAll(':scope > .path-step')];
      const nodes = steps.map((step) => step.querySelector('.path-node')?.getBoundingClientRect());

      steps.forEach((step, i) => {
        const node = nodes[i];
        if (!node) return;
        step.classList.toggle('is-lit', reduced || node.top + node.height / 2 <= line);

        const next = nodes[i + 1];
        if (!next) return;
        let seg = 0;
        if (!reduced) {
          const span = Math.max(1, next.top - node.bottom);
          seg = Math.min(1, Math.max(0, (line - node.bottom) / span));
        }
        step.style.setProperty('--seg', seg.toFixed(3));
      });
    }
  };

  const schedule = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(update);
  };

  if (typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) active.add(entry.target);
          else active.delete(entry.target);
        }
        schedule();
      },
      { rootMargin: '160px 0px' }
    );
    paths.forEach((p) => io.observe(p));
  } else {
    paths.forEach((p) => active.add(p));
  }

  window.addEventListener('scroll', schedule, { passive: true });
  window.addEventListener('resize', schedule, { passive: true });
  reducedQuery?.addEventListener?.('change', schedule);
  schedule();
}

wireScrollPath();
