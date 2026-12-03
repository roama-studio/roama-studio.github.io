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
// TASK-0881: the guest return loop demo on a page. Runs after engine/loop-core.js (build.mjs joins them) and next to
// the order demo's cart (tools/lead_demo engine/menu-cart.js, which fills the menu's hidden field). Local mode: the
// whole loop lives in this browser (localStorage, one key per block) and NOTHING is sent anywhere; the reminders are
// shown as the messages the venue would send. The chat questions are never stored. Every text goes in with
// textContent. Plain script, no library.
(function (root) {
  'use strict';
  var DAY = 86400000;
  var KEY = 'guest-loop:';
  var MAX_TALK = 12;

  function store(get, key, value) {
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
    var data = JSON.parse(box.querySelector('script[data-guest-loop-config]').textContent);
    var cfg = data.cfg;
    var P = data.page;
    var lang = P.lang;
    var key = KEY + box.id;
    var q = function (sel) { return box.querySelector(sel); };
    var qa = function (sel) { return Array.prototype.slice.call(box.querySelectorAll(sel)); };
    var state = { store: loopNew(), shift: 0, me: '', code: '', step: 'offer', ref: '' };

    (function load() {
      var raw = store(true, key);
      if (!raw) return;
      try {
        var s = JSON.parse(raw);
        if (s && loopValid(cfg, s.store) && typeof s.shift === 'number' && s.shift >= 0 && s.shift <= 3650 && s.shift % 1 === 0) {
          state.store = s.store;
          state.shift = s.shift;
          state.me = typeof s.me === 'string' && loopFind(s.store.guests, 'id', s.me) >= 0 ? s.me : '';
          state.code = typeof s.code === 'string' && loopFind(s.store.codes, 'k', s.code) >= 0 ? s.code : '';
        }
      } catch (e) { /* not ours: start clean */ }
    })();

    function save() {
      store(false, key, JSON.stringify({ store: state.store, shift: state.shift, me: state.me, code: state.code }));
    }

    function now() { return Date.now() + state.shift * DAY; }

    function ymd(ms) {
      try {
        return new Intl.DateTimeFormat('en-CA', { timeZone: P.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);
      } catch (e) { return new Date(ms).toISOString().slice(0, 10); }
    }

    function date(ms) {
      try {
        return new Intl.DateTimeFormat(lang === 'uk' ? 'uk-UA' : lang, { timeZone: P.timezone, day: '2-digit', month: '2-digit', year: 'numeric' }).format(ms);
      } catch (e) { return new Date(ms).toISOString().slice(0, 10); }
    }

    // one screen of the phone at a time; the new screen's heading takes the focus (it is announced, the page stays put)
    function show(step, focus) {
      var swap = function () {
        state.step = step;
        qa('[data-step]').forEach(function (s) { s.hidden = s.getAttribute('data-step') !== step; });
        if (step === 'code') drawCode();
        if (step === 'done') drawDone();
        if (step === 'later') drawLater();
      };
      // a visitor's action (not the first draw): the phone keeps its height while the page glides to the new screen
      if (focus === false) swap();
      else follow(function () { return q('[data-step="' + step + '"]'); }, { hold: q('[data-step]').parentNode, change: swap, focus: false });
      if (focus !== false) {
        var head = q('[data-step="' + step + '"] .guest-loop__title');
        if (head) {
          head.setAttribute('tabindex', '-1');
          try { head.focus({ preventScroll: true }); } catch (e) { head.focus(); }
        }
      }
    }

    // ---------- the offer and the consent form ----------
    var join = q('[data-step="join"]');
    function errs(which, text) {
      var slot = q('[data-err="' + which + '"]');
      if (!slot) slot = q('[data-err="form"]');
      slot.textContent = text;
      slot.hidden = false;
      var input = which === 'birthday' ? join.elements.bday_d : join.elements[which];
      if (input && input.setAttribute) input.setAttribute('aria-invalid', 'true');
      if (input && input.focus) input.focus();
    }
    function clearErrs() {
      qa('[data-err]').forEach(function (e) { e.hidden = true; e.textContent = ''; });
      qa('[aria-invalid]').forEach(function (e) { e.removeAttribute('aria-invalid'); });
    }
    join.addEventListener('submit', function (event) {
      event.preventDefault();
      clearErrs();
      var f = join.elements;
      var d = f.bday_d.value;
      var m = f.bday_m.value;
      if ((d && !m) || (!d && m)) { errs('birthday', P.errors.birthday); return; }
      var r = loopJoin(cfg, state.store, {
        consent: f.consent.checked === true, name: f.name.value, contact: f.contact.value,
        birthday: d && m ? m + '-' + d : '', ref: f.ref.value.trim(), lang: lang,
      }, now(), randomBytes(24));
      if (!r.ok) { errs(r.error, P.errors[r.error] || P.errors.random); return; }
      state.store = r.store;
      state.me = r.guest;
      state.code = r.code;
      save();
      join.reset();
      drawStaff();
      show('code');
    });

    function drawCode() {
      var c = state.store.codes[loopFind(state.store.codes, 'k', state.code)];
      q('[data-loop-code]').textContent = c ? c.k : '';
      q('[data-loop-until]').textContent = c ? fill(P.code_until, { date: date(Date.parse(c.exp)) }) : '';
    }

    // ---------- the menu: the order demo's cart fills the hidden field; the chat answers from the menu data ----------
    var menu = q('[data-step="menu"]');
    var talk = q('[data-loop-talk]');
    var ask = q('[data-loop-ask]');
    function say(who, text, mine) {
      var li = doc.createElement('li');
      li.className = 'guest-loop__line' + (mine ? ' guest-loop__line--you' : '');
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
    q('[data-loop-ask-send]').addEventListener('click', sendQuestion);
    ask.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); sendQuestion(); }
    });

    // «<name> × <qty>; …» (menu-cart.js wire format) -> cents, by the menu's own prices (unknown names count 0)
    function cents(wire) {
      var sum = 0;
      String(wire).split('; ').forEach(function (part) {
        var m = /^(.+) × (\d{1,2})$/.exec(part);
        if (!m) return;
        cfg.items.forEach(function (it) { if (it.names[lang] === m[1]) sum += it.price[lang] * Number(m[2]); });
      });
      return sum;
    }
    var lastOrder = null;
    menu.addEventListener('submit', function (event) {
      event.preventDefault();
      var wire = menu.querySelector('[data-menu-demo-value]').value;
      if (!wire) return; // the cart's own guard said what is missing
      var r = loopOrder(cfg, state.store, state.me, cents(wire), now(), lang);
      if (!r.ok) return;
      state.store = r.store;
      lastOrder = r;
      save();
      menu.reset();
      drawStaff();
      show('done');
    });

    function guest() { var i = loopFind(state.store.guests, 'id', state.me); return i >= 0 ? state.store.guests[i] : null; }

    function drawDone() {
      var g = guest();
      var pts = q('[data-loop-points]');
      pts.textContent = g ? fill(P.points_got, { points: lastOrder ? lastOrder.points : 0, total: g.p }) : P.points_none;
      var friend = q('[data-loop-friend]');
      friend.hidden = !g;
      if (g) q('[data-loop-friend-text]').textContent = fill(P.friend_text, { code: g.f, reward: cfg.offer.friend_reward[lang], points: cfg.points.referral });
    }

    // ---------- the reminders: the same core, run forward over a copy (nothing is sent, nothing is kept) ----------
    function drawLater() {
      var list = q('[data-loop-msgs]');
      list.textContent = '';
      var none = q('[data-loop-msgs-none]');
      var g = guest();
      var found = 0;
      if (g) {
        var sim = JSON.parse(JSON.stringify(state.store));
        var start = now();
        for (var d = 0; d <= 400 && found < 3; d += 1) {
          var t = start + d * DAY;
          loopDue(cfg, sim, t, ymd(t)).forEach(function (item) {
            if (item.guest !== g.id || found >= 3) return;
            var r = loopDeliver(cfg, sim, item, t, randomBytes(24));
            if (!r.ok) return;
            sim = r.store;
            var li = doc.createElement('li');
            li.className = 'guest-loop__msg';
            var when = doc.createElement('p');
            when.className = 'guest-loop__when';
            when.textContent = (d === 0 ? P.later_today : fill(P.later_day, { days: d })) + ' · ' + date(t);
            var text = doc.createElement('p');
            text.className = 'guest-loop__msg-text';
            text.textContent = loopMessage(cfg, sim, item, r.code, P.unsub_demo, date);
            li.appendChild(when);
            li.appendChild(text);
            list.appendChild(li);
            found += 1;
          });
        }
      }
      none.hidden = found > 0;
      // a guest with only a phone: no SMS, so a real venue reaches him only if he links its Telegram bot
      q('[data-loop-no-channel]').hidden = !(g && found > 0 && loopTo(cfg, g).why === 'no_channel');
    }

    q('[data-loop-again]').addEventListener('click', function () {
      // the next guest on this phone; the last guest's share code waits in «Код друга» to show «bring a friend»
      var g = guest();
      state.me = '';
      state.code = '';
      save();
      if (g) join.elements.ref.value = g.f;
      show('offer');
    });

    qa('[data-go]').forEach(function (b) {
      b.addEventListener('click', function () { show(b.getAttribute('data-go')); });
    });

    // ---------- the staff screen: redeem a code, the guests (like the mini-CRM list), the demo clock ----------
    var redeem = q('[data-loop-redeem]');
    redeem.addEventListener('submit', function (event) {
      event.preventDefault();
      var out = q('[data-loop-redeem-out]');
      var r = loopRedeem(cfg, state.store, redeem.elements.code.value, now());
      var button = redeem.querySelector('[type="submit"]');
      follow(out, { anchor: button, focus: false, change: function () {
        out.classList.toggle('is-error', !r.ok);
        if (!r.ok) { out.textContent = P.staff_err[r.error] || P.staff_err.unknown; return; }
        state.store = r.store;
        save();
        var g = state.store.guests[loopFind(state.store.guests, 'id', r.guest)];
        out.textContent = fill(P.staff_ok, { kind: P.staff_kinds[r.kind], name: g.n, points: r.points }) +
          (r.referrer_points ? ' ' + fill(P.staff_ref, { points: r.referrer_points }) : '');
        redeem.reset();
        drawStaff();
      } });
    });

    function drawStaff() {
      var list = q('[data-loop-guests]');
      list.textContent = '';
      var t = now();
      state.store.guests.forEach(function (g) {
        var li = doc.createElement('li');
        li.className = 'guest-loop__guest';
        var head = doc.createElement('p');
        head.className = 'guest-loop__guest-head';
        var name = doc.createElement('b');
        name.textContent = g.n;
        head.appendChild(name);
        head.appendChild(doc.createTextNode(' · ' + P.staff_points + ': ' + g.p + ' · ' + P.staff_visits + ': ' + g.v + (g.u ? ' · ' + P.staff_unsub : '')));
        li.appendChild(head);
        state.store.codes.forEach(function (c) {
          if (c.g !== g.id) return;
          var line = doc.createElement('p');
          line.className = 'guest-loop__guest-code';
          var status = c.used ? P.staff_code_used : t > Date.parse(c.exp) ? P.staff_code_expired : fill(P.staff_code_open, { date: date(Date.parse(c.exp)) });
          line.textContent = c.k + ' — ' + P.staff_kinds[c.t] + ', ' + status;
          li.appendChild(line);
        });
        list.appendChild(li);
      });
      q('[data-loop-guests-none]').hidden = state.store.guests.length > 0;
      q('[data-loop-time]').textContent = fill(P.staff_time_now, { days: state.shift });
    }

    q('[data-loop-time-add]').addEventListener('click', function () {
      state.shift = Math.min(state.shift + 7, 3650);
      save();
      follow(null, { anchor: q('[data-loop-time-add]'), scroll: false, change: function () {
        drawStaff();
        if (state.step === 'code') drawCode();
      } });
    });
    q('[data-loop-time-reset]').addEventListener('click', function () { state.shift = 0; save(); drawStaff(); });
    q('[data-loop-reset]').addEventListener('click', function () {
      state = { store: loopNew(), shift: 0, me: '', code: '', step: 'offer', ref: '' };
      store(false, key, null);
      talk.textContent = '';
      q('[data-loop-redeem-out]').textContent = '';
      join.reset();
      drawStaff();
      show('offer');
    });

    drawStaff();
    show(state.code ? 'code' : 'offer', false);
    box.setAttribute('data-guest-loop-ready', '');
  }

  function init(doc) {
    Array.prototype.forEach.call(doc.querySelectorAll('[data-guest-loop]'), function (box) {
      if (box.hasAttribute('data-guest-loop-ready')) return;
      attach(box);
    });
  }

  root.GuestLoop = { init: init };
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
