// demo_stats in the browser (TASK-0789 demo 5): the page already holds the dashboard rendered by the generator;
// this only switches the metric / the period (same render() as the generator) and shows the value of the day
// under the pointer, or the one chosen with the arrow keys when the plot has the focus. The plot is one target:
// 14 bars on a phone are narrower than 24 px. Data: the JSON in <script type="application/json" data-stats-for>.
import { render } from './stats-render.js';

for (const data of document.querySelectorAll('script[type="application/json"][data-stats-for]')) {
  const cfg = JSON.parse(data.textContent);
  const lang = document.documentElement.lang === 'de' ? 'de' : 'uk';
  const id = data.dataset.statsFor;
  let root = document.getElementById(id);
  if (!root) continue;

  const wire = () => {
    root.addEventListener('click', (e) => {
      const opt = e.target.closest('.stats-demo__opt');
      if (!opt) return;
      const key = opt.dataset.metric ? 'metric' : 'period';
      const view = { metric: opt.dataset.metric ?? root.dataset.metric, period: opt.dataset.period ?? root.dataset.period };
      const pressed = () => root.querySelector(`.stats-demo__opt[data-${key}="${view[key]}"]`);
      const swap = () => {
        const next = document.createRange().createContextualFragment(render(cfg, lang, view, id)).firstElementChild;
        root.replaceWith(next);
        root = next;
        wire();
      };
      // TASK-0904: on a page that offers window.viewFollow (our site) the pressed option stays under the finger and the view follows the chart
      const follow = window.viewFollow;
      if (follow) follow(() => root.querySelector('.stats-demo__plot'), { anchor: pressed, change: swap, focus: false });
      else swap();
      pressed()?.focus({ preventScroll: !!follow });
    });

    const cols = root.querySelector('.stats-demo__cols');
    const items = [...cols.children];
    const tip = root.querySelector('.stats-demo__tip');
    let current = -1;
    const pick = (i) => {
      if (current >= 0) items[current].classList.remove('is-active');
      current = i;
      cols.classList.toggle('has-active', i >= 0);
      if (i < 0) { tip.textContent = ''; return; }
      items[i].classList.add('is-active');
      tip.textContent = items[i].dataset.tip;
    };
    const at = (x) => {
      const box = cols.getBoundingClientRect();
      return Math.min(items.length - 1, Math.max(0, Math.floor(((x - box.left) / box.width) * items.length)));
    };
    cols.addEventListener('pointermove', (e) => pick(at(e.clientX)));
    cols.addEventListener('pointerdown', (e) => pick(at(e.clientX)));
    cols.addEventListener('pointerleave', () => { if (document.activeElement !== cols) pick(-1); });
    cols.addEventListener('focus', () => { if (current < 0) pick(items.length - 1); });
    cols.addEventListener('blur', () => pick(-1));
    cols.addEventListener('keydown', (e) => {
      const move = { ArrowLeft: -1, ArrowRight: 1, Home: -items.length, End: items.length }[e.key];
      if (move === undefined) return;
      e.preventDefault();
      pick(Math.min(items.length - 1, Math.max(0, (current < 0 ? items.length - 1 : current) + move)));
    });
  };
  wire();
}
