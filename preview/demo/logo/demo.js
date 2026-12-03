// logo_demo in the browser (TASK-0789 demo 6): the form under .logo-demo turns the typed name into a logo and
// plays it with the Logo Creator player. Nothing leaves the browser. GSAP is loaded once, when the demo comes
// near the screen. With prefers-reduced-motion the player shows the finished logo and «Ще раз» is off.
import { buildLogo, cleanWord, specFor } from './word-logo.js';
import { createLogoAnimation } from './player.js';

const GSAP = new URL('../../3d/scene-3d/vendor/gsap/gsap.min.js', import.meta.url).href;
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
let gsapLoading = null;
const loadGsap = () => {
  if (globalThis.gsap) return Promise.resolve(globalThis.gsap);
  gsapLoading ??= new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = GSAP;
    s.onload = () => ok(globalThis.gsap);
    s.onerror = () => fail(new Error('logo demo: GSAP did not load'));
    document.head.appendChild(s);
  });
  return gsapLoading;
};

for (const root of document.querySelectorAll('.logo-demo')) {
  const form = root.querySelector('form');
  const input = form.querySelector('input[name="word"]');
  const svg = root.querySelector('.logo-demo__svg');
  const replay = root.querySelector('[data-logo-replay]');
  const note = root.querySelector('.logo-demo__note');
  const fallback = root.dataset.fallback || 'Ранок';
  let player = null;

  const draw = async () => {
    const gsap = await loadGsap();
    await document.fonts?.ready;
    const word = cleanWord(input.value, fallback);
    player?.destroy();
    const layout = buildLogo(svg, word);
    const preset = form.querySelector('input[name="preset"]:checked')?.value ?? 'rise';
    player = createLogoAnimation(svg, specFor(layout, preset), { gsap, trigger: 'load' });
    svg.setAttribute('aria-label', word);
  };

  if (reduced) {
    replay.disabled = true;
    note.hidden = false;
  }
  // TASK-0904: on a page that offers window.viewFollow (our site) the view follows the drawn logo when it is off screen
  const stage = svg.closest('.logo-demo__stage') ?? svg;
  const show = () => window.viewFollow?.(stage, { focus: false });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    show();
    draw().catch((err) => console.warn(err));
  });
  for (const radio of form.querySelectorAll('input[name="preset"]')) {
    radio.addEventListener('change', () => {
      show();
      draw().catch((err) => console.warn(err));
    });
  }
  replay.addEventListener('click', () => player?.replay());

  const io = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    draw().catch((err) => console.warn(err));
  }, { rootMargin: '200px 0px' });
  io.observe(root);
}
