/*! © ROAMA. All rights reserved. */
// TASK-0834: the free windows of a «slot» field (online booking with a master). ONE source for both sides: build.mjs
// puts this file into the Apps Script (Code.gs, the server decides) and in front of booking.js (the browser shows the
// same windows when it cannot ask the server, e.g. a local preview). Plain ES5, no library, no clock of its own:
// `fmt(ms, tz)` gives the wall clock «yyyy-MM-dd HH:mm» of an instant in a time zone (Apps Script:
// Utilities.formatDate; a browser: Intl.DateTimeFormat).
//
// booking (the field's config): timezone, step_minutes, days_ahead, lead_minutes, hours {mon: ["10:00", "19:00"], …,
// sun: null}, services [{id, minutes, …}]. busy: [[start ms, end ms], …] of the bookings that hold a time.
// A window of service S on day D at time T: D is one of the next days_ahead local days (today first), the master works
// that weekday, T steps from the opening time by step_minutes, T + S.minutes ends by the closing time, it starts at
// least lead_minutes from now and it overlaps no busy time.
var LD_SLOT_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];

function ldSlotMinutes(hhmm) {
  var hit = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(String(hhmm));
  return hit ? Number(hit[1]) * 60 + Number(hit[2]) : -1;
}

function ldSlotHhmm(minutes) {
  var h = Math.floor(minutes / 60);
  var m = minutes % 60;
  return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
}

// «yyyy-MM-dd HH:mm» read as if it were UTC (only to measure the zone's offset)
function ldSlotAsUtc(text) {
  var p = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(String(text));
  return p ? Date.UTC(Number(p[1]), Number(p[2]) - 1, Number(p[3]), Number(p[4]), Number(p[5])) : NaN;
}

// The instant of a local wall-clock time in the zone (two passes settle a daylight-saving change).
function ldSlotInstant(date, minutes, tz, fmt) {
  var guess = ldSlotAsUtc(date + ' 00:00') + minutes * 60000;
  var first = guess - (ldSlotAsUtc(fmt(guess, tz)) - guess);
  return guess - (ldSlotAsUtc(fmt(first, tz)) - first);
}

function ldSlotNextDay(date) {
  var t = ldSlotAsUtc(date + ' 00:00') + 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

function ldSlotService(booking, id) {
  for (var i = 0; i < booking.services.length; i += 1) if (booking.services[i].id === id) return booking.services[i];
  return null;
}

// [{d: 'yyyy-MM-dd', t: ['10:00', …]}] - only days with at least one window.
function ldSlotsFree(booking, serviceId, now, busy, fmt) {
  var svc = ldSlotService(booking, serviceId);
  if (!svc) return [];
  var out = [];
  var date = fmt(now, booking.timezone).slice(0, 10);
  var earliest = now + booking.lead_minutes * 60000;
  for (var day = 0; day < booking.days_ahead; day += 1, date = ldSlotNextDay(date)) {
    var hours = booking.hours[LD_SLOT_DAYS[new Date(ldSlotAsUtc(date + ' 00:00')).getUTCDay()]];
    if (!hours) continue;
    var open = ldSlotMinutes(hours[0]);
    var close = ldSlotMinutes(hours[1]);
    var times = [];
    for (var t = open; t + svc.minutes <= close; t += booking.step_minutes) {
      var start = ldSlotInstant(date, t, booking.timezone, fmt);
      var end = start + svc.minutes * 60000;
      if (start < earliest) continue;
      var taken = false;
      for (var b = 0; b < busy.length && !taken; b += 1) taken = start < busy[b][1] && busy[b][0] < end;
      if (!taken) times.push(ldSlotHhmm(t));
    }
    if (times.length) out.push({ d: date, t: times });
  }
  return out;
}

// The page sends «<service id>|yyyy-MM-dd|HH:mm»; null = not that shape.
function ldSlotParse(value) {
  var hit = /^([a-z0-9-]{1,30})\|(\d{4}-\d{2}-\d{2})\|((?:[01][0-9]|2[0-3]):[0-5][0-9])$/.exec(String(value));
  return hit ? { service: hit[1], date: hit[2], time: hit[3] } : null;
}

// Is it one of the free windows right now? Then {service, start, end}; else null.
function ldSlotPick(booking, value, now, busy, fmt) {
  var p = ldSlotParse(value);
  if (!p) return null;
  var svc = ldSlotService(booking, p.service);
  if (!svc) return null;
  var days = ldSlotsFree(booking, p.service, now, busy, fmt);
  for (var i = 0; i < days.length; i += 1) {
    if (days[i].d !== p.date || days[i].t.indexOf(p.time) < 0) continue;
    var start = ldSlotInstant(p.date, ldSlotMinutes(p.time), booking.timezone, fmt);
    return { service: svc, date: p.date, time: p.time, start: start, end: start + svc.minutes * 60000 };
  }
  return null;
}

// «01.12.2026, 10:00–10:45» (the master's local time)
function ldSlotWhen(pick) {
  var d = pick.date.split('-');
  return d[2] + '.' + d[1] + '.' + d[0] + ', ' + pick.time + '–' + ldSlotHhmm(ldSlotMinutes(pick.time) + pick.service.minutes);
}

// The wall clock of an instant in a zone with the standard Intl API (browsers, Node): «yyyy-MM-dd HH:mm».
function ldSlotIntlFmt(ms, tz) {
  var parts = {};
  new Intl.DateTimeFormat('en-CA', {
    timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ms)).forEach(function (x) { parts[x.type] = x.value; });
  return parts.year + '-' + parts.month + '-' + parts.day + ' ' + parts.hour + ':' + parts.minute;
}

/*! © ROAMA. All rights reserved. */
// TASK-0834: the booking part of a «slot» field of the lead form template (online booking with a master). Plain
// script, no library. build.mjs serves engine/slots.js in front of this file (one file, booking.js on the page), so
// ldSlotsFree / ldSlotIntlFmt are the very functions the Apps Script decides with. The markup and its data
// (<script type="application/json" data-book-config>) come from build.mjs. The visitor picks a service, a day and a
// time; the free windows come from the web app (GET ?slots=<service>), the hidden field gets «<service>|<day>|<time>»
// and the server checks it again under its lock (a window taken meanwhile = the form's «slot» error: the windows
// reload). A local preview (no web app address yet) shows the windows of an empty calendar. Every text goes in with
// textContent.
(function (root) {
  'use strict';

  var PLACEHOLDER = 'PASTE_WEB_APP_URL';

  function dayLabel(cfg, date) {
    var d = date.split('-');
    var wd = new Date(Date.UTC(Number(d[0]), Number(d[1]) - 1, Number(d[2]))).getUTCDay();
    return cfg.texts.days[wd] + ' ' + d[2] + '.' + d[1];
  }

  // TASK-0904: a host page that offers window.viewFollow (our site) keeps the eye on the result of an action (it holds the block's
  // height, keeps the pressed button under the finger, glides to the result); anywhere else the change just happens
  function follow(target, opts) {
    var f = root.viewFollow;
    if (typeof f === 'function') { f(target, opts); return; }
    if (opts && opts.change) opts.change();
  }

  function attach(box) {
    var doc = box.ownerDocument;
    var win = doc.defaultView || root;
    var form = box.closest('form');
    var cfg = JSON.parse(box.querySelector('script[data-book-config]').textContent);
    var lead = form ? JSON.parse(form.querySelector('script[data-lead-demo-config]').textContent) : {};
    var endpoint = String(lead.endpoint || '');
    var preview = endpoint === '' || endpoint.indexOf(PLACEHOLDER) >= 0;
    var field = box.querySelector('[data-book-value]');
    var daysBox = box.querySelector('[data-book-days]');
    var timesBox = box.querySelector('[data-book-times]');
    var status = box.querySelector('[data-book-status]');
    var chosen = box.querySelector('[data-book-chosen]');
    var need = box.querySelector('[data-book-need]');
    var state = { service: '', days: [], day: '', time: '', ask: 0 };

    function button(cls, text, pressed, label) {
      var b = doc.createElement('button');
      b.type = 'button';
      b.className = cls;
      b.textContent = text;
      b.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      if (label) b.setAttribute('aria-label', label);
      return b;
    }

    function serviceOf(id) {
      for (var i = 0; i < cfg.booking.services.length; i += 1) if (cfg.booking.services[i].id === id) return cfg.booking.services[i];
      return null;
    }

    function draw() {
      daysBox.textContent = '';
      timesBox.textContent = '';
      state.days.forEach(function (d) {
        var b = button('book-demo__chip', dayLabel(cfg, d.d), d.d === state.day);
        b.setAttribute('data-book-day', d.d);
        daysBox.appendChild(b);
      });
      var day = null;
      state.days.forEach(function (d) { if (d.d === state.day) day = d; });
      if (day) {
        day.t.forEach(function (t) {
          var b = button('book-demo__chip book-demo__chip--time', t, t === state.time, dayLabel(cfg, day.d) + ', ' + t);
          b.setAttribute('data-book-time', t);
          timesBox.appendChild(b);
        });
      }
      var svc = serviceOf(state.service);
      var ready = !!(svc && day && state.time && day.t.indexOf(state.time) >= 0);
      field.value = ready ? state.service + '|' + state.day + '|' + state.time : '';
      chosen.textContent = ready ? cfg.texts.chosen + ': ' + svc.name + ', ' + dayLabel(cfg, state.day) + ', ' + state.time : '';
      chosen.hidden = !ready;
      if (ready) need.hidden = true;
    }

    function load() {
      if (!state.service) return;
      var ask = (state.ask += 1);
      status.textContent = cfg.texts.loading;
      var got = function (days) {
        if (ask !== state.ask) return; // an older answer after a newer choice
        state.days = Array.isArray(days) ? days : [];
        var keep = state.days.some(function (d) { return d.d === state.day; });
        if (!keep) { state.day = state.days.length ? state.days[0].d : ''; state.time = ''; }
        // the windows of the chosen service are the result: the view follows them (or the «none» line)
        follow(function () { return state.days.length ? timesBox : status; }, { anchor: box.querySelector('[data-book-service]:checked'), focus: false, change: function () {
          status.textContent = state.days.length ? '' : cfg.texts.none;
          draw();
        } });
      };
      if (preview) {
        got(ldSlotsFree(cfg.booking, state.service, Date.now(), [], ldSlotIntlFmt));
        return;
      }
      win.fetch(endpoint + '?slots=' + encodeURIComponent(state.service), { credentials: 'omit' })
        .then(function (res) { return res.json(); })
        .then(function (data) {
          if (data && data.ok) got(data.days);
          else if (ask === state.ask) { status.textContent = cfg.texts.failed; state.days = []; draw(); }
        })
        .catch(function () { if (ask === state.ask) { status.textContent = cfg.texts.failed; state.days = []; draw(); } });
    }

    box.addEventListener('change', function (event) {
      var input = event.target;
      if (!input.matches || !input.matches('[data-book-service]')) return;
      state.service = input.value;
      state.time = '';
      load();
    });

    box.addEventListener('click', function (event) {
      var b = event.target.closest('[data-book-day], [data-book-time]');
      if (!b) return;
      // the chips are drawn anew: the pressed one stays under the finger, the view follows what it changed
      var noScroll = function (el) { if (el) { try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); } } };
      if (b.hasAttribute('data-book-day')) {
        state.day = b.getAttribute('data-book-day');
        state.time = '';
        var dayChip = function () { return daysBox.querySelector('[data-book-day="' + state.day + '"]'); };
        follow(timesBox, { anchor: dayChip, change: draw, focus: false });
        noScroll(dayChip());
      } else {
        state.time = b.getAttribute('data-book-time');
        var timeChip = function () { return timesBox.querySelector('[data-book-time="' + state.time + '"]'); };
        follow(chosen, { anchor: timeChip, change: draw, focus: false });
        noScroll(timeChip());
      }
    });

    // No time chosen = the send never reaches lead-form.js (capture listeners on the form run first).
    function guard(event) {
      if (field.value) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      var first = box.querySelector('[data-book-service]:checked') ? box.querySelector('[data-book-time], [data-book-day]') : box.querySelector('[data-book-service]');
      if (root.viewFollow) {
        // the note says what is missing: the view goes to it, the focus to the first choice (no second scroll)
        follow(need, { focus: false, change: function () { need.hidden = false; } });
        if (first) { try { first.focus({ preventScroll: true }); } catch (e) { first.focus(); } }
        return;
      }
      need.hidden = false;
      if (first) first.focus();
    }
    if (form) {
      form.addEventListener('submit', guard, true);
      form.addEventListener('roama:form:submit', guard, true);
      // a sent booking resets the form: start again with fresh windows (the booked one is gone now)
      form.addEventListener('reset', function () {
        win.setTimeout(function () { state.service = ''; state.days = []; state.day = ''; state.time = ''; status.textContent = ''; draw(); }, 0);
      });
      // a window taken meanwhile: the form says so («slot»), the windows reload
      var says = form.querySelector('[data-lead-demo-status]');
      var slotText = lead.texts && lead.texts.errors && lead.texts.errors.slot;
      if (says && slotText && win.MutationObserver) {
        new win.MutationObserver(function () { if (says.textContent === slotText) { state.time = ''; load(); } })
          .observe(says, { childList: true, characterData: true, subtree: true });
      }
    }
    draw();
  }

  function init(doc) {
    Array.prototype.forEach.call(doc.querySelectorAll('[data-book-demo]'), function (box) {
      if (box.hasAttribute('data-book-demo-ready')) return;
      box.setAttribute('data-book-demo-ready', '');
      attach(box);
    });
  }

  root.BookingDemo = { dayLabel: dayLabel, init: init };
  if (root.document && !root.BookingDemoNoAuto) {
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
