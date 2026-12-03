/*! © ROAMA. All rights reserved. */
// TASK-0789: the browser part of the lead form template. Plain script, no library. It works with the ROAMA form
// module (it sends on the module's cancelable roama:form:submit, so the module's checks and hints stay) and without
// it (then the browser's own checks run on submit). The form's settings come from its
// <script type="application/json" data-lead-demo-config> block that build.mjs writes from the instance config.
// The first touch of the form takes a form token from the web app (GET ?issue=1); the server measures the fill time
// from it and takes each token once. The POST is a «simple» request (text/plain): no CORS preflight.
// Every text goes in with textContent; a bot link is shown only when it is exactly t.me/<our bot>?start=<nonce>.
// The demo (visitor mode) never ends in a dead form: when the server is busy, the visitor's own row is shown locally.
(function (root) {
  'use strict';

  // TASK-0909: `lang` = the page's own <html lang>: the bot answers in it (the server takes only uk / de / en)
  function payload(form, cfg, token, page, lang) {
    var out = { _tk: String(token || ''), _page: String(page || '').slice(0, 300) };
    if (lang) out._lang = String(lang).slice(0, 35);
    cfg.fields.forEach(function (f) {
      var el = form.elements[f.name];
      if (!el) return;
      if (el.disabled) { out[f.name] = ''; return; } // TASK-0789 fix: a hidden show_if field is never sent
      out[f.name] = f.type === 'checkbox' ? (el.checked ? '1' : '') : String(el.value || '');
    });
    var trap = form.elements[cfg.honeypot];
    out[cfg.honeypot] = trap ? String(trap.value || '') : '';
    return out;
  }

  // The row as the visitor typed it, for the local demo when the server is busy (labels from the config).
  function localRow(cfg, body) {
    return cfg.fields.map(function (f) {
      var v = body[f.name] || '';
      return { label: f.label, value: f.type === 'checkbox' ? (v ? (f.value_on || '1') : '') : String(v).trim() };
    });
  }

  // The server's row in the page's language: the server answers in the config's field order with its own labels
  // and option values; a translated page (a locale) shows its own labels and option texts.
  function pageRow(cfg, row) {
    if (!Array.isArray(row) || row.length !== cfg.fields.length) return row;
    return row.map(function (cell, i) {
      var f = cfg.fields[i];
      var value = String(cell.value);
      return { label: f.label, value: (f.show && f.show[value]) || value, hide: !!f.show_if && value === '' };
    }).filter(function (cell) { return !cell.hide; }) // an address the choice did not ask for: no empty column
      .map(function (cell) { return { label: cell.label, value: cell.value }; });
  }

  // TASK-0789 fix: the show_if fields (e.g. the delivery address) shown for these values of their select fields.
  function shown(cfg, values) {
    return cfg.fields.filter(function (f) {
      return f.show_if && values[f.show_if.field] === f.show_if.value;
    }).map(function (f) { return f.name; });
  }

  // Shows and hides the show_if boxes from the selects' values: a hidden box is disabled too (not sent, not checked by
  // the form module, which skips fields that do not validate). A newly shown box is announced in its live note; the
  // focus stays on the select.
  function syncShown(form, cfg, announce) {
    var values = {};
    cfg.fields.forEach(function (f) {
      if (f.show_if && form.elements[f.show_if.field]) values[f.show_if.field] = String(form.elements[f.show_if.field].value || '');
    });
    var on = shown(cfg, values);
    var said = {};
    cfg.fields.forEach(function (f) {
      if (!f.show_if) return;
      var el = form.elements[f.name];
      var box = el && el.closest ? el.closest('[data-show-if]') : null;
      if (!el || !box) return;
      var show = on.indexOf(f.name) >= 0;
      var was = !box.hidden;
      box.hidden = !show;
      el.disabled = !show;
      var note = form.querySelector('[data-lead-demo-reveal="' + f.show_if.field + '"]');
      if (!note) return;
      if (!show) { if (!said[f.show_if.field]) note.textContent = ''; return; }
      if (announce && !was && !said[f.show_if.field] && cfg.texts.revealed) {
        said[f.show_if.field] = true;
        note.textContent = cfg.texts.revealed.replace('{label}', f.label);
      }
    });
  }

  function send(endpoint, body, fetchFn) {
    return fetchFn(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(body),
      redirect: 'follow',
      credentials: 'omit',
    }).then(function (res) { return res.json(); });
  }

  function issue(endpoint, fetchFn) {
    return fetchFn(endpoint + '?issue=1', { credentials: 'omit' })
      .then(function (res) { return res.json(); })
      .then(function (data) { return data && data.ok && typeof data.token === 'string' ? data.token : ''; })
      .catch(function () { return ''; });
  }

  function safeLink(link, bot) {
    if (!bot || typeof link !== 'string') return null;
    var expected = 'https://t.me/' + bot + '?start=';
    var nonce = link.slice(expected.length);
    return link.indexOf(expected) === 0 && /^[a-f0-9]{32}$/.test(nonce) ? link : null;
  }

  function message(cfg, answer) {
    if (answer && answer.ok) return cfg.mode === 'visitor' && answer.link ? cfg.texts.done_visitor : cfg.texts.done;
    var code = answer && answer.error;
    return (cfg.texts.errors && cfg.texts.errors[code]) || cfg.texts.error;
  }

  // Busy or unreachable in the demo -> show the flow locally with a note, never a dead form.
  function localDemo(cfg, answer) {
    return cfg.mode === 'visitor' && !!cfg.texts.demo_local && (!answer || answer.error === 'busy' || answer.error === 'network');
  }

  function el(doc, tag, cls, text) {
    var node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function showRow(doc, box, cfg, row) {
    box.textContent = '';
    if (!Array.isArray(row) || !row.length) return;
    box.appendChild(el(doc, 'p', 'lead-demo__caption', cfg.texts.your_row));
    var table = el(doc, 'table', 'lead-demo__row');
    var head = doc.createElement('tr');
    var line = doc.createElement('tr');
    row.forEach(function (cell) {
      head.appendChild(el(doc, 'th', '', String(cell.label)));
      var td = el(doc, 'td', '', String(cell.value));
      if (td.style) td.style.whiteSpace = 'pre-line'; // an order is a list, one item per line
      line.appendChild(td);
    });
    table.appendChild(head);
    table.appendChild(line);
    box.appendChild(table);
  }

  function waitForStart(cfg, nonce, status, fetchFn, timer, win) {
    var tries = 0;
    var done = false;
    function look() {
      tries += 1;
      if (done || tries > 36) return; // 3 minutes; the trigger (every minute) still delivers later
      fetchFn(cfg.endpoint + '?n=' + nonce, { credentials: 'omit' })
        .then(function (res) { return res.json(); })
        .then(function (data) {
          if (data && data.delivered) {
            done = true;
            status.textContent = cfg.texts.delivered;
          } else timer(look, 5000);
        })
        .catch(function () { timer(look, 5000); });
    }
    timer(look, 5000);
    // back from the Telegram app (a phone sleeps the page meanwhile): look at once
    var doc = win && win.document;
    if (doc && doc.addEventListener) {
      doc.addEventListener('visibilitychange', function () { if (!done && doc.visibilityState === 'visible') look(); });
    }
  }

  // TASK-0904: a host page that offers window.viewFollow (our site) keeps the eye on the result of an action (it holds the block's
  // height, keeps the pressed button under the finger, glides to the result); anywhere else the change just happens
  function follow(target, opts) {
    var f = root.viewFollow;
    if (typeof f === 'function') { f(target, opts); return; }
    if (opts && opts.change) opts.change();
  }

  function attach(form, win) {
    var doc = form.ownerDocument;
    var cfg = JSON.parse(form.querySelector('script[data-lead-demo-config]').textContent);
    var status = form.querySelector('[data-lead-demo-status]');
    var result = form.querySelector('[data-lead-demo-result]');
    var button = form.querySelector('[type="submit"]');
    var fetchFn = win.fetch.bind(win);
    var timer = win.setTimeout.bind(win);
    var token = null; // a promise of {token, at}
    var busy = false;

    function takeToken() {
      if (!token) {
        token = issue(cfg.endpoint, fetchFn).then(function (t) { return { token: t, at: Date.now() }; });
      }
      return token;
    }

    // TASK-0904: the answer (the sent row, or the line that says what happened) is what the visitor looks at next;
    // the form keeps its height while it resets (a menu cart or a booking empties a tick later)
    function finish(answer, body) {
      follow(function () { return result.hidden ? status : result; }, { hold: form, change: function () { finishNow(answer, body); },
        focus: !!(answer && answer.ok) || localDemo(cfg, answer) });
    }

    function finishNow(answer, body) {
      busy = false;
      form.removeAttribute('aria-busy');
      if (button) button.disabled = false;
      token = null; // a token is good for one send
      if (localDemo(cfg, answer)) {
        status.textContent = cfg.texts.demo_local;
        showRow(doc, result, cfg, pageRow(cfg, localRow(cfg, body)));
        result.hidden = false;
        return;
      }
      status.textContent = message(cfg, answer);
      if (!answer || !answer.ok) return;
      showRow(doc, result, cfg, pageRow(cfg, answer.row));
      var link = safeLink(answer.link, cfg.bot);
      if (link) {
        var a = el(doc, 'a', 'lead-demo__bot ' + (cfg.button_class || 'roama-btn'), cfg.texts.open_bot);
        a.href = link;
        a.target = '_blank';
        a.rel = 'noopener';
        a.addEventListener('click', function () { status.textContent = cfg.texts.waiting; });
        result.appendChild(a);
        waitForStart(cfg, link.slice(link.length - 32), status, fetchFn, timer, win);
      }
      result.hidden = false;
      form.reset();
    }

    function go() {
      if (busy) return;
      busy = true;
      form.setAttribute('aria-busy', 'true');
      if (button) button.disabled = true;
      follow(status, { focus: false, change: function () { status.textContent = cfg.texts.sending; } });
      var html = doc && doc.documentElement;
      var body = payload(form, cfg, '', win.location.href, (html && html.getAttribute('lang')) || form.getAttribute('lang'));
      takeToken().then(function (t) {
        body._tk = t.token;
        var wait = Math.max(0, cfg.min_ms + 300 - (Date.now() - t.at)); // the server counts from the token's time
        return new Promise(function (ok) { timer(ok, wait); });
      }).then(function () {
        return send(cfg.endpoint, body, fetchFn);
      }).catch(function () { return { ok: false, error: 'network' }; })
        .then(function (answer) { finish(answer, body); });
    }

    form.addEventListener('focusin', takeToken, { once: true });
    if (cfg.fields.some(function (f) { return f.show_if; })) {
      form.addEventListener('change', function (event) {
        var name = event.target && event.target.name;
        if (cfg.fields.some(function (f) { return f.show_if && f.show_if.field === name; })) syncShown(form, cfg, true);
      });
      // after a sent order the form resets: the boxes follow the reset selects (after the reset has happened)
      form.addEventListener('reset', function () { timer(function () { syncShown(form, cfg, false); }, 0); });
      syncShown(form, cfg, false); // a value the browser restored (back button) shows its box at once
    }
    form.addEventListener('roama:form:submit', function (event) {
      event.preventDefault();
      go();
    });
    // Always: a native submit would put the fields into the URL. The form module, when bound, sets noValidate and
    // sends roama:form:submit itself; without it the browser's checks run here. Decided at submit time.
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (win.ROAMA && form.noValidate) return;
      if (form.checkValidity()) go();
      else form.reportValidity();
    });
    if (button) button.disabled = false; // the button stays off until this script is ready
  }

  function init(doc, win) {
    Array.prototype.forEach.call(doc.querySelectorAll('form[data-lead-demo]'), function (form) {
      if (form.hasAttribute('data-lead-demo-ready')) return;
      form.setAttribute('data-lead-demo-ready', '');
      attach(form, win);
    });
  }

  root.LeadDemo = {
    payload: payload, localRow: localRow, pageRow: pageRow, shown: shown, send: send, issue: issue, safeLink: safeLink, message: message,
    localDemo: localDemo, init: init,
  };
  if (root.document && !root.LeadDemoNoAuto) {
    var start = function () { init(root.document, root); };
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start);
    else start();
  }
})(typeof window !== 'undefined' ? window : globalThis);
