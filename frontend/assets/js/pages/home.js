// Home page (index.html): keeps the hero background video playing on a loop.
// Plain script (no imports) so it works even if the Supabase CDN is down.
// There is no pause control; if the browser stops the video (tab switch,
// power saving), it is started again.
(function () {
  const video = document.querySelector('.hero-video');
  if (!video) return;

  video.muted = true; // required for autoplay in every browser

  // Respect reduced-motion: keep the poster, drop the video download.
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    video.pause();
    video.querySelectorAll('source').forEach((source) => source.remove());
    video.load();
    return;
  }

  const play = () => { if (video.paused) video.play().catch(() => {}); };

  play();
  video.addEventListener('pause', play);
  video.addEventListener('canplay', play);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) play(); });
})();
