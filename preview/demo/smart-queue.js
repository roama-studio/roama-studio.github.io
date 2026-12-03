/*! © ROAMA. All rights reserved. */
// TASK-0896: the smart queue + helper of a barbershop, café or salon (one QR, two modes). ONE source: build.mjs puts
// this file into the page (the demo runs it in the visitor's browser) and a venue's server runs the same rules. Plain
// ES5, no library, no clock and no randomness of its own: `now` (ms), `today` («yyyy-mm-dd» in the venue's time zone),
// `hour` (0..23 there) and random `bytes` are passed in. Every function returns a NEW store and never changes its input.
//
// store: {v: 1, day, seq, gs, tickets: [{n number, s 'wait'|'called'|'done'|'gone', at joined ISO, ca called ISO|'',
//   da done ISO|'', m master id|'' (wished, then the one who called), w service id|'', g guest id|'' (only a guest who
//   said yes), l lang, nt 1 = asked to be told «скоро»}], guests: [{id, t token (random, kept on the guest's phone),
//   at ISO, cv consent text version, o 1 = offers wanted (its own yes), m master, al allergen ids, li liked item ids,
//   v visits, last ISO|''}], stats: {hours [24 counts of joins], days {yyyy-mm-dd: joins}, items {id: count}, served,
//   noshow, wait_sum minutes, wait_n}, sent: {key: ISO}}.
// A ticket has no name, phone or e-mail; a guest record exists only after the guest's yes and holds no contact either.
// Only these fields are ever stored (data minimisation): anything else in an input is dropped.
var Q_MIN = 60000;
var Q_STATES = ['wait', 'called', 'done', 'gone'];
var Q_TOKEN = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
var Q_DAYS_KEPT = 60;

function qClone(x) { return JSON.parse(JSON.stringify(x)); }

function qIso(ms) { return new Date(ms).toISOString(); }

function qZeros(n) { var a = []; for (var i = 0; i < n; i += 1) a.push(0); return a; }

function qNew(today) {
  return { v: 1, day: today, seq: 1, gs: 1, tickets: [], guests: [], sent: {},
    stats: { hours: qZeros(24), days: {}, items: {}, served: 0, noshow: 0, wait_sum: 0, wait_n: 0 } };
}

function qAt(list, key, value) {
  for (var i = 0; i < list.length; i += 1) if (list[i][key] === value) return i;
  return -1;
}

function qLang(cfg, lang) { return typeof lang === 'string' && cfg.langs.indexOf(lang) >= 0 ? lang : cfg.lang; }

function qIn(cfg, map, lang) { return map[qLang(cfg, lang)] || map[cfg.lang]; }

function qFill(template, values) {
  return String(template).replace(/\{([a-z_]+)\}/g, function (all, key) {
    return Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : all;
  });
}

function qMaster(cfg, id) { return qAt(cfg.masters, 'id', id) >= 0; }

function qItem(cfg, id) { var i = qAt(cfg.items, 'id', id); return i >= 0 ? cfg.items[i] : null; }

// A new day: the numbers start again at 1, the line of yesterday is dropped (its counts stay in stats).
function qRoll(input, today) {
  var store = qClone(input);
  if (store.day === today) return store;
  store.day = today;
  store.seq = 1;
  store.tickets = [];
  store.sent = {};
  return store;
}

function qFind(store, token) {
  if (typeof token !== 'string' || !token) return null;
  var i = qAt(store.guests, 't', token);
  return i >= 0 ? store.guests[i] : null;
}

function hFind(store, token) { return qFind(store, token); }

// Join the line. x: {want? service id, master? id, token? (a guest who said yes before), lang?}; anything else dropped.
function qJoin(cfg, input, x, now, today, hour) {
  var store = qRoll(input, today);
  var d = x || {};
  var want = d.want || '';
  if (want) { var it = qItem(cfg, want); if (!it || !it.service) return { ok: false, error: 'want' }; }
  if (d.master && !qMaster(cfg, d.master)) return { ok: false, error: 'master' };
  if (!(typeof hour === 'number' && hour >= 0 && hour <= 23 && hour % 1 === 0)) return { ok: false, error: 'hour' };
  var open = store.tickets.filter(function (t) { return t.s === 'wait' || t.s === 'called'; }).length;
  if (open >= cfg.queue.max) return { ok: false, error: 'full' };
  var guest = qFind(store, d.token);
  var master = d.master || (guest && guest.m) || '';
  var n = store.seq;
  store.seq += 1;
  store.tickets.push({ n: n, s: 'wait', at: qIso(now), ca: '', da: '', m: master, w: want, g: guest ? guest.id : '', l: qLang(cfg, d.lang), nt: 0 });
  store.stats.hours[hour] += 1;
  store.stats.days[today] = (store.stats.days[today] || 0) + 1;
  var days = Object.keys(store.stats.days).sort();
  while (days.length > Q_DAYS_KEPT) delete store.stats.days[days.shift()];
  return { ok: true, store: store, n: n };
}

function qTicket(store, n) { var i = qAt(store.tickets, 'n', n); return i >= 0 ? store.tickets[i] : null; }

// people in the line before ticket n
function qAhead(store, n) {
  return store.tickets.filter(function (t) { return t.s === 'wait' && t.n < n; }).length;
}

// minutes of one visit: the mean of the last 10 measured visits (called -> done), each clamped; the config's default
// until three are measured
function qAvg(cfg, store) {
  var done = store.tickets.filter(function (t) { return t.s === 'done' && t.ca && t.da; }).slice(-10);
  if (done.length < 3) return cfg.queue.minutes;
  var sum = 0;
  done.forEach(function (t) {
    var m = (Date.parse(t.da) - Date.parse(t.ca)) / Q_MIN;
    sum += Math.min(cfg.queue.max_minutes, Math.max(cfg.queue.min_minutes, m));
  });
  return Math.round(sum / done.length);
}

// {state, ahead, minutes (an estimate), soon, master}: free chairs take the first guests at once
function qStatus(cfg, store, n) {
  var t = qTicket(store, n);
  if (!t) return { ok: false, error: 'unknown' };
  var ahead = t.s === 'wait' ? qAhead(store, n) : 0;
  var minutes = 0;
  if (t.s === 'wait') {
    var chairs = cfg.masters.length;
    var busy = store.tickets.filter(function (x) { return x.s === 'called'; }).length;
    var before = ahead + 1 - Math.max(0, chairs - busy);
    if (before > 0) minutes = Math.ceil(before / chairs) * qAvg(cfg, store);
  }
  return { ok: true, state: t.s, ahead: ahead, minutes: minutes, soon: t.s === 'wait' && ahead <= cfg.queue.soon_ahead, master: t.m };
}

// «Наступний» on the master's screen: his current guest is done, the first guest who waits for him or for anyone is
// called. A remembered guest's visit is counted here.
function qNext(cfg, input, master, now) {
  if (!qMaster(cfg, master)) return { ok: false, error: 'master' };
  var store = qClone(input);
  var done = 0;
  var called = 0;
  store.tickets.forEach(function (t) {
    if (t.s !== 'called' || t.m !== master) return;
    t.s = 'done';
    t.da = qIso(now);
    store.stats.served += 1;
    done = t.n;
    var gi = t.g ? qAt(store.guests, 'id', t.g) : -1;
    if (gi >= 0) { store.guests[gi].v += 1; store.guests[gi].last = qIso(now); }
  });
  for (var i = 0; i < store.tickets.length; i += 1) {
    var t = store.tickets[i];
    if (t.s !== 'wait' || (t.m && t.m !== master)) continue;
    t.s = 'called';
    t.ca = qIso(now);
    t.m = master;
    store.stats.wait_sum += Math.max(0, Math.round((now - Date.parse(t.at)) / Q_MIN));
    store.stats.wait_n += 1;
    called = t.n;
    break;
  }
  return { ok: true, store: store, done: done, called: called };
}

function qNoShow(cfg, input, n, now) {
  var store = qClone(input);
  var t = qTicket(store, n);
  if (!t) return { ok: false, error: 'unknown' };
  if (t.s !== 'wait' && t.s !== 'called') return { ok: false, error: 'state' };
  t.s = 'gone';
  t.da = qIso(now);
  store.stats.noshow += 1;
  return { ok: true, store: store };
}

// the guest leaves the line himself (not a no-show)
function qLeave(cfg, input, n) {
  var store = qClone(input);
  var t = qTicket(store, n);
  if (!t) return { ok: false, error: 'unknown' };
  if (t.s !== 'wait') return { ok: false, error: 'state' };
  t.s = 'gone';
  return { ok: true, store: store };
}

// the guest asked (or stopped asking) to be told «скоро ваша черга» (a server links his Telegram chat by Start)
function qNotify(input, n, on) {
  var store = qClone(input);
  var t = qTicket(store, n);
  if (!t) return { ok: false, error: 'unknown' };
  t.nt = on ? 1 : 0;
  return { ok: true, store: store };
}

// What to tell now: «скоро» while waiting with few ahead, «вас кличуть» once called; one each per ticket, only to
// tickets that asked. Pure: the sender marks each with qSent after it went out.
function qDue(cfg, store) {
  var out = [];
  var sent = store.sent || {};
  store.tickets.forEach(function (t) {
    if (t.nt !== 1) return;
    var soon = 's:' + store.day + ':' + t.n;
    var call = 'c:' + store.day + ':' + t.n;
    if (t.s === 'wait' && qAhead(store, t.n) <= cfg.queue.soon_ahead && !sent[soon]) out.push({ key: soon, kind: 'soon', n: t.n, lang: t.l });
    if (t.s === 'called' && !sent[call]) out.push({ key: call, kind: 'called', n: t.n, lang: t.l });
  });
  return out;
}

function qSent(input, key, now) {
  var store = qClone(input);
  if (!store.sent) store.sent = {};
  store.sent[key] = qIso(now);
  return store;
}

function qMessage(cfg, store, item) {
  var t = qTicket(store, item.n);
  var lang = qLang(cfg, t ? t.l : item.lang);
  var tx = cfg.texts[lang];
  var mi = t && t.m ? qAt(cfg.masters, 'id', t.m) : -1;
  return qFill(item.kind === 'called' ? tx.msg_called : tx.msg_soon, {
    venue: qIn(cfg, cfg.venue, lang), n: item.n, ahead: qAhead(store, item.n), master: mi >= 0 ? qIn(cfg, cfg.masters[mi].names, lang) : '',
  });
}

function qToken(bytes) {
  if (!bytes || bytes.length < 16) return '';
  var out = '';
  for (var i = 0; i < 16; i += 1) out += Q_TOKEN.charAt(bytes[i] % Q_TOKEN.length);
  return out;
}

// The helper remembers the guest ONLY after his yes (consent === true): the master, allergens from the venue's list,
// liked items; offers need their own yes (offers === true). No name, no contact, no free text. With the token of a
// guest it updates him (every field is the new answer). x.ticket: the number this phone holds now - an open ticket
// gets linked, so the visit he is on counts too. {ok, store, token} or {ok: false, error}.
function hRemember(cfg, input, x, now, bytes, token) {
  var d = x || {};
  if (d.consent !== true) return { ok: false, error: 'consent' };
  var master = d.master || '';
  if (master && !qMaster(cfg, master)) return { ok: false, error: 'master' };
  var known = Object.keys(cfg.allergens[cfg.lang] || {});
  var al = Array.isArray(d.allergens) ? d.allergens : [];
  for (var i = 0; i < al.length; i += 1) if (known.indexOf(al[i]) < 0) return { ok: false, error: 'allergen' };
  var li = Array.isArray(d.likes) ? d.likes : [];
  for (var k = 0; k < li.length; k += 1) if (!qItem(cfg, li[k])) return { ok: false, error: 'like' };
  var store = qClone(input);
  var unique = function (list) { return list.filter(function (v, j) { return list.indexOf(v) === j; }); };
  var gi = typeof token === 'string' && token ? qAt(store.guests, 't', token) : -1;
  if (gi < 0) {
    if (store.guests.length >= cfg.limits.guests_max) return { ok: false, error: 'full' };
    var tk = qToken(bytes);
    if (!tk || qAt(store.guests, 't', tk) >= 0) return { ok: false, error: 'random' };
    store.guests.push({ id: 'g' + store.gs, t: tk, at: qIso(now), cv: '', o: 0, m: '', al: [], li: [], v: 0, last: '' });
    store.gs += 1;
    gi = store.guests.length - 1;
  }
  var g = store.guests[gi];
  g.cv = cfg.consent_version;
  g.o = d.offers === true ? 1 : 0;
  g.m = master;
  g.al = unique(al);
  g.li = unique(li).slice(0, 10);
  var t = typeof d.ticket === 'number' ? qTicket(store, d.ticket) : null;
  if (t && !t.g && (t.s === 'wait' || t.s === 'called')) t.g = g.id;
  return { ok: true, store: store, token: g.t };
}

// «Забути мене»: the guest record goes; his tickets of today lose the link to him.
function hForget(input, token) {
  var store = qClone(input);
  var gi = typeof token === 'string' && token ? qAt(store.guests, 't', token) : -1;
  if (gi < 0) return { ok: false, error: 'unknown' };
  var id = store.guests[gi].id;
  store.guests.splice(gi, 1);
  store.tickets.forEach(function (t) { if (t.g === id) t.g = ''; });
  return { ok: true, store: store };
}

// offers only for a guest who said yes to offers, once he has come often enough
function hOffers(cfg, store, token, lang) {
  var g = qFind(store, token);
  if (!g || g.o !== 1) return [];
  return cfg.offers.filter(function (o) { return g.v >= o.after_visits; }).map(function (o) { return { id: o.id, text: qIn(cfg, o.text, lang) }; });
}

function qMoney(cfg, cents, lang) {
  var whole = cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace('.', ',');
  return whole + ' ' + qIn(cfg, cfg.currency, lang);
}

// An order from the helper (a drink while waiting, a service to add): the owner's Telegram text carries the ticket
// number and the lines, never a name. lines: [{id, qty}]. The items are counted for the owner's stats.
function qOrder(cfg, input, n, lines, langIn) {
  var lang = qLang(cfg, langIn);
  if (!Array.isArray(lines) || !lines.length) return { ok: false, error: 'empty' };
  if (lines.length > cfg.max_lines) return { ok: false, error: 'lines' };
  var store = qClone(input);
  if (n && !qTicket(store, n)) return { ok: false, error: 'ticket' };
  var tx = cfg.texts[lang];
  var out = [qFill(tx.order_owner, { venue: qIn(cfg, cfg.venue, lang), n: n || tx.order_no_ticket })];
  var total = 0;
  for (var i = 0; i < lines.length; i += 1) {
    var l = lines[i] || {};
    var it = qItem(cfg, l.id);
    if (!it) return { ok: false, error: 'item' };
    if (!(typeof l.qty === 'number' && l.qty >= 1 && l.qty <= cfg.max_qty && l.qty % 1 === 0)) return { ok: false, error: 'qty' };
    var price = it.price[lang] || it.price[cfg.lang];
    total += price * l.qty;
    out.push(qFill(tx.order_line, { name: qIn(cfg, it.names, lang), qty: l.qty, sum: qMoney(cfg, price * l.qty, lang) }));
    store.stats.items[it.id] = (store.stats.items[it.id] || 0) + l.qty;
  }
  out.push(qFill(tx.order_total, { sum: qMoney(cfg, total, lang) }));
  return { ok: true, store: store, cents: total, text: out.join('\n') };
}

// The owner's counts: no names, no tokens, no profiles; «members» and «repeat» count only guests who said yes.
function qStats(cfg, store, today) {
  var s = store.stats;
  var top = Object.keys(s.items).map(function (id) { return { id: id, count: s.items[id] }; });
  top.sort(function (a, b) { return b.count - a.count || qAt(cfg.items, 'id', a.id) - qAt(cfg.items, 'id', b.id); });
  return {
    today: s.days[today] || 0, served: s.served, noshow: s.noshow, avg_wait: s.wait_n ? Math.round(s.wait_sum / s.wait_n) : 0,
    hours: s.hours.slice(), top: top.slice(0, 5), members: store.guests.length,
    repeat: store.guests.filter(function (g) { return g.v >= 2; }).length,
    offers_ok: store.guests.filter(function (g) { return g.o === 1; }).length,
  };
}

function qKeys(obj, keys) {
  var own = Object.keys(obj).sort();
  return own.length === keys.length && own.join(',') === keys.slice().sort().join(',');
}

// A store from elsewhere (the browser's storage) is used only when its shape is exactly ours.
function qValid(cfg, store) {
  if (!store || typeof store !== 'object' || !qKeys(store, ['v', 'day', 'seq', 'gs', 'tickets', 'guests', 'sent', 'stats'])) return false;
  if (store.v !== 1 || !/^\d{4}-\d{2}-\d{2}$/.test(store.day) || !Array.isArray(store.tickets) || !Array.isArray(store.guests)) return false;
  var num = function (v) { return typeof v === 'number' && v >= 0 && v % 1 === 0 && v < 1e9; };
  if (!num(store.seq) || store.seq < 1 || !num(store.gs) || store.gs < 1 || !store.sent || typeof store.sent !== 'object') return false;
  if (store.tickets.length > 1000 || store.guests.length > cfg.limits.guests_max) return false;
  var iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  var isoOr = function (v) { return v === '' || (typeof v === 'string' && iso.test(v)); };
  var master = function (v) { return v === '' || qMaster(cfg, v); };
  var gid = /^g\d{1,6}$/;
  var ticketsOk = store.tickets.every(function (t) {
    return t && typeof t === 'object' && qKeys(t, ['n', 's', 'at', 'ca', 'da', 'm', 'w', 'g', 'l', 'nt']) && num(t.n) &&
      Q_STATES.indexOf(t.s) >= 0 && iso.test(t.at) && isoOr(t.ca) && isoOr(t.da) && master(t.m) &&
      (t.w === '' || !!qItem(cfg, t.w)) && (t.g === '' || gid.test(t.g)) && cfg.langs.indexOf(t.l) >= 0 && (t.nt === 0 || t.nt === 1);
  });
  var known = Object.keys(cfg.allergens[cfg.lang] || {});
  var guestsOk = store.guests.every(function (g) {
    return g && typeof g === 'object' && qKeys(g, ['id', 't', 'at', 'cv', 'o', 'm', 'al', 'li', 'v', 'last']) && gid.test(g.id) &&
      /^[A-Za-z0-9]{16}$/.test(g.t) && iso.test(g.at) && typeof g.cv === 'string' && g.cv.length <= 20 && (g.o === 0 || g.o === 1) &&
      master(g.m) && Array.isArray(g.al) && g.al.every(function (a) { return known.indexOf(a) >= 0; }) &&
      Array.isArray(g.li) && g.li.length <= 10 && g.li.every(function (i) { return !!qItem(cfg, i); }) && num(g.v) && isoOr(g.last);
  });
  var s = store.stats;
  var statsOk = s && typeof s === 'object' && qKeys(s, ['hours', 'days', 'items', 'served', 'noshow', 'wait_sum', 'wait_n']) &&
    Array.isArray(s.hours) && s.hours.length === 24 && s.hours.every(num) && s.days && typeof s.days === 'object' &&
    Object.keys(s.days).every(function (k) { return /^\d{4}-\d{2}-\d{2}$/.test(k) && num(s.days[k]); }) &&
    s.items && typeof s.items === 'object' && Object.keys(s.items).every(function (k) { return !!qItem(cfg, k) && num(s.items[k]); }) &&
    num(s.served) && num(s.noshow) && num(s.wait_sum) && num(s.wait_n);
  return ticketsOk && guestsOk && !!statsOk;
}

/*! © ROAMA. All rights reserved. */
// TASK-0881: the guest return loop of a restaurant. ONE source for both sides: build.mjs puts this file into the page
// (the demo runs it in the visitor's browser) and into the Apps Script (the server decides). Plain ES5 + the u flag,
// no library, no clock and no randomness of its own: `now` (ms), `today` («yyyy-mm-dd» in the venue's time zone) and
// random `bytes` are passed in. Every function returns a NEW store and never changes its input.
//
// store: {v: 1, seq, guests: [{id, n name, c contact, ck 'tel'|'email', b birthday 'mm-dd'|'', l lang, at joined ISO,
//   cv consent text version, u 1 = unsubscribed, p points, v visits, r referrer id|'', rp 1 = the referrer got his
//   bonus, f own «bring a friend» code, tg? a Telegram chat id (only a server that linked it by Start)}],
//   codes: [{k code, g guest id, t 'welcome'|'friend'|'birthday', at ISO, exp ISO, used ISO|''}], sent: {key: ISO}}.
// Only these fields are ever stored (data minimisation): anything else in an input is dropped.
var LOOP_DAY = 86400000;
var LOOP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 signs, no 0/O, 1/I
var LOOP_KINDS = ['welcome', 'friend', 'birthday'];
var LOOP_QUESTION_MAX = 300;
// words that never pick a dish: short function words of the instance languages
var LOOP_STOP = ('що які яка який є чи у в на з до по за як ви не ні це то от для вас ваш ваше ваші мене мені можна будь ласка а і й та ' +
  'gibt es ist sind ein eine einen der die das ich mir habt ihr haben was welche welcher mit und oder bitte im in an am zu so da wo ob ' +
  'the a an is are do you your have has what which with and or please any in on of to it').split(' ');

function loopClone(x) { return JSON.parse(JSON.stringify(x)); }

function loopIso(ms) { return new Date(ms).toISOString(); }

function loopNew() { return { v: 1, seq: 1, guests: [], codes: [], sent: {} }; }

function loopCode(cfg, bytes) {
  if (!bytes || bytes.length < 6) return '';
  var out = '';
  for (var i = 0; i < 6; i += 1) out += LOOP_ALPHABET.charAt(bytes[i] % 32);
  return cfg.offer.prefix + '-' + out;
}

// a code as typed by staff or a guest: spaces out, upper case
function loopCodeIn(value) { return typeof value === 'string' ? value.replace(/\s+/g, '').toUpperCase().slice(0, 20) : ''; }

function loopText(value, max) {
  if (typeof value !== 'string') return null;
  // eslint-disable-next-line no-control-regex
  var text = value.replace(/[\u0000-\u001F\u007F\u2028\u2029]/g, ' ').replace(/\s+/g, ' ').replace(/^ | $/g, '');
  return text.length > max ? null : text;
}

// a name: letters (any script), spaces, apostrophes, a hyphen, a dot; no digits, no markup, no @ : /
function loopName(value, max) {
  var text = loopText(value, max);
  if (!text || !/^[\p{L}\p{M}' ʼ’.-]+$/u.test(text)) return '';
  return text;
}

function loopEmail(v) { return /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[A-Za-z]{2,24}$/.test(v); }

function loopPhone(v) { var d = v.replace(/\D/g, ''); return /^\+?[\d\s()./-]+$/.test(v) && d.length >= 9 && d.length <= 15; }

// {kind, value, key}: the key compares two contacts (an e-mail in lower case, a phone by its digits)
function loopContact(value) {
  var text = loopText(value, 120);
  if (!text) return null;
  if (loopEmail(text)) return { kind: 'email', value: text.toLowerCase(), key: 'e:' + text.toLowerCase() };
  if (loopPhone(text)) return { kind: 'tel', value: text, key: 't:' + text.replace(/\D/g, '') };
  return null;
}

function loopKey(g) { return g.ck === 'email' ? 'e:' + g.c.toLowerCase() : 't:' + g.c.replace(/\D/g, ''); }

function loopLeap(y) { return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0; }

// «mm-dd» of a real day of some year (29 February allowed); '' = not given; null = wrong
function loopBirthday(value) {
  if (value === undefined || value === null || value === '') return '';
  var p = /^(\d{2})-(\d{2})$/.exec(String(value));
  if (!p) return null;
  var m = Number(p[1]);
  var d = Number(p[2]);
  var days = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return m >= 1 && m <= 12 && d >= 1 && d <= days[m - 1] ? String(value) : null;
}

function loopLang(cfg, lang) { return typeof lang === 'string' && cfg.langs.indexOf(lang) >= 0 ? lang : cfg.lang; }

function loopFind(list, key, value) {
  for (var i = 0; i < list.length; i += 1) if (list[i][key] === value) return i;
  return -1;
}

function loopAddCode(cfg, store, guest, kind, days, now, bytes) {
  var code = loopCode(cfg, bytes);
  if (!code) return '';
  // a clash (1 in a billion) or a code equal to a share code: the next six bytes
  if (loopFind(store.codes, 'k', code) >= 0 || loopFind(store.guests, 'f', code) >= 0) code = loopCode(cfg, bytes.slice(6));
  if (!code || loopFind(store.codes, 'k', code) >= 0 || loopFind(store.guests, 'f', code) >= 0) return '';
  store.codes.push({ k: code, g: guest, t: kind, at: loopIso(now), exp: loopIso(now + days * LOOP_DAY), used: '' });
  return code;
}

// Join: the offer before the menu. input {consent: true, name, contact, birthday?, lang?, ref?}; bytes: >= 18 random
// bytes (the welcome code, the share code, a spare). {ok, store, guest, code} or {ok: false, error}.
function loopJoin(cfg, input, inputData, now, bytes) {
  var store = loopClone(input);
  var x = inputData || {};
  if (x.consent !== true) return { ok: false, error: 'consent' };
  var name = loopName(x.name, cfg.limits.name_max);
  if (!name) return { ok: false, error: 'name' };
  var contact = loopContact(x.contact);
  if (!contact) return { ok: false, error: 'contact' };
  var birthday = loopBirthday(x.birthday);
  if (birthday === null) return { ok: false, error: 'birthday' };
  for (var i = 0; i < store.guests.length; i += 1) if (loopKey(store.guests[i]) === contact.key) return { ok: false, error: 'exists' };
  var referrer = '';
  if (x.ref !== undefined && x.ref !== null && x.ref !== '') {
    var at = loopFind(store.guests, 'f', loopCodeIn(x.ref));
    if (at < 0) return { ok: false, error: 'ref' };
    referrer = store.guests[at].id;
  }
  if (store.guests.length >= cfg.limits.guests_max) return { ok: false, error: 'full' };
  if (!bytes || bytes.length < 18) return { ok: false, error: 'random' };
  var id = 'g' + store.seq;
  store.seq += 1;
  var guest = {
    id: id, n: name, c: contact.value, ck: contact.kind, b: birthday, l: loopLang(cfg, x.lang), at: loopIso(now),
    cv: cfg.consent_version, u: 0, p: 0, v: 0, r: referrer, rp: 0, f: '',
  };
  store.guests.push(guest);
  var code = loopAddCode(cfg, store, id, referrer ? 'friend' : 'welcome', cfg.offer.valid_days, now, bytes);
  var share = loopCode(cfg, bytes.slice(12));
  if (!code || !share || share === code || loopFind(store.codes, 'k', share) >= 0 || loopFind(store.guests, 'f', share) >= 0) {
    return { ok: false, error: 'random' };
  }
  guest.f = share;
  return { ok: true, store: store, guest: id, code: code };
}

// Staff redeem a reward code: once, before it expires. A visit adds points; the FIRST visit of a guest who came by a
// friend's code gives that friend the referral points (once per guest).
function loopRedeem(cfg, input, codeIn, now) {
  var store = loopClone(input);
  var at = loopFind(store.codes, 'k', loopCodeIn(codeIn));
  if (at < 0) return { ok: false, error: 'unknown' };
  var code = store.codes[at];
  if (code.used) return { ok: false, error: 'used', used: code.used };
  if (now > Date.parse(code.exp)) return { ok: false, error: 'expired' };
  var gi = loopFind(store.guests, 'id', code.g);
  if (gi < 0) return { ok: false, error: 'gone' };
  var guest = store.guests[gi];
  code.used = loopIso(now);
  guest.v += 1;
  guest.p += cfg.points.visit;
  var bonus = 0;
  if (guest.r && !guest.rp) {
    var ri = loopFind(store.guests, 'id', guest.r);
    guest.rp = 1;
    if (ri >= 0) { store.guests[ri].p += cfg.points.referral; bonus = cfg.points.referral; }
  }
  return { ok: true, store: store, guest: guest.id, kind: code.t, points: cfg.points.visit, referrer_points: bonus };
}

function loopFill(template, values) {
  return String(template).replace(/\{([a-z_]+)\}/g, function (all, key) {
    return Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : all;
  });
}

function loopT(cfg, lang) { return cfg.texts[loopLang(cfg, lang)]; }

function loopIn(cfg, map, lang) { return map[loopLang(cfg, lang)] || map[cfg.lang]; }

// An order (its total in cents, counted by the server from the menu): points for a member, and the review invite
// for EVERY guest - no rating first, no branching on what the guest thinks (no review gating).
function loopOrder(cfg, input, guestId, cents, now, lang) {
  var store = loopClone(input);
  if (typeof cents !== 'number' || !(cents >= 0) || cents % 1 !== 0) return { ok: false, error: 'amount' };
  var points = 0;
  if (guestId) {
    var gi = loopFind(store.guests, 'id', guestId);
    if (gi < 0) return { ok: false, error: 'gone' };
    var per = typeof cfg.points.per === 'number' ? cfg.points.per : loopIn(cfg, cfg.points.per, lang);
    points = Math.floor(cents / 100 / per);
    store.guests[gi].p += points;
  }
  var text = loopFill(loopT(cfg, lang).review, { venue: loopIn(cfg, cfg.venue, lang), url: cfg.review_url });
  return { ok: true, store: store, points: points, review: { url: cfg.review_url, text: text } };
}

function loopUnsub(input, guestId) {
  var store = loopClone(input);
  var gi = loopFind(store.guests, 'id', guestId);
  if (gi < 0) return { ok: false, error: 'gone' };
  store.guests[gi].u = 1;
  return { ok: true, store: store };
}

function loopDayNum(ymd) {
  var p = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  return Date.UTC(Number(p[1]), Number(p[2]) - 1, Number(p[3])) / LOOP_DAY;
}

// the next birthday on or after today, as {year, num}: 29 February is 28 February in a common year
function loopNextBirthday(b, today) {
  var year = Number(today.slice(0, 4));
  for (var k = 0; k < 2; k += 1) {
    var y = year + k;
    var md = b === '02-29' && !loopLeap(y) ? '02-28' : b;
    var num = loopDayNum(y + '-' + md);
    if (num >= loopDayNum(today)) return { year: y, num: num };
  }
  return null;
}

// Who gets a message: a Telegram chat the guest linked, else an e-mail; never SMS. A demo writes only to its own
// test contacts (an address a visitor typed is shown on the page, never sent to).
function loopTo(cfg, guest) {
  var to = null;
  if (guest.tg) to = { channel: 'telegram', address: String(guest.tg) };
  else if (guest.ck === 'email') to = { channel: 'email', address: guest.c };
  if (!to) return { to: null, why: 'no_channel' };
  if (cfg.demo) {
    var tests = (cfg.test_contacts || []).map(function (c) { return String(c).toLowerCase(); });
    if (tests.indexOf(to.address.toLowerCase()) < 0) return { to: null, why: 'demo' };
  }
  return { to: to, why: '' };
}

// What is due now: one item per reminder that was never sent. Skips unsubscribed guests, used and expired codes.
// Pure: sending is loopDeliver (under the script lock on the server), so two runs never send one reminder twice.
function loopDue(cfg, store, now, today) {
  if (typeof today !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(today)) throw new Error('loopDue: today must be yyyy-mm-dd');
  var out = [];
  var sent = store.sent || {};
  store.guests.forEach(function (g) {
    if (g.u) return;
    var who = loopTo(cfg, g);
    if (g.b) {
      var next = loopNextBirthday(g.b, today);
      var key = 'b:' + g.id + ':' + next.year;
      var left = next.num - loopDayNum(today);
      if (left <= cfg.birthday.remind_days && !sent[key]) out.push({ key: key, kind: 'birthday', guest: g.id, code: '', lang: g.l, to: who.to, why: who.why });
    }
    var expiring = null;
    store.codes.forEach(function (c) {
      if (c.g !== g.id || c.used || expiring) return;
      var exp = Date.parse(c.exp);
      var ekey = 'e:' + c.k;
      if (now < exp && exp - now <= cfg.remind.expiring_days * LOOP_DAY && !sent[ekey]) {
        expiring = { key: ekey, kind: 'expiring', guest: g.id, code: c.k, lang: g.l, to: who.to, why: who.why };
      }
    });
    if (expiring) out.push(expiring);
  });
  return out;
}

// Mark one due item as sent (a birthday issues its code here). {ok, store, code}.
function loopDeliver(cfg, input, item, now, bytes) {
  var store = loopClone(input);
  if (!store.sent) store.sent = {};
  if (store.sent[item.key]) return { ok: false, error: 'sent' };
  var code = item.code || '';
  if (item.kind === 'birthday') {
    code = loopAddCode(cfg, store, item.guest, 'birthday', cfg.birthday.valid_days, now, bytes);
    if (!code) return { ok: false, error: 'random' };
  }
  store.sent[item.key] = loopIso(now);
  return { ok: true, store: store, code: code };
}

// The text of one reminder in the guest's language; the unsubscribe line is always the last one. `fmt(ms)` writes a
// date in the venue's time zone (the page: Intl; the server: Utilities.formatDate).
function loopMessage(cfg, store, item, code, unsubUrl, fmt) {
  var g = store.guests[loopFind(store.guests, 'id', item.guest)];
  var c = store.codes[loopFind(store.codes, 'k', code)];
  var lang = loopLang(cfg, g.l);
  var t = loopT(cfg, lang);
  var reward = c.t === 'birthday' ? cfg.birthday.reward : c.t === 'friend' ? cfg.offer.friend_reward : cfg.offer.reward;
  var body = loopFill(item.kind === 'birthday' ? t.msg_birthday : t.msg_expiring, {
    name: g.n, venue: loopIn(cfg, cfg.venue, lang), reward: loopIn(cfg, reward, lang), code: code, date: fmt(Date.parse(c.exp)),
  });
  return body + '\n\n' + loopFill(t.unsub, { url: unsubUrl });
}

// ---------- the menu chat: picks from the menu data, the answer is a template filled with menu data only ----------

function loopWords(text) {
  if (typeof text !== 'string') return [];
  var low = text.slice(0, LOOP_QUESTION_MAX).toLowerCase().replace(/[’'ʼ`]/g, '');
  return low.match(/[\p{L}\p{N}]+/gu) || [];
}

// a crude stem good enough for a menu: the last two letters go (case endings), at least three stay
function loopStem(w) { return w.length <= 5 ? w.slice(0, 3) : w.slice(0, w.length - 2); }

function loopStems(text) {
  return loopWords(text).filter(function (w) { return w.length >= 2 && LOOP_STOP.indexOf(w) < 0 && !/^\d+$/.test(w); }).map(loopStem);
}

function loopSame(s, w) { return s === w || (Math.min(s.length, w.length) >= 4 && (s.indexOf(w) === 0 || w.indexOf(s) === 0)); }

// the question's stems that make one of `words` (every stem of a multi-word entry must be there); [] = no hit
function loopUsed(q, words) {
  var used = [];
  for (var i = 0; i < words.length; i += 1) {
    var ws = loopStems(words[i]);
    if (!ws.length) continue;
    var found = ws.map(function (w) { for (var k = 0; k < q.length; k += 1) if (loopSame(q[k], w)) return q[k]; return null; });
    if (found.indexOf(null) < 0) used = used.concat(found);
  }
  return used;
}

function loopHit(q, words) { return loopUsed(q, words).length > 0; }

// the dishes the question names best: the most question stems matching a dish's names and words (the stems that
// already named an allergen, a diet or «without» do not count: «риба» is an allergen question, not the salmon)
function loopDishes(cfg, lang, q) {
  var best = 0;
  var scored = cfg.items.map(function (it) {
    var stems = [];
    [it.names[lang] || '', it.names[cfg.lang]].concat((it.words && it.words[lang]) || []).forEach(function (w) { stems = stems.concat(loopStems(w)); });
    var score = q.filter(function (s) { return stems.some(function (w) { return loopSame(s, w); }); }).length;
    if (score > best) best = score;
    return { it: it, score: score };
  });
  if (!best) return [];
  return scored.filter(function (x) { return x.score === best; }).map(function (x) { return x.it; }).slice(0, 3);
}

function loopMoney(cfg, cents, lang) {
  var whole = cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace('.', ',');
  return whole + ' ' + loopIn(cfg, cfg.currency, lang);
}

function loopName2(item, lang, cfg) { return item.names[lang] || item.names[cfg.lang]; }

function loopAnswer(cfg, langIn, question) {
  var lang = loopLang(cfg, langIn);
  var t = loopT(cfg, lang);
  var unknown = { kind: 'unknown', text: t.unknown, items: [] };
  if (typeof question !== 'string' || question.length > LOOP_QUESTION_MAX * 4) return unknown;
  var q = loopStems(question);
  if (!q.length) return unknown;
  var names = function (list) { return list.map(function (it) { return loopName2(it, lang, cfg); }).join(', '); };
  var taken = [];
  var take = function (words) { var u = loopUsed(q, words); taken = taken.concat(u); return u.length > 0; };
  var al = cfg.allergens[lang] || {};
  var allergens = Object.keys(al).filter(function (id) { return take(al[id].words.concat([al[id].name])); });
  var dg = cfg.diets[lang] || {};
  var diets = Object.keys(dg).filter(function (id) { return take(dg[id].words.concat([dg[id].name])); });
  var chat = cfg.chat[lang] || { neg: [], pick: [] };
  var neg = take(chat.neg);
  var items = loopDishes(cfg, lang, q.filter(function (s) { return taken.indexOf(s) < 0; }));
  var lines = [];
  if (items.length && allergens.length) {
    items.forEach(function (it) {
      allergens.forEach(function (a) {
        var vals = { dish: loopName2(it, lang, cfg), allergen: al[a].name };
        if (!it.allergens) lines.push(loopFill(t.allergen_unknown, vals));
        else lines.push(loopFill(it.allergens.indexOf(a) >= 0 ? t.has : t.has_not, vals));
      });
    });
    return { kind: 'allergen', text: lines.join(' '), items: items.map(function (it) { return it.id; }) };
  }
  if (allergens.length) {
    var known = cfg.items.filter(function (it) { return !!it.allergens; });
    var some = cfg.items.length > known.length;
    allergens.forEach(function (a) {
      var list = neg
        ? known.filter(function (it) { return it.allergens.indexOf(a) < 0; })
        : known.filter(function (it) { return it.allergens.indexOf(a) >= 0; });
      var vals = { allergen: al[a].name, list: names(list) };
      if (neg) lines.push(loopFill(list.length ? t.free_list : t.free_none, vals));
      else if (list.length) lines.push(loopFill(t.contains_list, vals));
    });
    if (some) lines.push(t.others_unknown);
    return { kind: neg ? 'free' : 'contains', text: lines.join(' '), items: [] };
  }
  if (diets.length) {
    diets.forEach(function (d) {
      var list = cfg.items.filter(function (it) { return (it.diet || []).indexOf(d) >= 0; });
      lines.push(loopFill(list.length ? t.diet_list : t.diet_none, { diet: dg[d].name, list: names(list) }));
    });
    return { kind: 'diet', text: lines.join(' '), items: [] };
  }
  if (items.length) {
    items.forEach(function (it) {
      var note = it.notes[lang] || '';
      var vals = { dish: loopName2(it, lang, cfg), note: note, price: loopMoney(cfg, it.price[lang] || it.price[cfg.lang], lang) };
      var line = loopFill(note ? t.dish : t.dish_plain, vals);
      if (!it.allergens) line += ' ' + t.dish_allergens_unknown;
      else if (!it.allergens.length) line += ' ' + t.dish_no_allergens;
      else line += ' ' + loopFill(t.dish_allergens, { list: it.allergens.map(function (a) { return al[a] ? al[a].name : a; }).join(', ') });
      lines.push(line);
    });
    return { kind: 'dish', text: lines.join(' '), items: items.map(function (it) { return it.id; }) };
  }
  if (loopHit(q, chat.pick)) {
    var picks = cfg.items.filter(function (it) { return it.pick; });
    if (picks.length) return { kind: 'pick', text: loopFill(t.pick, { list: names(picks) }), items: picks.map(function (it) { return it.id; }) };
  }
  return unknown;
}

// A store from elsewhere (the browser's storage) is used only when its shape is exactly ours.
function loopValid(cfg, store) {
  if (!store || typeof store !== 'object' || store.v !== 1 || !Array.isArray(store.guests) || !Array.isArray(store.codes)) return false;
  if (!(typeof store.seq === 'number' && store.seq >= 1 && store.seq % 1 === 0) || !store.sent || typeof store.sent !== 'object') return false;
  if (store.guests.length > cfg.limits.guests_max || store.codes.length > cfg.limits.guests_max * 40) return false;
  var code = /^[A-Z0-9]{2,8}-[A-Z2-9]{6}$/;
  var iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
  var num = function (v) { return typeof v === 'number' && v >= 0 && v % 1 === 0 && v < 1e9; };
  var guestsOk = store.guests.every(function (g) {
    return g && typeof g === 'object' && /^g\d{1,6}$/.test(g.id) && loopName(g.n, cfg.limits.name_max) === g.n && !!loopContact(g.c) &&
      (g.ck === 'tel' || g.ck === 'email') && loopBirthday(g.b) !== null && cfg.langs.indexOf(g.l) >= 0 && iso.test(g.at) &&
      typeof g.cv === 'string' && (g.u === 0 || g.u === 1) && num(g.p) && num(g.v) && (g.r === '' || /^g\d{1,6}$/.test(g.r)) &&
      (g.rp === 0 || g.rp === 1) && code.test(g.f) && (g.tg === undefined || /^-?\d{1,20}$/.test(String(g.tg)));
  });
  var codesOk = store.codes.every(function (c) {
    return c && typeof c === 'object' && code.test(c.k) && /^g\d{1,6}$/.test(c.g) && LOOP_KINDS.indexOf(c.t) >= 0 && iso.test(c.at) &&
      iso.test(c.exp) && (c.used === '' || iso.test(c.used));
  });
  return guestsOk && codesOk;
}

/*! © ROAMA. All rights reserved. */
// TASK-0896: the smart queue + helper demo on a page. Runs after engine/queue-core.js and the guest loop's core (its
// loopAnswer, the chat from the price list only; build.mjs joins them) and next to the order demo's cart (tools/lead_demo
// engine/menu-cart.js, which fills the price list's hidden field). Local mode: the line, the master's screen, the
// owner's counts and the remembered guest all live in this browser (localStorage, one key per block) and NOTHING is
// sent anywhere; the bot's and the owner's Telegram messages are only shown. Chat questions are never stored. Every
// text goes in with textContent. Plain script, no library.
(function (root) {
  'use strict';
  var KEY = 'smart-queue:';
  var MAX_TALK = 12;

  function keep(get, key, value) {
    try {
      if (get) return root.localStorage.getItem(key);
      if (value === null) root.localStorage.removeItem(key);
      else root.localStorage.setItem(key, value);
    } catch (e) { /* private window, blocked storage: the demo still runs, it just forgets */ }
    return null;
  }

  function randomBytes(n) {
    var out = [];
    var c = root.crypto;
    if (c && c.getRandomValues) {
      var a = new Uint8Array(n);
      c.getRandomValues(a);
      for (var i = 0; i < n; i += 1) out.push(a[i]);
    }
    return out;
  }

  function fill(t, v) {
    return String(t).replace(/\{([a-z_]+)\}/g, function (all, k) { return Object.prototype.hasOwnProperty.call(v, k) ? String(v[k]) : all; });
  }

  // TASK-0904: a host page that offers window.viewFollow (our site) keeps the eye on the result of an action (it holds the block's
  // height, glides to the new screen); anywhere else the change just happens, as before
  function follow(target, opts) {
    var f = root.viewFollow;
    if (typeof f === 'function') { f(target, opts); return; }
    if (opts && opts.change) opts.change();
  }

  function attach(box) {
    var doc = box.ownerDocument;
    var data = JSON.parse(box.querySelector('script[data-smart-queue-config]').textContent);
    var cfg = data.cfg;
    var P = data.page;
    var lang = P.lang;
    var key = KEY + box.id;
    var q = function (sel) { return box.querySelector(sel); };
    var qa = function (sel) { return Array.prototype.slice.call(box.querySelectorAll(sel)); };

    function parts(ms) {
      try {
        var f = new Intl.DateTimeFormat('en-CA', { timeZone: P.timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
        var o = {};
        f.formatToParts(ms).forEach(function (p) { o[p.type] = p.value; });
        return { day: o.year + '-' + o.month + '-' + o.day, hour: Number(o.hour) % 24 };
      } catch (e) {
        var d = new Date(ms);
        return { day: d.toISOString().slice(0, 10), hour: d.getUTCHours() };
      }
    }

    var state = { store: qNew(parts(Date.now()).day), n: 0, token: '', step: 'start', lastOrder: '' };
    (function load() {
      var raw = keep(true, key);
      if (!raw) return;
      try {
        var s = JSON.parse(raw);
        if (s && qValid(cfg, s.store)) {
          state.store = s.store;
          state.n = typeof s.n === 'number' && qTicket(s.store, s.n) ? s.n : 0;
          state.token = typeof s.token === 'string' && qFind(s.store, s.token) ? s.token : '';
        }
      } catch (e) { /* not ours: start clean */ }
    })();

    function save() { keep(false, key, JSON.stringify({ store: state.store, n: state.n, token: state.token })); }

    function names(ids, pick) { return ids.map(pick).filter(Boolean).join(', '); }
    function itemName(id) { var i = qAt(cfg.items, 'id', id); return i >= 0 ? cfg.items[i].names[lang] : ''; }
    function masterName(id) { var i = qAt(cfg.masters, 'id', id); return i >= 0 ? cfg.masters[i].names[lang] : ''; }
    function allergenName(id) { return cfg.allergens[lang][id] ? cfg.allergens[lang][id].name : ''; }
    function me() { return qFind(state.store, state.token); }
    function myTicket() { return state.n ? qTicket(state.store, state.n) : null; }

    // a new day (the visitor came back tomorrow): the line starts again, his old number is gone
    function roll() {
      var day = parts(Date.now()).day;
      if (state.store.day === day) return;
      state.store = qRoll(state.store, day);
      state.n = 0;
      save();
    }

    // one phone screen at a time; the new screen's heading takes the focus (it is announced, the page stays put)
    function show(step, focus) {
      var swap = function () {
        state.step = step;
        qa('[data-step]').forEach(function (s) { s.hidden = s.getAttribute('data-step') !== step; });
        if (step === 'start') drawStart();
        if (step === 'ticket') drawTicket();
        if (step === 'helper') drawHelper();
        if (step === 'remember') drawRemember();
      };
      // a visitor's action (not the first draw): the phone keeps its height while the page glides to the new screen
      if (focus === false) swap();
      else follow(function () { return q('[data-step="' + step + '"]'); }, { hold: q('[data-step]').parentNode, change: swap, focus: false });
      if (focus !== false) {
        var head = q('[data-step="' + step + '"] .smart-queue__title');
        if (head) {
          head.setAttribute('tabindex', '-1');
          try { head.focus({ preventScroll: true }); } catch (e) { head.focus(); }
        }
      }
    }

    function back() {
      var t = myTicket();
      show(t && (t.s === 'wait' || t.s === 'called') ? 'ticket' : 'start');
    }

    // ---------- start: one QR, two modes; a remembered guest sees what we keep and his offers ----------
    function knownText(g) {
      var lines = [];
      if (g.m) lines.push(fill(P.known_master, { master: masterName(g.m) }));
      if (g.al.length) lines.push(fill(P.known_allergens, { list: names(g.al, allergenName) }));
      if (g.li.length) lines.push(fill(P.known_likes, { list: names(g.li, itemName) }));
      return lines.length ? lines.join(' ') : P.known_none;
    }
    function drawStart() {
      var g = me();
      q('[data-sq-known]').hidden = !g;
      if (!g) return;
      q('[data-sq-known-text]').textContent = knownText(g);
      var offers = hOffers(cfg, state.store, state.token, lang);
      var list = q('[data-sq-offers-list]');
      list.textContent = '';
      offers.forEach(function (o) { var li = doc.createElement('li'); li.textContent = o.text; list.appendChild(li); });
      q('[data-sq-offers]').hidden = offers.length === 0;
    }
    qa('[data-sq-forget]').forEach(function (b) {
      b.addEventListener('click', function () {
        var r = hForget(state.store, state.token);
        if (r.ok) state.store = r.store;
        state.token = '';
        save();
        drawAll();
        show('start');
        q('[data-sq-forgotten]').hidden = false;
      });
    });

    // ---------- join the line: no name, no phone ----------
    var join = q('[data-step="join"]');
    join.addEventListener('submit', function (event) {
      event.preventDefault();
      roll();
      var err = q('[data-err="join"]');
      err.hidden = true;
      var p = parts(Date.now());
      var r = qJoin(cfg, state.store, { want: join.elements.want.value, master: join.elements.master.value, token: state.token, lang: lang }, Date.now(), p.day, p.hour);
      if (!r.ok) { err.textContent = P.errors[r.error] || P.errors.random; err.hidden = false; return; }
      state.store = r.store;
      state.n = r.n;
      save();
      drawAll();
      show('ticket');
    });

    // ---------- the ticket: place, wait, «скоро», the bot's messages (shown, never sent) ----------
    var lastSaid = '';
    function drawTicket() {
      var t = myTicket();
      var st = t ? qStatus(cfg, state.store, t.n) : null;
      q('[data-sq-number]').textContent = t ? String(t.n) : '';
      var place = q('[data-sq-place]');
      var soon = q('[data-sq-soon]');
      var said = '';
      place.textContent = '';
      if (st && st.state === 'wait') {
        place.textContent = st.ahead === 0 && st.minutes === 0 ? P.ticket_next : fill(P.ticket_place, { ahead: st.ahead, minutes: st.minutes });
        if (st.soon) said = P.ticket_soon;
      } else if (st && st.state === 'called') said = fill(P.ticket_called, { master: masterName(st.master) });
      else if (st && st.state === 'done') said = P.ticket_done;
      else if (st) said = P.ticket_gone;
      // the live region speaks only when its text changes
      if (said !== lastSaid) { soon.textContent = said; lastSaid = said; }
      soon.classList.toggle('is-called', !!st && st.state === 'called');
      var notify = q('[data-sq-notify]');
      var on = !!t && t.nt === 1;
      notify.textContent = on ? P.notify_off : P.notify;
      notify.setAttribute('aria-pressed', on ? 'true' : 'false');
      notify.disabled = !st || (st.state !== 'wait' && st.state !== 'called');
      q('[data-sq-leave]').disabled = !st || st.state !== 'wait';
      drawBot();
    }
    // what is due goes «out» at once: here that means it is written into the drawn bot chat on this page
    function deliver() {
      qDue(cfg, state.store).forEach(function (item) {
        if (item.n !== state.n) return; // other guests' phones are not this one
        var text = qMessage(cfg, state.store, item);
        state.store = qSent(state.store, item.key, Date.now());
        state.bot = (state.bot || []).concat([text]).slice(-4);
      });
    }
    function drawBot() {
      var list = q('[data-sq-msgs]');
      list.textContent = '';
      (state.bot || []).forEach(function (text) { var li = doc.createElement('li'); li.className = 'smart-queue__msg'; li.textContent = text; list.appendChild(li); });
      q('[data-sq-bot]').hidden = !(state.bot && state.bot.length);
    }
    q('[data-sq-notify]').addEventListener('click', function () {
      var t = myTicket();
      if (!t) return;
      var r = qNotify(state.store, t.n, t.nt !== 1);
      if (!r.ok) return;
      state.store = r.store;
      if (t.nt === 1) state.bot = [];
      deliver();
      save();
      var button = q('[data-sq-notify]');
      follow(function () { return q('[data-sq-bot]').hidden ? q('[data-sq-soon]') : q('[data-sq-bot]'); }, { anchor: button, change: drawTicket, focus: false });
    });
    q('[data-sq-leave]').addEventListener('click', function () {
      var r = qLeave(cfg, state.store, state.n);
      if (r.ok) state.store = r.store;
      deliver();
      state.n = 0;
      state.bot = [];
      save();
      drawAll();
      show('start');
    });

    // ---------- the helper: the chat answers from the price list only; the order goes to the owner (shown) ----------
    var helper = q('[data-step="helper"]');
    var talk = q('[data-sq-talk]');
    var ask = q('[data-sq-ask]');
    function say(who, text, mine) {
      var li = doc.createElement('li');
      li.className = 'smart-queue__line-chat' + (mine ? ' smart-queue__line-chat--you' : '');
      var b = doc.createElement('b');
      b.textContent = who + ': ';
      li.appendChild(b);
      li.appendChild(doc.createTextNode(text));
      talk.appendChild(li);
      while (talk.children.length > MAX_TALK) talk.removeChild(talk.firstChild);
    }
    function sendQuestion() {
      var text = ask.value.trim();
      if (!text) { ask.focus(); return; }
      follow(function () { return talk.lastElementChild; }, { focus: false, change: function () {
        say(P.chat_you, text.slice(0, 300), true);
        say(P.chat_bot, loopAnswer(cfg, lang, text).text, false);
      } });
      ask.value = '';
      try { ask.focus({ preventScroll: true }); } catch (e) { ask.focus(); }
    }
    q('[data-sq-ask-send]').addEventListener('click', sendQuestion);
    ask.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); sendQuestion(); }
    });
    // a remembered guest: «як зазвичай» first, and his allergens marked on the price list
    function drawHelper() {
      var g = me();
      if (g && g.li.length && !talk.children.length) say(P.chat_bot, fill(P.chat_usual, { list: names(g.li, itemName) }), false);
      qa('[data-sq-allergy]').forEach(function (m) { m.parentNode.removeChild(m); });
      if (!g || !g.al.length) return;
      qa('[data-menu-item]').forEach(function (li) {
        var i = qAt(cfg.items, 'id', li.getAttribute('data-menu-item'));
        if (i < 0 || !cfg.items[i].allergens) return;
        var hit = g.al.filter(function (a) { return cfg.items[i].allergens.indexOf(a) >= 0; });
        if (!hit.length) return;
        var mark = doc.createElement('span');
        mark.className = 'smart-queue__allergy';
        mark.setAttribute('data-sq-allergy', '');
        mark.textContent = fill(P.allergy_mark, { list: names(hit, allergenName) });
        var name = li.querySelector('.menu-demo__name');
        if (name && name.nextSibling) li.insertBefore(mark, name.nextSibling);
        else li.appendChild(mark);
      });
    }
    // «<name> × <qty>; …» (menu-cart.js wire format) -> [{id, qty}] by the price list's own names
    function lines(wire) {
      var out = [];
      String(wire).split('; ').forEach(function (part) {
        var m = /^(.+) × (\d{1,2})$/.exec(part);
        if (!m) return;
        cfg.items.forEach(function (it) { if (it.names[lang] === m[1]) out.push({ id: it.id, qty: Number(m[2]) }); });
      });
      return out;
    }
    helper.addEventListener('submit', function (event) {
      event.preventDefault();
      var wire = helper.querySelector('[data-menu-demo-value]').value;
      if (!wire) return; // the cart's own guard said what is missing
      var t = myTicket();
      var r = qOrder(cfg, state.store, t ? t.n : 0, lines(wire), lang);
      if (!r.ok) return;
      state.store = r.store;
      state.lastOrder = lines(wire).map(function (l) { return l.id; });
      save();
      helper.reset();
      q('[data-sq-owner-msg]').textContent = r.text;
      q('[data-sq-remember-go]').textContent = me() ? P.remember_update : P.remember_offer;
      drawAll();
      show('ordered');
    });

    // ---------- remember: only after the guest's yes; offers need their own yes ----------
    var remember = q('[data-step="remember"]');
    function drawRemember() {
      var g = me();
      var t = myTicket();
      remember.reset();
      remember.elements.master.value = g ? g.m : t && t.m ? t.m : '';
      qa('[name="al"]').forEach(function (b) { b.checked = !!g && g.al.indexOf(b.value) >= 0; });
      qa('[name="li"]').forEach(function (b) { b.checked = !!g && g.li.indexOf(b.value) >= 0; });
      qa('[data-step="remember"] [data-err]').forEach(function (e) { e.hidden = true; });
      remember.elements.consent.removeAttribute('aria-invalid');
    }
    remember.addEventListener('submit', function (event) {
      event.preventDefault();
      var f = remember.elements;
      var picked = function (name) { return qa('[name="' + name + '"]').filter(function (b) { return b.checked; }).map(function (b) { return b.value; }); };
      var r = hRemember(cfg, state.store, {
        consent: f.consent.checked === true, offers: f.offers.checked === true, master: f.master.value, allergens: picked('al'), likes: picked('li'), ticket: state.n || undefined,
      }, Date.now(), randomBytes(24), state.token);
      var slot = r.ok ? null : q(r.error === 'consent' ? '[data-err="consent"]' : '[data-err="remember"]');
      qa('[data-step="remember"] [data-err]').forEach(function (e) { e.hidden = true; });
      if (!r.ok) {
        slot.textContent = P.errors[r.error] || P.errors.random;
        slot.hidden = false;
        if (r.error === 'consent') { f.consent.setAttribute('aria-invalid', 'true'); f.consent.focus(); }
        return;
      }
      f.consent.removeAttribute('aria-invalid');
      state.store = r.store;
      state.token = r.token;
      save();
      q('[data-sq-remembered-text]').textContent = knownText(me());
      drawAll();
      show('remembered');
    });

    qa('[data-sq-back]').forEach(function (b) { b.addEventListener('click', back); });
    qa('[data-go]').forEach(function (b) {
      b.addEventListener('click', function () {
        q('[data-sq-forgotten]').hidden = true;
        show(b.getAttribute('data-go'));
      });
    });

    // ---------- the master's screen: «Наступний», a walk-in, «Не прийшов» ----------
    var out = q('[data-sq-master-out]');
    qa('[data-sq-next]').forEach(function (b) {
      b.addEventListener('click', function () {
        roll();
        var m = b.getAttribute('data-sq-next');
        var r = qNext(cfg, state.store, m, Date.now());
        if (!r.ok) return;
        state.store = r.store;
        follow(out, { anchor: b, focus: false, change: function () {
          out.textContent = r.called ? fill(P.master_ok, { master: masterName(m), n: r.called }) : fill(P.master_none, { master: masterName(m) });
          deliver();
          save();
          drawAll();
        } });
      });
    });
    q('[data-sq-walkin]').addEventListener('click', function () {
      roll();
      var p = parts(Date.now());
      var r = qJoin(cfg, state.store, { lang: lang }, Date.now(), p.day, p.hour);
      out.textContent = r.ok ? '' : P.errors[r.error] || P.errors.random;
      if (!r.ok) return;
      state.store = r.store;
      save();
      var walkin = q('[data-sq-walkin]');
      follow(function () { return q('[data-sq-line]').lastElementChild || q('[data-sq-line-none]'); }, { anchor: walkin, change: drawAll, focus: false });
    });
    function drawLine() {
      var list = q('[data-sq-line]');
      list.textContent = '';
      var open = state.store.tickets.filter(function (t) { return t.s === 'wait' || t.s === 'called'; });
      open.forEach(function (t) {
        var li = doc.createElement('li');
        li.className = 'smart-queue__ticket' + (t.s === 'called' ? ' is-called' : '') + (t.n === state.n ? ' is-mine' : '');
        var head = doc.createElement('p');
        var b = doc.createElement('b');
        b.textContent = '№ ' + t.n;
        head.appendChild(b);
        var bits = [t.w ? itemName(t.w) : '', t.s === 'called' ? fill(P.called_by, { master: masterName(t.m) }) : t.m ? fill(P.line_for, { master: masterName(t.m) }) : P.line_any,
          t.s === 'called' ? P.line_called : P.line_wait].filter(Boolean);
        head.appendChild(doc.createTextNode(' · ' + bits.join(' · ')));
        li.appendChild(head);
        var gone = doc.createElement('button');
        gone.type = 'button';
        gone.className = 'button button--ghost smart-queue__small';
        gone.textContent = P.noshow;
        gone.setAttribute('aria-label', P.noshow + ': № ' + t.n);
        gone.addEventListener('click', function () {
          var r = qNoShow(cfg, state.store, t.n, Date.now());
          if (!r.ok) return;
          state.store = r.store;
          deliver();
          save();
          // the pressed row is gone: the list itself stays where it was under the finger
          follow(null, { anchor: list, change: drawAll, scroll: false });
        });
        li.appendChild(gone);
        list.appendChild(li);
      });
      q('[data-sq-line-none]').hidden = open.length > 0;
    }

    // ---------- the owner's counts ----------
    function drawStats() {
      var st = qStats(cfg, state.store, parts(Date.now()).day);
      var dl = q('[data-sq-nums]');
      dl.textContent = '';
      [[P.n_today, st.today], [P.n_served, st.served], [P.n_noshow, st.noshow], [P.n_wait, fill(P.minutes, { n: st.avg_wait })],
        [P.n_members, st.members], [P.n_repeat, st.repeat], [P.n_offers, st.offers_ok]].forEach(function (row) {
        var div = doc.createElement('div');
        var dt = doc.createElement('dt');
        dt.textContent = row[0];
        var dd = doc.createElement('dd');
        dd.textContent = String(row[1]);
        div.appendChild(dt);
        div.appendChild(dd);
        dl.appendChild(div);
      });
      var hours = q('[data-sq-hours]');
      hours.textContent = '';
      // the opening hours, widened to any hour that has numbers (a visitor trying the demo at night)
      var max = 0;
      var from = cfg.hours.open;
      var to = cfg.hours.close;
      for (var h = 0; h < 24; h += 1) {
        max = Math.max(max, st.hours[h]);
        if (st.hours[h] && h < from) from = h;
        if (st.hours[h] && h >= to) to = h + 1;
      }
      for (var k = from; k < to && max > 0; k += 1) {
        var li = doc.createElement('li');
        li.className = 'smart-queue__hour';
        var label = doc.createElement('span');
        label.textContent = (k < 10 ? '0' : '') + k + ':00';
        var bar = doc.createElement('span');
        bar.className = 'smart-queue__bar';
        bar.setAttribute('aria-hidden', 'true');
        bar.style.setProperty('--sq-share', String(st.hours[k] / max));
        var count = doc.createElement('span');
        count.textContent = String(st.hours[k]);
        li.appendChild(label);
        li.appendChild(bar);
        li.appendChild(count);
        hours.appendChild(li);
      }
      q('[data-sq-hours-none]').hidden = max > 0;
      var top = q('[data-sq-top]');
      top.textContent = '';
      st.top.forEach(function (x) { var li = doc.createElement('li'); li.textContent = itemName(x.id) + ': ' + x.count; top.appendChild(li); });
      q('[data-sq-top-none]').hidden = st.top.length > 0;
    }

    function drawAll() {
      drawLine();
      drawStats();
      if (state.step === 'ticket') drawTicket();
      if (state.step === 'start') drawStart();
    }

    q('[data-sq-reset]').addEventListener('click', function () {
      state = { store: qNew(parts(Date.now()).day), n: 0, token: '', step: 'start', lastOrder: '', bot: [] };
      keep(false, key, null);
      talk.textContent = '';
      out.textContent = '';
      lastSaid = '';
      drawAll();
      show('start');
    });

    roll();
    drawAll();
    show(myTicket() && (myTicket().s === 'wait' || myTicket().s === 'called') ? 'ticket' : 'start', false);
    box.setAttribute('data-smart-queue-ready', '');
  }

  function init(doc) {
    Array.prototype.forEach.call(doc.querySelectorAll('[data-smart-queue]'), function (box) {
      if (box.hasAttribute('data-smart-queue-ready')) return;
      attach(box);
    });
  }

  root.SmartQueue = { init: init };
  if (root.document) {
    var start = function () { init(root.document); };
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start);
    else start();
  }
})(typeof window !== 'undefined' ? window : globalThis);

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
