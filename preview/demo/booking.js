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
        status.textContent = state.days.length ? '' : cfg.texts.none;
        draw();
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
      if (b.hasAttribute('data-book-day')) {
        state.day = b.getAttribute('data-book-day');
        state.time = '';
        draw();
        var again = daysBox.querySelector('[data-book-day="' + state.day + '"]');
        if (again) again.focus();
      } else {
        state.time = b.getAttribute('data-book-time');
        draw();
        var same = timesBox.querySelector('[data-book-time="' + state.time + '"]');
        if (same) same.focus();
      }
    });

    // No time chosen = the send never reaches lead-form.js (capture listeners on the form run first).
    function guard(event) {
      if (field.value) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      need.hidden = false;
      var first = box.querySelector('[data-book-service]:checked') ? box.querySelector('[data-book-time], [data-book-day]') : box.querySelector('[data-book-service]');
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
