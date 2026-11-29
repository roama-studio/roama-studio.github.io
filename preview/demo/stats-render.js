// demo_stats engine (TASK-0789 demo 5): an analytics dashboard drawn from counts only (no names, no contacts).
// The same module renders the static HTML in the site generator (Node) and re-renders in the browser when the
// visitor switches the metric or the period, so the page reads complete without JavaScript.
// No brand text here: every number and choice name comes from instances/<id>/config.json.

export const T = {
  uk: {
    sample: 'Числа вигадані, щоб показати, як виглядає панель. Імен і контактів у ній немає.',
    metric: 'Що показати', period: 'Період',
    metrics: { leads: 'Заявки', orders: 'Замовлення' },
    periods: { 7: '7 днів', 14: '14 днів' },
    tiles: { leads: 'Заявки', orders: 'Замовлення', top: 'Найчастіше обирають', best: 'Найактивніший день' },
    perDay: (m) => `${m} за днями`,
    choices: 'Що обирали у формі',
    table: 'Таблиця даних',
    day: 'День', week: 'тиждень',
    days: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'],
    daysLong: ['понеділок', 'вівторок', 'середа', 'четвер', 'пʼятниця', 'субота', 'неділя'],
    count: (n) => `${n}`,
    of: (n, total) => `${n} з ${total}`,
    chartLabel: (m, p) => `${m} за днями, ${p}`,
    choicesLabel: 'Що обирали у формі, кількість',
    keys: 'Стрілки вліво й вправо показують число дня',
    tag: 'Приклад даних, числа вигадані',
  },
  de: {
    sample: 'Die Zahlen sind erfunden und zeigen, wie das Dashboard aussieht. Namen und Kontakte enthält es nicht.',
    metric: 'Anzeigen', period: 'Zeitraum',
    metrics: { leads: 'Anfragen', orders: 'Bestellungen' },
    periods: { 7: '7 Tage', 14: '14 Tage' },
    tiles: { leads: 'Anfragen', orders: 'Bestellungen', top: 'Am häufigsten gewählt', best: 'Stärkster Tag' },
    perDay: (m) => `${m} pro Tag`,
    choices: 'Was im Formular gewählt wurde',
    table: 'Datentabelle',
    day: 'Tag', week: 'Woche',
    days: ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'],
    daysLong: ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'],
    count: (n) => `${n}`,
    of: (n, total) => `${n} von ${total}`,
    chartLabel: (m, p) => `${m} pro Tag, ${p}`,
    choicesLabel: 'Was im Formular gewählt wurde, Anzahl',
    keys: 'Pfeiltasten links und rechts zeigen die Zahl des Tages',
    tag: 'Beispieldaten, Zahlen erfunden',
  },
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const METRICS = ['leads', 'orders'];
const PERIODS = [7, 14];

/** Check an instance: only counts, the right shape. Throws with the reason. */
export function checkConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') throw new Error('config: not an object');
  if (typeof cfg.sample !== 'boolean') throw new Error('config: sample must be true or false');
  if (!Array.isArray(cfg.days) || cfg.days.length < 7) throw new Error('config: days needs at least 7 entries');
  for (const d of cfg.days) {
    for (const k of ['week', 'day', ...METRICS]) {
      if (!Number.isInteger(d[k]) || d[k] < 0) throw new Error(`config: days.${k} must be a whole number >= 0`);
    }
    if (d.day < 1 || d.day > 7) throw new Error('config: days.day is 1..7 (Monday..Sunday)');
    const extra = Object.keys(d).filter((k) => !['week', 'day', ...METRICS].includes(k));
    if (extra.length) throw new Error(`config: days carry only counts, not ${extra.join(', ')}`);
  }
  if (!Array.isArray(cfg.choices) || !cfg.choices.length || cfg.choices.length > 8) throw new Error('config: choices needs 1..8 entries');
  for (const c of cfg.choices) {
    if (!Number.isInteger(c.count) || c.count < 0) throw new Error('config: choices.count must be a whole number >= 0');
    for (const lang of Object.keys(T)) {
      if (typeof c[lang] !== 'string' || !c[lang].trim() || c[lang].length > 40) throw new Error(`config: choices.${lang} is a name up to 40 characters`);
    }
  }
  return cfg;
}

/** The numbers of one view: the last `period` days of `metric`. Pure, for tests and both renderers. */
export function model(cfg, { metric = 'leads', period = 14 } = {}) {
  if (!METRICS.includes(metric)) metric = 'leads';
  if (!PERIODS.includes(Number(period))) period = 14;
  period = Number(period);
  const days = cfg.days.slice(-period);
  const sum = (k) => days.reduce((n, d) => n + d[k], 0);
  const values = days.map((d) => d[metric]);
  const max = Math.max(1, ...values);
  const total = cfg.choices.reduce((n, c) => n + c.count, 0);
  const choices = [...cfg.choices].sort((a, b) => b.count - a.count);
  // the weekday with the most of `metric` (summed over the weeks shown); ties keep the earlier day
  const byDay = Array.from({ length: 7 }, (_, i) => days.filter((d) => d.day === i + 1).reduce((n, d) => n + d[metric], 0));
  const best = byDay.indexOf(Math.max(...byDay));
  return { metric, period, days, values, max, leads: sum('leads'), orders: sum('orders'), choices, total, best };
}

function tick(max) {
  // a round gridline value near the top: 1, 2, 5, 10, 20...
  const steps = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000];
  return steps.filter((s) => s <= max).at(-1) ?? 1;
}

/** The whole dashboard as HTML (one root element). `id` keeps ids unique when two are on one page. */
export function render(cfg, lang = 'uk', view = {}, id = 'stats') {
  const t = T[lang] ?? T.uk;
  const m = model(cfg, view);
  const mName = t.metrics[m.metric];
  const pName = t.periods[m.period];
  const top = m.choices[0];
  const grid = tick(m.max);
  // a sample dataset says so inside every chart too, not only above the dashboard
  const tag = cfg.sample ? `<p class="stats-demo__tag">${esc(t.tag)}</p>` : '';
  const seg = (name, key, options, current) => `<div class="stats-demo__seg" role="group" aria-label="${esc(name)}">${
    options.map(([v, label]) => `<button type="button" class="stats-demo__opt" data-${key}="${v}" aria-pressed="${String(v) === String(current)}">${esc(label)}</button>`).join('')}</div>`;
  const tile = (label, value, sub = '') => `<div class="stats-demo__tile"><p class="stats-demo__tile-label">${esc(label)}</p><p class="stats-demo__tile-value">${esc(value)}</p>${sub ? `<p class="stats-demo__tile-sub">${esc(sub)}</p>` : ''}</div>`;
  const dayName = (d) => `${t.days[d.day - 1]}`;
  const dayLong = (d) => `${t.daysLong[d.day - 1]}, ${t.week} ${d.week}`;
  const bars = m.days.map((d, i) => {
    const v = m.values[i];
    const label = `${dayLong(d)}: ${v}`;
    // one bar = one list item read by screen readers; the plot as a whole is the one pointer / keyboard target
    // (14 bars on a 320 px phone are narrower than 24 px, so they are not separate buttons)
    return `<li class="stats-demo__col" data-tip="${esc(label)}"><span class="stats-demo__bar" style="--v:${(v / m.max).toFixed(4)}"><span class="stats-demo__bar-fill"></span></span><span class="stats-demo__day" aria-hidden="true">${esc(dayName(d))}</span><span class="roama-visually-hidden">${esc(label)}</span></li>`;
  }).join('');
  const rows = m.choices.map((c) => `<li class="stats-demo__row"><span class="stats-demo__row-name">${esc(c[lang] ?? c.uk)}</span><span class="stats-demo__row-track"><span class="stats-demo__row-fill" style="--v:${(c.count / Math.max(1, m.choices[0].count)).toFixed(4)}"></span></span><span class="stats-demo__row-value">${esc(t.of(c.count, m.total))}</span></li>`).join('');
  const table = `<table class="stats-demo__data"><caption class="roama-visually-hidden">${esc(t.table)}</caption><thead><tr><th scope="col">${esc(t.day)}</th><th scope="col">${esc(t.metrics.leads)}</th><th scope="col">${esc(t.metrics.orders)}</th></tr></thead><tbody>${
    m.days.map((d) => `<tr><th scope="row">${esc(dayLong(d))}</th><td>${d.leads}</td><td>${d.orders}</td></tr>`).join('')}</tbody></table>`;
  return `<div class="stats-demo" id="${esc(id)}" data-metric="${m.metric}" data-period="${m.period}">
  ${cfg.sample ? `<p class="stats-demo__sample"><span class="chip">${lang === 'de' ? 'Beispieldaten' : 'Приклад даних'}</span> ${esc(t.sample)}</p>` : ''}
  <div class="stats-demo__filters">${seg(t.metric, 'metric', METRICS.map((k) => [k, t.metrics[k]]), m.metric)}${seg(t.period, 'period', PERIODS.map((p) => [p, t.periods[p]]), m.period)}</div>
  <div class="stats-demo__tiles">${tile(t.tiles.leads, m.leads, pName)}${tile(t.tiles.orders, m.orders, pName)}${tile(t.tiles.top, top[lang] ?? top.uk, t.of(top.count, m.total))}${tile(t.tiles.best, t.daysLong[m.best], mName)}</div>
  <figure class="stats-demo__chart">
    <figcaption class="stats-demo__title">${esc(t.perDay(mName))}, ${esc(pName)}</figcaption>
    <div class="stats-demo__plot" style="--grid:${(grid / m.max).toFixed(4)}">
      ${tag}
      <span class="stats-demo__grid" aria-hidden="true"><span class="stats-demo__grid-label">${grid}</span></span>
      <ol class="stats-demo__cols" tabindex="0" aria-label="${esc(t.chartLabel(mName, pName))}. ${esc(t.keys)}">${bars}</ol>
      <p class="stats-demo__tip" role="status" aria-live="polite"></p>
    </div>
  </figure>
  <figure class="stats-demo__chart">
    <figcaption class="stats-demo__title">${esc(t.choices)}</figcaption>
    ${tag}
    <ol class="stats-demo__rows" aria-label="${esc(t.choicesLabel)}">${rows}</ol>
  </figure>
  <details class="stats-demo__table"><summary>${esc(t.table)}</summary>${table}</details>
</div>`;
}
