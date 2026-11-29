// logo_demo engine (TASK-0789 demo 6): a typed name becomes a small logo (a mark with its initial + the word,
// one SVG element per letter) and is played by the Logo Creator web player (logo_creator/web/player.js) with a
// motion spec of the same format the engine writes. Runs only in the browser: nothing is sent anywhere.
// specFor() and cleanWord() are pure (tested in Node); buildLogo() needs a DOM.

export const PRESETS = ['rise', 'blur', 'light'];
export const MAX_LEN = 18;
const NS = 'http://www.w3.org/2000/svg';

/** The visitor's text as it may be drawn: letters, digits, spaces, a few marks; at most MAX_LEN characters. */
export function cleanWord(text, fallback) {
  const s = String(text ?? '')
    .normalize('NFC')
    .replace(/[^\p{L}\p{N} &.'’\-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...s].slice(0, MAX_LEN).join('').trim() || fallback;
}

const centre = ([x, y, w, h]) => [x + w / 2, y + h / 2];
const round = (v) => Math.round(v * 1000) / 1000;
const union = (boxes) => {
  const x = Math.min(...boxes.map((b) => b[0]));
  const y = Math.min(...boxes.map((b) => b[1]));
  const r = Math.max(...boxes.map((b) => b[0] + b[2]));
  const b = Math.max(...boxes.map((v) => v[1] + v[3]));
  return [x, y, r - x, b - y].map(round);
};

/**
 * The motion spec for a logo of `layout` = { viewBox, mark: [box of el-0, box of el-1], letters: [boxes of el-2..] }.
 * Same shape as logo_creator/examples/*\/motion-spec.json: layers with elements, from, ease, reveal; effects.
 */
export function specFor(layout, preset = 'rise') {
  if (!PRESETS.includes(preset)) preset = 'rise';
  const n = layout.letters.length;
  const markBox = union(layout.mark);
  const wordBox = n ? union(layout.letters) : markBox;
  const all = union([...layout.mark, ...layout.letters]);
  const stagger = Math.min(0.07, 0.9 / Math.max(n, 1));
  const P = {
    rise: { markFrom: { opacity: 0, scale: 0.82 }, markEase: 'back.outSoft', from: { opacity: 0, y: 0.05 }, ease: 'power3.out', dur: 0.7 },
    blur: { markFrom: { opacity: 0, blur: 0.02 }, markEase: 'sine.out', from: { opacity: 0, blur: 0.012, x: -0.01 }, ease: 'sine.out', dur: 0.9 },
    light: { markFrom: { opacity: 0, y: 0.03 }, markEase: 'power3.out', from: { opacity: 0, y: 0.025 }, ease: 'power2.out', dur: 0.8 },
  }[preset];
  const markStart = 0.15;
  const wordStart = markStart + 0.35;
  const wordEnd = wordStart + stagger * Math.max(n - 1, 0) + P.dur;
  const effects = [];
  let end = wordEnd;
  if (preset === 'light') {
    effects.push({ type: 'light_sweep', target: 'all', start: round(wordEnd - 0.1), duration: 0.9, angle: 20, intensity: 0.55, ease: 'sine.inOut' });
    end = wordEnd + 0.8;
  }
  const hold = round(end + 0.05);
  return {
    version: 1,
    name: 'word-logo',
    preset,
    fps: 30,
    duration: round(hold + 1.2),
    background: 'transparent',
    canvas: { viewBox: layout.viewBox, logo_bbox: all },
    layers: [
      {
        id: 'mark', role: 'mark', z: 0, origin: centre(markBox).map(round), bbox: markBox, depends_on: [],
        elements: layout.mark.map((_, i) => ({ id: `el-${i}`, start: round(markStart + i * 0.12), duration: 0.6 })),
        from: P.markFrom, ease: P.markEase, reveal: { type: 'none' },
      },
      {
        id: 'wordmark', role: 'wordmark', z: 1, origin: centre(wordBox).map(round), bbox: wordBox, depends_on: ['mark'],
        elements: layout.letters.map((_, i) => ({ id: `el-${i + layout.mark.length}`, start: round(wordStart + i * stagger), duration: P.dur })),
        from: P.from, ease: P.ease, reveal: { type: 'none' },
      },
    ],
    effects,
    camera: { move: preset === 'light' ? 'dolly_in' : 'none', amount: 0.04, ease: 'sine.inOut' },
    hold: { start: hold, duration: 1.2 },
    fade_out: null,
  };
}

/**
 * Draw `word` into the empty <svg> `svg` (it must be in the page and visible, for measuring).
 * Returns the layout for specFor(). Colours come from CSS (.logo-demo__mark, .logo-demo__initial, .logo-demo__letter).
 */
export function buildLogo(svg, word) {
  svg.replaceChildren();
  const size = 64;
  const gap = 20;
  const probe = document.createElementNS(NS, 'text');
  probe.setAttribute('class', 'logo-demo__letter');
  probe.setAttribute('font-size', String(size));
  probe.setAttribute('x', '0');
  probe.setAttribute('y', String(size));
  probe.textContent = word;
  svg.appendChild(probe);
  const chars = [...word];
  // positions of each character in the whole word (kerning kept); a UTF-16 index per character
  const ext = [];
  let u = 0;
  for (const ch of chars) {
    let box = null;
    try { box = probe.getExtentOfChar(u); } catch { box = null; }
    ext.push(box ? { x: box.x, y: box.y, w: box.width, h: box.height } : null);
    u += ch.length;
  }
  const textBox = probe.getBBox();
  probe.remove();

  const markSize = Math.round(textBox.height * 1.05);
  const markY = textBox.y + (textBox.height - markSize) / 2;
  const left = markSize + gap;
  const g = (i) => {
    const el = document.createElementNS(NS, 'g');
    el.setAttribute('id', `el-${i}`);
    el.setAttribute('data-el', String(i));
    svg.appendChild(el);
    return el;
  };
  // el-0: the mark (a rounded square), el-1: the initial on it
  const rect = document.createElementNS(NS, 'rect');
  rect.setAttribute('class', 'logo-demo__mark');
  rect.setAttribute('x', '0');
  rect.setAttribute('y', String(round(markY)));
  rect.setAttribute('width', String(markSize));
  rect.setAttribute('height', String(markSize));
  rect.setAttribute('rx', String(round(markSize * 0.22)));
  g(0).appendChild(rect);
  const initial = document.createElementNS(NS, 'text');
  initial.setAttribute('class', 'logo-demo__initial');
  initial.setAttribute('font-size', String(round(size * 0.72)));
  initial.setAttribute('x', String(round(markSize / 2)));
  initial.setAttribute('y', String(round(markY + markSize / 2)));
  initial.setAttribute('text-anchor', 'middle');
  initial.setAttribute('dominant-baseline', 'central');
  initial.textContent = (chars.find((c) => /[\p{L}\p{N}]/u.test(c)) ?? chars[0] ?? '').toUpperCase();
  g(1).appendChild(initial);

  const letters = [];
  let k = 2;
  chars.forEach((ch, i) => {
    if (ch === ' ' || !ext[i]) return;
    const t = document.createElementNS(NS, 'text');
    t.setAttribute('class', 'logo-demo__letter');
    t.setAttribute('font-size', String(size));
    t.setAttribute('x', String(round(left + ext[i].x)));
    t.setAttribute('y', String(size));
    t.textContent = ch;
    g(k).appendChild(t);
    letters.push([round(left + ext[i].x), round(ext[i].y), round(ext[i].w), round(ext[i].h)]);
    k += 1;
  });
  const markBoxes = [[0, round(markY), markSize, markSize], [0, round(markY), markSize, markSize]];
  const all = union([...markBoxes, ...letters]);
  const pad = 12;
  const viewBox = [round(all[0] - pad), round(all[1] - pad), round(all[2] + 2 * pad), round(all[3] + 2 * pad)];
  svg.setAttribute('viewBox', viewBox.join(' '));
  return { viewBox, mark: markBoxes, letters };
}
