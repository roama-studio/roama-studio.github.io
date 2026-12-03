/*! © ROAMA. All rights reserved. */
// TASK-0789 demo 3: the mini-CRM board. ONE source for both sides: build.mjs puts this file into the Apps Script
// (Code.gs: the server applies every change of a sandbox) and in front of board.js (the page applies the same change
// at once, and alone when it runs without a server). Plain ES5, no library, no clock of its own (`now` is passed in).
//
// cfg (build.mjs → server part): stages [ids], lang, langs, limits {name_max, company_max, note_max, notes_max,
// leads_max, amount_max}, seeds {lang: [{name, company, amount, stage, next_in_days, notes}]}.
// board: {v: 1, lang, seq, leads: [{id, n name, c company, a amount, s stage, d next step «yyyy-mm-dd» or '',
// notes [{t, at}], at created ISO, x: 1 = sample data}]}. Only plain text is stored; a page renders it as text.
// A change is an op: add {name, company, amount} | move {id, stage} | note {id, text} | next {id, date} | del {id} |
// reset {lang}. crmApply never changes its input and answers {ok, board} or {ok: false, error}.
var CRM_DAY_MS = 86400000;

function crmClone(x) { return JSON.parse(JSON.stringify(x)); }

function crmIso(ms) { return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z'); }

function crmDate(ms) { return new Date(ms).toISOString().slice(0, 10); }

// One line of plain text: control characters out, any run of white space = one space, trimmed. null = too long.
function crmText(value, max) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  // eslint-disable-next-line no-control-regex
  var text = String(value).replace(/[\u0000-\u001F\u007F\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').replace(/^ | $/g, '');
  return text.length > max ? null : text;
}

function crmAmount(value, max) {
  if (value === undefined || value === null || value === '') return 0;
  var text = String(value);
  if (!/^\d{1,9}$/.test(text)) return -1;
  var n = Number(text);
  return n <= max ? n : -1;
}

// «yyyy-mm-dd», a real day, at most a year from `now` either way; '' clears the next step. null = refused.
function crmNextDate(value, now) {
  if (value === '' || value === null || value === undefined) return '';
  var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value));
  if (!p) return null;
  var ms = Date.UTC(Number(p[1]), Number(p[2]) - 1, Number(p[3]));
  if (crmDate(ms) !== String(value)) return null;
  return Math.abs(ms - now) <= 366 * CRM_DAY_MS ? String(value) : null;
}

function crmFind(board, id) {
  for (var i = 0; i < board.leads.length; i += 1) if (board.leads[i].id === id) return i;
  return -1;
}

// a language of this instance (its own seeds only: «__proto__», «constructor»… are not languages), else its default
function crmLang(cfg, lang) {
  return typeof lang === 'string' && Object.prototype.hasOwnProperty.call(cfg.seeds, lang) && Array.isArray(cfg.seeds[lang]) ? lang : cfg.lang;
}

function crmSeed(cfg, lang, now) {
  var use = crmLang(cfg, lang);
  var board = { v: 1, lang: use, seq: 1, leads: [] };
  cfg.seeds[use].forEach(function (s) {
    board.leads.push({
      id: 'l' + board.seq, n: s.name, c: s.company || '', a: s.amount || 0, s: s.stage,
      d: s.next_in_days === null || s.next_in_days === undefined ? '' : crmDate(now + s.next_in_days * CRM_DAY_MS),
      notes: (s.notes || []).map(function (t) { return { t: t, at: crmIso(now) }; }), at: crmIso(now), x: 1,
    });
    board.seq += 1;
  });
  return board;
}

function crmApply(cfg, input, op, now) {
  var L = cfg.limits;
  if (!op || typeof op !== 'object') return { ok: false, error: 'op' };
  var board = crmClone(input);
  var at = typeof op.id === 'string' ? crmFind(board, op.id) : -1;
  var needLead = op.op === 'move' || op.op === 'note' || op.op === 'next' || op.op === 'del';
  if (needLead && at < 0) return { ok: false, error: 'gone' };
  var lead = at >= 0 ? board.leads[at] : null;
  if (op.op === 'add') {
    var name = crmText(op.name, L.name_max);
    var company = crmText(op.company === undefined ? '' : op.company, L.company_max);
    if (name === null || company === null) return { ok: false, error: 'too_long' };
    if (name === '') return { ok: false, error: 'required' };
    var amount = crmAmount(op.amount, L.amount_max);
    if (amount < 0) return { ok: false, error: 'amount' };
    if (board.leads.length >= L.leads_max) return { ok: false, error: 'leads_max' };
    board.leads.push({ id: 'l' + board.seq, n: name, c: company, a: amount, s: cfg.stages[0], d: '', notes: [], at: crmIso(now) });
    board.seq += 1;
  } else if (op.op === 'move') {
    if (cfg.stages.indexOf(op.stage) < 0) return { ok: false, error: 'choice' };
    lead.s = op.stage;
  } else if (op.op === 'note') {
    var text = crmText(op.text, L.note_max);
    if (text === null) return { ok: false, error: 'too_long' };
    if (text === '') return { ok: false, error: 'required' };
    if (lead.notes.length >= L.notes_max) return { ok: false, error: 'notes_max' };
    lead.notes.push({ t: text, at: crmIso(now) });
  } else if (op.op === 'next') {
    var date = crmNextDate(op.date, now);
    if (date === null) return { ok: false, error: 'date' };
    lead.d = date;
  } else if (op.op === 'del') {
    board.leads.splice(at, 1);
  } else if (op.op === 'reset') {
    board = crmSeed(cfg, typeof op.lang === 'string' ? op.lang : board.lang, now);
  } else {
    return { ok: false, error: 'op' };
  }
  return { ok: true, board: board };
}

// A board from elsewhere (the browser's storage) is used only when its shape is exactly ours: else the page drops it.
function crmValid(cfg, board) {
  var L = cfg.limits;
  var text = function (v, max) { return typeof v === 'string' && v.length <= max; };
  if (!board || typeof board !== 'object' || board.v !== 1 || !Array.isArray(board.leads) || board.leads.length > L.leads_max) return false;
  if (!(typeof board.seq === 'number' && board.seq >= 1 && board.seq % 1 === 0) || crmLang(cfg, board.lang) !== board.lang) return false;
  return board.leads.every(function (l) {
    return l && typeof l === 'object' && typeof l.id === 'string' && /^l\d{1,6}$/.test(l.id) && text(l.n, L.name_max) && text(l.c, L.company_max) &&
      typeof l.a === 'number' && l.a >= 0 && l.a <= L.amount_max && l.a % 1 === 0 && cfg.stages.indexOf(l.s) >= 0 &&
      (l.d === '' || /^\d{4}-\d{2}-\d{2}$/.test(l.d)) && typeof l.at === 'string' && l.at.length <= 30 &&
      Array.isArray(l.notes) && l.notes.length <= L.notes_max &&
      l.notes.every(function (n) { return n && text(n.t, L.note_max) && typeof n.at === 'string' && n.at.length <= 30; });
  });
}

function crmClosed(lead) { return lead.s === 'won' || lead.s === 'lost'; }

// The counter row: all deals, open ones, won ones and their sum, open ones whose next step is before `today`.
function crmCounts(cfg, board, today) {
  var c = { total: 0, open: 0, won: 0, won_sum: 0, due: 0 };
  board.leads.forEach(function (l) {
    c.total += 1;
    if (l.s === 'won') { c.won += 1; c.won_sum += l.a || 0; }
    if (!crmClosed(l)) {
      c.open += 1;
      if (l.d && l.d < today) c.due += 1;
    }
  });
  return c;
}

// Search (name, company, notes; any case) and the «due» filter (an open deal with a step today or earlier).
function crmFilter(board, query, onlyDue, today) {
  var q = String(query || '').toLowerCase().replace(/\s+/g, ' ').replace(/^ | $/g, '');
  return board.leads.filter(function (l) {
    if (onlyDue && (crmClosed(l) || !l.d || l.d > today)) return false;
    if (!q) return true;
    var hay = [l.n, l.c].concat(l.notes.map(function (x) { return x.t; })).join('\n').toLowerCase();
    return hay.indexOf(q) >= 0;
  });
}

// A spreadsheet cell: a leading = + - @ (or tab/CR) would start a formula, so it gets an apostrophe; then quoted.
function crmCell(value) {
  var text = value === undefined || value === null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

// The CSV the «download» button gives: a BOM (Excel reads UTF-8 then), CRLF rows, every cell quoted.
function crmCsv(board, stageNames, head) {
  var rows = [head.map(crmCell).join(',')];
  board.leads.forEach(function (l) {
    rows.push([l.n, l.c, l.a || '', stageNames[l.s] || l.s, l.d, l.at.slice(0, 10), l.notes.map(function (x) { return x.t; }).join(' | ')]
      .map(crmCell).join(','));
  });
  return '\uFEFF' + rows.join('\r\n') + '\r\n';
}

/*! © ROAMA. All rights reserved. */
// TASK-0789 demo 3: the page side of the mini-CRM demo. build.mjs puts engine/crm-core.js in front of this file, so
// every change is applied here with the same code the server runs. Mount: <div data-crm-demo> with its config in
// <script type="application/json" data-crm-config> (built by build.mjs: stages, texts of the page's language, seed,
// limits, endpoint).
//
// Modes: local (no endpoint, or the server is busy / unreachable / over a cap): the board lives only in this browser
// (localStorage), the line above the board says so. fresh: the sample board is shown; the sandbox on the server is
// made only at the visitor's first change (so a crawler that only loads the page makes none). server: the visitor's
// own sandbox (sid signed by the server); each change is shown at once and then sent, in order, as one op; the
// server's board is taken when nothing is waiting. Everything is drawn with textContent: no HTML from data, ever.
(function () {
  'use strict';
  var root = document.querySelector('[data-crm-demo]');
  var cfgNode = root && root.querySelector('[data-crm-config]');
  if (!root || !cfgNode || root.hasAttribute('data-crm-ready')) return;
  root.setAttribute('data-crm-ready', '');
  var P = JSON.parse(cfgNode.textContent);
  var T = P.texts;
  var CORE = { lang: P.lang, stages: P.stages, limits: P.limits, seeds: P.seeds };
  var KEY = 'crm-demo:' + P.id + ':' + P.lang;
  var S = { mode: P.endpoint ? 'fresh' : 'local', sid: '', until: '', board: null, open: '', q: '', due: false, pending: 0 };
  var chain = Promise.resolve();

  // TASK-0904: a host page that offers window.viewFollow (our site) keeps the eye on the result of an action (it keeps the pressed
  // control under the finger through a redraw, brings a moved or opened card into view); elsewhere it just changes
  function follow(target, opts) {
    var f = window.viewFollow;
    if (typeof f === 'function') { f(target, opts); return; }
    if (opts && opts.change) opts.change();
  }
  function cardOf(id) { return root.querySelector('.crm-card[data-id="' + String(id).replace(/"/g, '') + '"]'); }
  var modeLine = root.querySelector('[data-crm-mode]');
  var app = document.createElement('div');
  app.className = 'crm-demo__app';
  root.appendChild(app);
  // two live regions that stay in the page: news (polite) and errors (alert); the drawn parts never carry one
  var announce = el('p', { className: 'crm-demo__sr', 'aria-live': 'polite' });
  var alertBox = el('p', { className: 'crm-demo__sr', role: 'alert' });
  root.appendChild(announce);
  root.appendChild(alertBox);
  var money = (function () {
    var nf;
    try { nf = new Intl.NumberFormat(P.lang === 'uk' ? 'uk-UA' : P.lang); } catch (e) { nf = null; }
    return function (n) { return (nf ? nf.format(n) : String(n)) + '\u00a0' + P.currency; };
  })();

  function fill(text, data) { return String(text).replace(/\{(\w+)\}/g, function (m, k) { return data[k] !== undefined ? data[k] : m; }); }
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function shown(date) { var p = date.split('-'); return p[2] + '.' + p[1] + '.' + p[0]; }
  function errorText(code) { return (T.errors && T.errors[code]) || T.errors.full; }
  // the same text twice is still read: empty first, then the text a moment later
  function say(node, text) { node.textContent = ''; setTimeout(function () { node.textContent = text; }, 60); }

  function el(tag, props, kids) {
    var node = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v === undefined || v === null || v === false) return;
      if (k === 'text') node.textContent = v;
      else if (k === 'on') Object.keys(v).forEach(function (ev) { node.addEventListener(ev, v[ev]); });
      else if (k === 'className') node.className = v;
      else node.setAttribute(k, v === true ? '' : String(v));
    });
    (kids || []).forEach(function (kid) { if (kid) node.appendChild(typeof kid === 'string' ? document.createTextNode(kid) : kid); });
    return node;
  }

  // --- storage (a convenience: the page works without it) --------------------------------------------------------
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify({ mode: S.mode, sid: S.sid, until: S.until, board: S.board })); } catch (e) { /* private mode */ }
  }
  function restore() {
    var saved = null;
    try { saved = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { saved = null; }
    if (!saved || typeof saved !== 'object' || !crmValid(CORE, saved.board)) return false; // anything else is dropped
    if (saved.mode === 'server' && (!P.endpoint || !saved.sid || !(Date.parse(saved.until) > Date.now()))) return false;
    S.board = saved.board;
    S.mode = saved.mode === 'server' || saved.mode === 'local' ? saved.mode : S.mode;
    if (!P.endpoint) S.mode = 'local';
    S.sid = saved.sid || '';
    S.until = saved.until || '';
    return true;
  }

  // --- the server -----------------------------------------------------------------------------------------------
  function post(body) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () { if (ctrl) ctrl.abort(); }, 20000);
    // the same request as the proven lead form: text/plain (no preflight), follow Google's redirect, no cookies
    return fetch(P.endpoint, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body),
      redirect: 'follow', credentials: 'omit', signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { return r.json(); })
      .catch(function () { return { ok: false, error: 'network' }; })
      .then(function (x) { clearTimeout(timer); return x && typeof x === 'object' ? x : { ok: false, error: 'network' }; });
  }

  function goLocal() {
    S.mode = 'local';
    S.sid = '';
    S.until = '';
    S.pending = 0;
    save();
    mode(T.mode_busy);
  }

  function sync(op) {
    S.pending += 1;
    mode(T.saving);
    chain = chain.then(function () {
      if (S.mode === 'local') return null;
      var start = S.sid ? Promise.resolve({ ok: true }) : post({ op: 'new', lang: P.lang }).then(function (r) {
        if (r.ok && typeof r.sid === 'string') { S.sid = r.sid; S.until = r.until; S.mode = 'server'; }
        return r;
      });
      return start.then(function (r) {
        if (!r.ok) return r;
        var body = { sid: S.sid };
        Object.keys(op).forEach(function (k) { body[k] = op[k]; });
        return post(body);
      }).then(function (r) {
        S.pending -= 1;
        if (S.mode === 'local') return;
        if (r.ok) {
          if (S.pending === 0 && crmValid(CORE, r.board)) { S.board = r.board; save(); draw(); }
          mode(T.mode_server);
          return;
        }
        if (r.error === 'expired' || r.error === 'sid') {
          S.sid = ''; S.until = ''; S.mode = 'fresh'; S.pending = 0;
          S.board = crmSeed(CORE, P.lang, Date.now());
          save(); draw(); mode(T.errors.expired);
          return;
        }
        if (r.error === 'writes' || r.error === 'full') {
          // the server kept its board: show it again with the reason
          S.pending = 0;
          post({ op: 'load', sid: S.sid }).then(function (x) { if (x.ok && crmValid(CORE, x.board)) { S.board = x.board; save(); draw(); } mode(errorText(r.error)); });
          return;
        }
        goLocal(); // busy, slow, network, a cap: the visitor goes on in this browser
      });
    });
  }

  // --- changes --------------------------------------------------------------------------------------------------
  // clear: ids of draft fields to empty after the change went through (the add form, a note field)
  function change(op, where, clear) {
    var r = crmApply(CORE, S.board, op, Date.now());
    if (!r.ok) { draw({ error: errorText(r.error), where: where }); say(alertBox, errorText(r.error)); return false; }
    S.board = r.board;
    save();
    draw({ clear: clear || [] });
    if (S.mode !== 'local') sync(op);
    return true;
  }

  function move(id, stage) {
    var lead = find(id);
    if (!lead || lead.s === stage) return;
    // the card goes to another column (on a phone that column may be off to the side): the view follows the card
    follow(function () { return cardOf(id); }, { focus: false, change: function () {
      if (change({ op: 'move', id: id, stage: stage })) say(announce, fill(T.moved, { name: lead.n, stage: P.stage_names[stage] }));
    } });
  }

  function find(id) { for (var i = 0; i < S.board.leads.length; i += 1) if (S.board.leads[i].id === id) return S.board.leads[i]; return null; }

  function mode(text) { modeLine.textContent = text; }

  function modeText() { return S.mode === 'local' ? (P.endpoint ? T.mode_busy : T.mode_local) : S.mode === 'server' ? T.mode_server : T.mode_fresh; }

  // --- drawing --------------------------------------------------------------------------------------------------
  function field(id, label, input) {
    return el('div', { className: 'crm-demo__field' }, [el('label', { for: id, text: label }), input]);
  }

  function counts() {
    var c = crmCounts(CORE, S.board, today());
    var item = function (value, label, warn) {
      return el('li', { className: 'crm-demo__count' + (warn ? ' crm-demo__count--warn' : '') },
        [el('span', { className: 'crm-demo__count-value', text: value }), el('span', { className: 'crm-demo__count-label', text: label })]);
    };
    return el('ul', { className: 'crm-demo__counts' }, [item(String(c.total), T.count_total), item(String(c.open), T.count_open),
      item(String(c.won), T.count_won), item(money(c.won_sum), T.count_won_sum), item(String(c.due), T.count_due, c.due > 0)]);
  }

  function addForm(state) {
    var L = P.limits;
    var name = el('input', { id: 'crm-add-name', name: 'name', type: 'text', maxlength: L.name_max, placeholder: T.name_ph, autocomplete: 'off', required: true, 'data-focus': 'add-name', 'data-draft': true });
    var company = el('input', { id: 'crm-add-company', name: 'company', type: 'text', maxlength: L.company_max, placeholder: T.company_ph, autocomplete: 'off', 'data-focus': 'add-company', 'data-draft': true });
    var amount = el('input', { id: 'crm-add-amount', name: 'amount', type: 'text', inputmode: 'numeric', pattern: '[0-9]*', maxlength: String(L.amount_max).length, autocomplete: 'off', 'data-focus': 'add-amount', 'data-draft': true });
    var err = state.where === 'add' ? state.error : '';
    var form = el('form', { className: 'crm-demo__add', novalidate: true, 'aria-labelledby': 'crm-add-title', on: { submit: function (e) {
      e.preventDefault();
      if (change({ op: 'add', name: name.value, company: company.value, amount: amount.value.replace(/\s+/g, '') }, 'add',
        ['crm-add-name', 'crm-add-company', 'crm-add-amount'])) {
        var added = S.board.leads[S.board.leads.length - 1];
        say(announce, fill(T.added, { name: added.n, stage: P.stage_names[added.s] }));
        var focus = root.querySelector('[data-focus="add-name"]');
        if (focus) focus.focus();
      }
    } } }, [
      el('h3', { className: 'crm-demo__h', id: 'crm-add-title', text: T.add_title }),
      el('div', { className: 'crm-demo__add-row' }, [field('crm-add-name', T.name, name), field('crm-add-company', T.company, company),
        field('crm-add-amount', T.amount + ', ' + P.currency, amount),
        el('button', { className: 'button', type: 'submit', text: T.add, 'data-focus': 'add-go' })]),
      el('p', { className: 'crm-demo__error', text: err }),
    ]);
    return form;
  }

  function tools() {
    var search = el('input', { id: 'crm-search', type: 'search', value: S.q, placeholder: T.search_ph, autocomplete: 'off', 'data-focus': 'search',
      on: { input: function (e) { S.q = e.target.value; drawBoard(); } } });
    var due = el('input', { id: 'crm-due', type: 'checkbox', 'data-focus': 'due', on: { change: function (e) { S.due = e.target.checked; drawBoard(); } } });
    due.checked = S.due;
    return el('div', { className: 'crm-demo__tools' }, [
      field('crm-search', T.search, search),
      el('label', { className: 'crm-demo__check', for: 'crm-due' }, [due, el('span', { text: T.only_due })]),
      el('div', { className: 'crm-demo__tool-btns' }, [
        el('button', { className: 'button button--ghost', type: 'button', text: T.csv, 'data-focus': 'csv', on: { click: csv } }),
        el('button', { className: 'button button--ghost', type: 'button', text: T.reset, 'data-focus': 'reset', on: { click: reset } }),
      ]),
    ]);
  }

  function csv() {
    var text = crmCsv(S.board, P.stage_names, T.csv_head);
    var url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    var a = el('a', { href: url, download: 'crm-demo.csv' });
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }

  function reset() {
    if (!window.confirm(T.reset_ask)) return;
    S.open = '';
    if (S.mode === 'server') { change({ op: 'reset', lang: P.lang }); return; }
    S.board = crmSeed(CORE, P.lang, Date.now());
    if (P.endpoint) { S.mode = 'fresh'; S.sid = ''; S.until = ''; }
    save();
    draw();
    mode(modeText());
  }

  function card(lead, state) {
    var i = P.stages.indexOf(lead.s);
    var prev = P.stages[i - 1];
    var next = P.stages[i + 1];
    var now = today();
    var open = S.open === lead.id;
    var due = lead.d && !crmClosed(lead) ? (lead.d < now ? 'overdue' : lead.d === now ? 'today' : '') : '';
    var meta = el('p', { className: 'crm-card__meta' }, [
      lead.a ? el('span', { className: 'crm-card__amount', text: money(lead.a) }) : null,
      el('span', { className: 'crm-card__date' + (due ? ' crm-card__date--' + due : '') },
        [T.next_step + ': ' + (lead.d ? shown(lead.d) : T.next_none), due ? el('strong', { text: ' (' + T[due] + ')' }) : null]),
      lead.notes.length ? el('span', { className: 'crm-card__count', text: T.notes + ': ' + lead.notes.length }) : null,
    ]);
    var arrow = function (to, dir) {
      // at the first / last column there is nothing to press: the button is shown dimmed but hidden from screen readers
      return el('button', { className: 'crm-card__arrow', type: 'button', disabled: !to, 'aria-hidden': to ? null : 'true', tabindex: to ? null : '-1',
        'data-focus': dir + ':' + lead.id,
        'aria-label': to ? fill(T[dir], { stage: P.stage_names[to] }) : null, title: to ? fill(T[dir], { stage: P.stage_names[to] }) : null,
        on: { click: function () { if (to) move(lead.id, to); } } }, [el('span', { 'aria-hidden': 'true', text: dir === 'prev' ? '←' : '→' })]);
    };
    var kids = [
      el('div', { className: 'crm-card__head' }, [
        el('h4', { className: 'crm-card__name', text: lead.n }),
        lead.x ? el('span', { className: 'crm-card__tag', text: T.sample }) : null,
      ]),
      lead.c ? el('p', { className: 'crm-card__company', text: lead.c }) : null,
      meta,
      el('div', { className: 'crm-card__actions' }, [arrow(prev, 'prev'),
        el('button', { className: 'crm-card__open', type: 'button', 'aria-expanded': open ? 'true' : 'false', 'aria-controls': 'crm-d-' + lead.id,
          'data-focus': 'open:' + lead.id, text: open ? T.close : T.open,
          on: { click: function () {
            S.open = open ? '' : lead.id;
            // the opened details (or the closed card) are the result; the button stays under the finger meanwhile
            follow(function () { var c = cardOf(lead.id); return c && (c.querySelector('.crm-card__detail') || c); },
              { anchor: function () { return root.querySelector('[data-focus="open:' + lead.id + '"]'); }, change: draw, focus: false });
          } } }),
        arrow(next, 'next')]),
    ];
    if (open) kids.push(detail(lead, state));
    // an open card is not draggable: selecting text in its fields must not drag it
    return el('li', { className: 'crm-card' + (open ? ' crm-card--open' : ''), draggable: open ? null : 'true', 'data-id': lead.id,
      on: { dragstart: function (e) { e.dataTransfer.setData('text/plain', lead.id); e.dataTransfer.effectAllowed = 'move'; root.classList.add('is-dragging'); },
        dragend: function () { root.classList.remove('is-dragging'); } } }, kids);
  }

  function detail(lead, state) {
    var L = P.limits;
    var stage = el('select', { id: 'crm-stage-' + lead.id, 'data-focus': 'stage:' + lead.id, on: { change: function (e) { move(lead.id, e.target.value); } } },
      P.stages.map(function (s) { var o = el('option', { value: s, text: P.stage_names[s] }); o.selected = s === lead.s; return o; }));
    var date = el('input', { id: 'crm-date-' + lead.id, type: 'date', value: lead.d, 'data-focus': 'date:' + lead.id,
      on: { change: function (e) { change({ op: 'next', id: lead.id, date: e.target.value }, 'detail'); } } });
    var noteInput = el('input', { id: 'crm-note-' + lead.id, type: 'text', maxlength: L.note_max, placeholder: T.note_ph, autocomplete: 'off', 'data-focus': 'note:' + lead.id, 'data-draft': true });
    var notes = lead.notes.length
      ? el('ul', { className: 'crm-card__notes' }, lead.notes.slice().reverse().map(function (n) { return el('li', { text: n.t }); }))
      : el('p', { className: 'crm-card__none', text: T.notes_none });
    return el('div', { className: 'crm-card__detail', id: 'crm-d-' + lead.id }, [
      el('div', { className: 'crm-card__row' }, [field('crm-stage-' + lead.id, T.stage, stage), field('crm-date-' + lead.id, T.next_step, date)]),
      el('h5', { className: 'crm-card__h', text: T.notes }),
      notes,
      el('form', { className: 'crm-card__note', novalidate: true, on: { submit: function (e) {
        e.preventDefault();
        if (change({ op: 'note', id: lead.id, text: noteInput.value }, 'detail', ['crm-note-' + lead.id])) {
          say(announce, fill(T.noted, { name: lead.n }));
          var f = root.querySelector('[data-focus="note:' + lead.id + '"]');
          if (f) f.focus();
        }
      } } }, [el('label', { className: 'crm-demo__sr', for: 'crm-note-' + lead.id, text: T.notes }), noteInput,
        el('button', { className: 'button button--ghost', type: 'submit', text: T.note_add })]),
      el('p', { className: 'crm-demo__error', text: state.where === 'detail' ? state.error : '' }),
      el('button', { className: 'crm-card__delete', type: 'button', text: T.delete, on: { click: function () {
        S.open = '';
        if (!change({ op: 'del', id: lead.id })) return;
        say(announce, fill(T.deleted, { name: lead.n }));
        // focus goes to the heading of the column the deal was in (and the view with it)
        var f = root.querySelector('[data-focus="col:' + lead.s + '"]');
        if (f && window.viewFollow) follow(f, {});
        else if (f) f.focus();
      } } }),
    ]);
  }

  function column(stage, leads, state) {
    var list = el('ul', { className: 'crm-demo__cards' }, leads.length
      ? leads.map(function (l) { return card(l, state); })
      : [el('li', { className: 'crm-demo__empty', text: T.empty })]);
    return el('section', { className: 'crm-demo__col crm-demo__col--' + stage, 'data-stage': stage, 'aria-labelledby': 'crm-col-' + stage,
      on: {
        dragover: function (e) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; e.currentTarget.classList.add('is-over'); },
        dragleave: function (e) { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove('is-over'); },
        drop: function (e) { e.preventDefault(); e.currentTarget.classList.remove('is-over'); move(e.dataTransfer.getData('text/plain'), stage); },
      } }, [
      el('h3', { className: 'crm-demo__col-title', id: 'crm-col-' + stage, tabindex: '-1', 'data-focus': 'col:' + stage }, [P.stage_names[stage] + ' ', el('span', { className: 'crm-demo__col-n', text: String(leads.length) })]),
      list,
    ]);
  }

  var boardBox = null;
  function drawBoard(state) { keep(state || {}, function () { buildBoard(state || {}); }); }

  function buildBoard(state) {
    var seen = crmFilter(S.board, S.q, S.due, today());
    // a region of its own: on a phone it scrolls sideways, so it takes the keyboard focus too (arrow keys scroll it)
    var next = el('div', { className: 'crm-demo__board', role: 'region', 'aria-label': T.title, tabindex: '0', 'data-focus': 'board' }, P.stages.map(function (s) {
      return column(s, seen.filter(function (l) { return l.s === s; }), state);
    }));
    var wrap = el('div', { className: 'crm-demo__board-wrap', 'data-board': true }, [
      seen.length ? null : el('p', { className: 'crm-demo__nothing', text: S.board.leads.length ? T.nothing : T.empty }),
      next,
    ]);
    var scroll = boardBox ? (boardBox.querySelector('.crm-demo__board') || {}).scrollLeft || 0 : 0;
    if (boardBox) boardBox.replaceWith(wrap); else app.appendChild(wrap);
    boardBox = wrap;
    next.scrollLeft = scroll;
  }

  // Every redraw keeps what the visitor is typing (fields marked data-draft), the focus and the caret; a server reply
  // that comes in while they type changes nothing under their fingers. state.clear empties drafts after a done change.
  function keep(state, build) {
    var drafts = {};
    Array.prototype.forEach.call(app.querySelectorAll('[data-draft]'), function (n) { drafts[n.id] = n.value; });
    var active = document.activeElement && root.contains(document.activeElement) ? document.activeElement : null;
    var focus = active ? active.getAttribute('data-focus') : null;
    var caret = null;
    try { if (active && typeof active.selectionStart === 'number') caret = [active.id, active.selectionStart, active.selectionEnd]; } catch (e) { caret = null; }
    // the whole block is drawn anew: the focused control (or the field being typed in) keeps its place on the screen
    follow(null, { scroll: false, change: build, anchor: function () {
      if (active && active.isConnected) return active;
      return focus ? root.querySelector('[data-focus="' + focus.replace(/"/g, '') + '"]') : null;
    } });
    Object.keys(drafts).forEach(function (id) {
      if ((state.clear || []).indexOf(id) >= 0) return;
      var n = document.getElementById(id);
      if (n && n.hasAttribute('data-draft')) n.value = drafts[id];
    });
    refocus(focus);
    if (caret && document.activeElement && document.activeElement.id === caret[0] && (state.clear || []).indexOf(caret[0]) < 0) {
      try { document.activeElement.setSelectionRange(caret[1], caret[2]); } catch (e) { /* not a text field */ }
    }
  }

  function refocus(key) {
    if (!key) return;
    var node = root.querySelector('[data-focus="' + key.replace(/"/g, '') + '"]');
    if ((!node || node.disabled) && key.indexOf(':') > 0) node = root.querySelector('[data-focus="open:' + key.split(':')[1] + '"]');
    if (node && document.activeElement !== node) node.focus({ preventScroll: true });
  }

  function draw(state) {
    state = state || {};
    keep(state, function () { buildAll(state); });
  }

  function buildAll(state) {
    var head = el('div', { className: 'crm-demo__head' }, [
      el('p', { className: 'crm-demo__sample' }, [el('span', { className: 'crm-card__tag', text: T.sample }), ' ' + T.sample_note]),
      counts(),
      addForm(state),
      tools(),
      el('p', { className: 'crm-demo__hint', text: T.drag_hint }),
    ]);
    var old = app.querySelector('.crm-demo__head');
    if (old) old.replaceWith(head); else app.insertBefore(head, app.firstChild);
    buildBoard(state);
  }

  // --- start ----------------------------------------------------------------------------------------------------
  if (!restore()) S.board = crmSeed(CORE, P.lang, Date.now());
  draw();
  mode(modeText());
  if (S.mode === 'server' && S.sid) {
    post({ op: 'load', sid: S.sid }).then(function (r) {
      if (S.pending) return;
      if (r.ok && crmValid(CORE, r.board)) { S.board = r.board; save(); draw(); mode(T.mode_server); return; }
      if (r.error === 'expired' || r.error === 'sid') {
        S.sid = ''; S.until = ''; S.mode = 'fresh';
        S.board = crmSeed(CORE, P.lang, Date.now());
        save(); draw(); mode(T.mode_fresh);
        return;
      }
      goLocal();
    });
  }
})();

/*! © ROAMA. All rights reserved. */
// TASK-0904: after an action that collapses, expands or replaces a block of a page script (a queue ticket, an order
// that is sent, a booking window, a moved card), the view follows the result instead of staying where the old, longer
// block was (on an iPhone the page kept its place and the result was out of sight). Plain ES5, no library, no brand.
// The page scripts of our templates (tools/*/engine) call window.viewFollow(target, options) when it exists; their
// builds put this file in front of them, so every client page has it. A host page may set its own window.viewFollow
// first or later (a site with its own scroll and header): this file never replaces one that is there.
//   target  - the element that shows the result, or a function returning it (read after the change)
//   change  - a function that changes the block; it runs at once, inside the helper
//   hold    - an element whose height is kept (min-height) while it changes, until the page has glided to the result:
//             a long block that gets short never pulls the page up under the finger (iOS Safari has no scroll anchoring)
//   anchor  - an element (or a function giving the new one) whose place on the screen stays put through the change
//   focus   - true (default): the result takes the focus (tabindex -1, preventScroll: no second scroll)
//   scroll  - false: only hold/anchor, no glide (the result is the pressed row itself)
// It glides only when the result is not fully on screen, below a sticky or fixed header (or scroll-padding-top), with
// the page's Lenis when it has one (window.lenis), native smooth scroll otherwise, instantly with «reduce motion».
// ViewFollow.create(host) makes one with the host's own header: host.topEdge() -> px, host.reduced() -> boolean
// (missing parts use the defaults above).
(function (root) {
  'use strict';
  var MARGIN = 16;
  var SETTLE_FRAMES = 8; // native smooth scroll has no reliable «done» event on iOS: wait for 8 quiet frames
  var SETTLE_MAX_MS = 1800;

  function create(host) {
    host = host || {};
    var win = root;
    var doc = win.document;
    var held = []; // [{ el, prev min-height, id of the latest follow that holds it }]
    var seq = 0;

    function pick(x) {
      var el = typeof x === 'function' ? x() : x;
      return el && el.isConnected !== false && el.getBoundingClientRect && doc.documentElement.contains(el) ? el : null;
    }

    function reduced() {
      if (host.reduced) return !!host.reduced();
      return !!(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    // the top edge a result must clear: a sticky/fixed bar at the top of the screen, or the page's scroll-padding-top
    function topEdge() {
      if (host.topEdge) return host.topEdge();
      var edge = parseFloat(win.getComputedStyle(doc.documentElement).scrollPaddingTop) || 0;
      var node = doc.elementFromPoint ? doc.elementFromPoint(win.innerWidth / 2, 2) : null;
      for (; node && node !== doc.body && node !== doc.documentElement; node = node.parentElement) {
        var pos = win.getComputedStyle(node).position;
        if (pos === 'fixed' || pos === 'sticky') {
          var r = node.getBoundingClientRect();
          if (r.top <= 2 && r.height < win.innerHeight / 3) edge = Math.max(edge, r.bottom);
          break;
        }
      }
      return edge;
    }

    function viewHeight() { return win.visualViewport ? win.visualViewport.height : win.innerHeight; }

    // how far the page must move so the element is on screen (0 = it already is)
    function distance(el) {
      var r = el.getBoundingClientRect();
      var top = topEdge() + MARGIN;
      var bottom = viewHeight() - MARGIN;
      var room = bottom - top;
      if (r.height > room) return r.top < top || r.top > top + room * 0.25 ? r.top - top : 0; // taller than the screen
      if (r.top < top) return r.top - top;
      if (r.bottom > bottom) return r.bottom - bottom;
      return 0;
    }

    function lenis() { return win.lenis && win.lenis.scrollTo ? win.lenis : null; }

    function jump(y) {
      var l = lenis();
      if (l) l.scrollTo(y, { immediate: true, force: true });
      else win.scrollTo({ top: y, behavior: 'auto' });
    }

    // runs done() once the glide has ended
    function glide(y, done) {
      var immediate = reduced();
      var finished = false;
      function finish() { if (!finished) { finished = true; done(); } }
      var l = lenis();
      if (l) {
        // a native jump Lenis has not seen (find in page, a focus) would start it from a stale place: sync first
        if (l.isScrolling !== 'smooth' && typeof l.reset === 'function' && Math.abs(l.animatedScroll - l.actualScroll) >= 1) l.reset();
        l.scrollTo(y, { immediate: immediate, onComplete: finish });
        win.setTimeout(finish, SETTLE_MAX_MS); // a finger that stops the glide: it never completes
        return;
      }
      win.scrollTo({ top: y, behavior: immediate ? 'auto' : 'smooth' });
      var start = Date.now();
      var last = win.scrollY;
      var quiet = 0;
      function tick() {
        var now = win.scrollY;
        quiet = Math.abs(now - last) < 0.5 ? quiet + 1 : 0;
        last = now;
        if (quiet >= SETTLE_FRAMES || Date.now() - start > SETTLE_MAX_MS) finish();
        else win.requestAnimationFrame(tick);
      }
      win.requestAnimationFrame(tick);
    }

    function entry(el) { for (var i = 0; i < held.length; i += 1) if (held[i].el === el) return held[i]; return null; }
    function hold(el, id) {
      var e = entry(el);
      var h = el.getBoundingClientRect().height;
      if (e) e.id = id;
      else held.push({ el: el, prev: el.style.minHeight, id: id });
      el.style.minHeight = Math.ceil(h) + 'px';
    }
    function release(el, id) {
      var e = entry(el);
      if (!e || e.id !== id) return; // a newer action holds it now
      held.splice(held.indexOf(e), 1);
      el.style.minHeight = e.prev;
    }

    function focusOn(el) {
      if (el.contains(doc.activeElement)) return;
      if (!el.matches('a[href], button, input, select, textarea, [tabindex]')) el.setAttribute('tabindex', '-1');
      try { el.focus({ preventScroll: true }); } catch (e) { /* an old browser: no focus rather than a second jump */ }
    }

    // a result inside a box that scrolls sideways (a board on a phone): the box brings it in first
    function sideways(el, immediate) {
      for (var box = el.parentElement; box && box !== doc.body; box = box.parentElement) {
        if (box.scrollWidth <= box.clientWidth + 1) continue;
        var ox = win.getComputedStyle(box).overflowX;
        if (ox !== 'auto' && ox !== 'scroll') continue;
        var b = box.getBoundingClientRect();
        var r = el.getBoundingClientRect();
        var dx = 0;
        if (r.width > b.width || r.left < b.left) dx = r.left - b.left - MARGIN / 2;
        else if (r.right > b.right) dx = r.right - b.right + MARGIN / 2;
        if (Math.abs(dx) >= 1) box.scrollTo({ left: box.scrollLeft + dx, behavior: immediate ? 'auto' : 'smooth' });
        return;
      }
    }

    return function follow(target, options) {
      options = options || {};
      // only a follow that scrolls or holds counts as «the latest»: an inner redraw that keeps its anchor does not
      var id = options.scroll === false && !options.hold ? 0 : (seq += 1);
      var holdEl = pick(options.hold);
      var anchorBefore = pick(options.anchor);
      var anchorTop = anchorBefore ? anchorBefore.getBoundingClientRect().top : null;
      if (holdEl) hold(holdEl, id);
      try {
        if (options.change) options.change();
      } finally {
        // the pressed control stays where the finger is (a browser with scroll anchoring may have done it already)
        var anchorAfter = anchorTop === null ? null : pick(options.anchor);
        if (anchorAfter) {
          var shift = anchorAfter.getBoundingClientRect().top - anchorTop;
          if (Math.abs(shift) >= 1) jump(win.scrollY + shift);
        }
      }
      // letting the held height go can move the result inside its block (a centred phone screen): the page moves
      // with it in the same frame, so the result stays where the eye is and only what is below it closes up
      function end() {
        if (!holdEl) return;
        var el = pick(target);
        var before = el ? el.getBoundingClientRect().top : null;
        release(holdEl, id);
        if (before === null) return;
        var moved = el.getBoundingClientRect().top - before;
        if (Math.abs(moved) >= 1) jump(Math.max(0, win.scrollY + moved));
      }
      if (options.scroll === false) { end(); return; }
      // after the change has settled: resets and redraws of the page scripts run a tick later (setTimeout 0)
      win.setTimeout(function () {
        win.requestAnimationFrame(function () {
          if (id !== seq) { end(); return; } // a newer action follows its own result
          var el = pick(target);
          if (!el) { end(); return; }
          if (options.focus !== false) focusOn(el);
          sideways(el, reduced());
          var dy = distance(el);
          if (Math.abs(dy) < 1) end();
          else glide(Math.max(0, win.scrollY + dy), end);
        });
      }, 0);
    };
  }

  root.ViewFollow = { create: create, version: 1 };
  if (root.document && typeof root.viewFollow !== 'function') root.viewFollow = create();
})(typeof window !== 'undefined' ? window : globalThis);
