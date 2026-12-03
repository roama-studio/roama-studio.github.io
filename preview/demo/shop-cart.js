/*! © ROAMA. All rights reserved. */
// TASK-0789 demo 4: the browser part of the shop template. Plain script, no library. The settings come from the block's
// <script type="application/json" data-shop-demo-config> that build.mjs writes from the instance config.
// The cart lives only in this browser (sessionStorage, so it survives the trip to the payment page and back; it works
// without storage too). With an endpoint: «pay» takes a form token (GET ?issue=1), POSTs the ids and quantities only
// (text/plain, no preflight), and goes ONLY to an address on https://checkout.stripe.com/. Back from Stripe
// (?shop=paid&ck=…&session_id=…, ck = the confirm key our script signed) it asks the server to confirm and shows what the server confirmed. Without an endpoint, or
// when the server has no test key, is busy or unreachable: «оформлення без оплати» - the order shown locally, labelled,
// nothing sent. Every text goes in with textContent.
(function (root) {
  'use strict';

  var CHECKOUT = 'https://checkout.stripe.com/';
  var SESSION = /^cs_test_[A-Za-z0-9]{10,200}$/;
  var CK = /^[a-f0-9]{16}\.[A-Za-z0-9_-]{20,60}$/; // the confirm key our server put into the return address
  var LOCAL = ['busy', 'network', 'no_key', 'test_only']; // these end in the order without payment, never a dead button

  function money(cents, sign) {
    var whole = cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace('.', ',');
    return whole + ' ' + sign;
  }

  // the cart {id: qty} -> [{id, qty}] in the catalogue's order, only known ids with qty > 0
  function items(cfg, cart) {
    var out = [];
    cfg.items.forEach(function (it) {
      var q = Number(cart[it.id] || 0);
      if (q > 0) out.push({ id: it.id, qty: q });
    });
    return out;
  }

  function total(cfg, cart) {
    return cfg.items.reduce(function (sum, it) { return sum + it.cents * Number(cart[it.id] || 0); }, 0);
  }

  function safeCheckout(url) {
    if (typeof url !== 'string' || url.indexOf(CHECKOUT) !== 0) return false;
    try {
      var u = new URL(url);
      return u.protocol === 'https:' && u.hostname === 'checkout.stripe.com';
    } catch (e) {
      return false;
    }
  }

  // the page address after Stripe: {kind: 'paid', session, ck} | {kind: 'cancelled'} | null
  function returned(search) {
    var p = new URLSearchParams(search || '');
    if (p.get('shop') === 'paid' && SESSION.test(p.get('session_id') || '') && CK.test(p.get('ck') || '')) {
      return { kind: 'paid', session: p.get('session_id'), ck: p.get('ck') };
    }
    if (p.get('shop') === 'cancelled') return { kind: 'cancelled' };
    return null;
  }

  function el(doc, tag, cls, text) {
    var node = doc.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function store(win, id) {
    var key = 'shop-demo:' + id;
    return {
      load: function () {
        try { var v = JSON.parse(win.sessionStorage.getItem(key) || '{}'); return v && typeof v === 'object' ? v : {}; } catch (e) { return {}; }
      },
      save: function (cart) { try { win.sessionStorage.setItem(key, JSON.stringify(cart)); } catch (e) { /* no storage: fine */ } },
      clear: function () { try { win.sessionStorage.removeItem(key); } catch (e) { /* fine */ } },
    };
  }

  // TASK-0904: a host page that offers window.viewFollow (our site) keeps the eye on the result of an action (it holds the block's
  // height, keeps the pressed button under the finger, glides to the result); anywhere else the change just happens
  function follow(target, opts) {
    var f = root.viewFollow;
    if (typeof f === 'function') { f(target, opts); return; }
    if (opts && opts.change) opts.change();
  }

  function attach(box, win) {
    var doc = box.ownerDocument;
    var cfg = JSON.parse(box.querySelector('script[data-shop-demo-config]').textContent);
    var t = cfg.texts;
    var status = box.querySelector('[data-shop-status]');
    var result = box.querySelector('[data-shop-result]');
    var pay = box.querySelector('[data-shop-pay]');
    var lines = box.querySelector('[data-shop-lines]');
    var empty = box.querySelector('[data-shop-empty]');
    var totalBox = box.querySelector('[data-shop-total]');
    var sum = box.querySelector('[data-shop-sum]');
    var say = box.querySelector('[data-shop-say]');
    var fetchFn = win.fetch ? win.fetch.bind(win) : null;
    var keep = store(win, cfg.id);
    var cart = {};
    var token = null;
    var busy = false;
    var byId = {};
    cfg.items.forEach(function (it) { byId[it.id] = it; });
    var saved = keep.load();
    Object.keys(saved).forEach(function (id) {
      var q = Number(saved[id]);
      if (byId[id] && q % 1 === 0 && q > 0 && q <= cfg.max_qty) cart[id] = q;
    });

    function draw() {
      var list = items(cfg, cart);
      Array.prototype.forEach.call(box.querySelectorAll('[data-shop-item]'), function (row) {
        var id = row.getAttribute('data-shop-item');
        var q = cart[id] || 0;
        row.querySelector('[data-shop-qty]').textContent = String(q);
        row.querySelector('[data-shop-less]').disabled = busy || q === 0;
        row.querySelector('[data-shop-add]').disabled = busy || q >= cfg.max_qty || (q === 0 && list.length >= cfg.max_lines);
        row.classList.toggle('is-chosen', q > 0);
      });
      lines.textContent = '';
      list.forEach(function (it) {
        var li = el(doc, 'li');
        li.appendChild(el(doc, 'span', '', byId[it.id].name + ' × ' + it.qty));
        li.appendChild(el(doc, 'span', '', money(byId[it.id].cents * it.qty, cfg.currency_sign)));
        lines.appendChild(li);
      });
      empty.hidden = list.length > 0;
      totalBox.hidden = list.length === 0;
      sum.textContent = money(total(cfg, cart), cfg.currency_sign);
      pay.disabled = busy;
      keep.save(cart);
    }

    function summary(title, list, cents) {
      result.textContent = '';
      result.appendChild(el(doc, 'p', 'shop-demo__result-title', title));
      var ul = el(doc, 'ul', 'shop-demo__lines');
      list.forEach(function (it) {
        var p = byId[it.id];
        if (!p) return;
        var li = el(doc, 'li');
        li.appendChild(el(doc, 'span', '', p.name + ' × ' + it.qty));
        li.appendChild(el(doc, 'span', '', money(p.cents * it.qty, cfg.currency_sign)));
        ul.appendChild(li);
      });
      result.appendChild(ul);
      var sumLine = el(doc, 'p', 'shop-demo__total');
      sumLine.appendChild(el(doc, 'span', '', t.total));
      sumLine.appendChild(el(doc, 'b', '', money(cents, cfg.currency_sign)));
      result.appendChild(sumLine);
      result.hidden = false;
    }

    // the order without payment: shown here only, nothing sent; `why` = the note when the server could not take it
    function local(why) {
      var list = items(cfg, cart);
      // TASK-0904: the order summary is the result; the cart empties above it, the block keeps its height meanwhile
      follow(result, { hold: box, change: function () {
        status.textContent = (why ? why + ' ' : '') + t.local_done;
        summary(t.order_title, list, total(cfg, cart));
        cart = {};
        keep.clear();
        busy = false;
        draw();
      } });
    }

    function post(body) {
      return fetchFn(cfg.endpoint, {
        method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body), redirect: 'follow', credentials: 'omit',
      }).then(function (res) { return res.json(); });
    }

    function takeToken() {
      if (!cfg.endpoint || !fetchFn) return Promise.resolve({ token: '', at: Date.now() });
      if (!token) {
        token = fetchFn(cfg.endpoint + '?issue=1', { credentials: 'omit' })
          .then(function (res) { return res.json(); })
          .then(function (d) { return { token: d && d.ok && typeof d.token === 'string' ? d.token : '', at: Date.now() }; })
          .catch(function () { return { token: '', at: Date.now() }; });
      }
      return token;
    }

    function go() {
      if (busy) return;
      var list = items(cfg, cart);
      result.hidden = true;
      if (!list.length) { follow(status, { focus: false, change: function () { status.textContent = t.need; } }); return; }
      if (!cfg.endpoint || !fetchFn) { local(''); return; }
      busy = true;
      draw();
      status.textContent = t.sending;
      var page = String(win.location.pathname || '');
      takeToken().then(function (tk) {
        var wait = Math.max(0, cfg.min_ms + 300 - (Date.now() - tk.at));
        return new Promise(function (ok) { win.setTimeout(ok, wait); }).then(function () {
          return post({ kind: 'checkout', _tk: tk.token, items: list, lang: cfg.lang, page: page });
        });
      }).catch(function () { return { ok: false, error: 'network' }; }).then(function (answer) {
        token = null; // one send per token
        if (answer && answer.ok && safeCheckout(answer.url)) {
          status.textContent = t.redirect;
          win.location.assign(answer.url);
          return;
        }
        var code = answer && answer.error;
        if (!answer || !answer.ok) {
          if (LOCAL.indexOf(code) >= 0 || !answer) { local(t.errors[code] || ''); return; }
        }
        busy = false;
        follow(status, { focus: false, change: function () {
          draw();
          status.textContent = (t.errors && t.errors[code]) || t.error;
        } });
      });
    }

    // the address loses ?shop=…&ck=…&session_id=… only after a final answer, so a reload can confirm again
    function clean() {
      try { win.history.replaceState(null, '', win.location.pathname + win.location.hash); } catch (e) { /* fine */ }
    }

    function back(ret) {
      if (ret.kind === 'cancelled') { clean(); status.textContent = t.cancelled; return; }
      if (!cfg.endpoint || !fetchFn) return;
      busy = true;
      draw();
      status.textContent = t.confirming;
      post({ kind: 'confirm', session: ret.session, ck: ret.ck }).catch(function () { return { ok: false, error: 'network' }; }).then(function (a) {
        busy = false;
        if (!a || a.error === 'busy' || a.error === 'network' || a.error === 'stripe') {
          status.textContent = t.confirm_retry; // not final: the address keeps the session id for a reload
          draw();
          return;
        }
        clean();
        // back from the payment page: the view goes to what happened to the order
        follow(function () { return result.hidden ? status : result; }, { hold: box, focus: !!(a.ok && a.paid), change: function () {
          if (a.ok && a.paid && Array.isArray(a.items) && typeof a.total === 'number') {
            cart = {};
            keep.clear();
            status.textContent = t.paid;
            summary(t.order_title, a.items, a.total);
          } else if (a.ok) {
            status.textContent = t.unpaid;
          } else {
            status.textContent = (t.errors && t.errors[a.error]) || t.error;
          }
          draw();
        } });
      });
    }

    box.addEventListener('click', function (event) {
      var btn = event.target.closest ? event.target.closest('button') : null;
      if (!btn || !box.contains(btn) || btn.disabled) return;
      if (btn.hasAttribute('data-shop-pay')) { go(); return; }
      var row = btn.closest('[data-shop-item]');
      if (!row) return;
      var id = row.getAttribute('data-shop-item');
      var q = cart[id] || 0;
      if (btn.hasAttribute('data-shop-add')) {
        if (q >= cfg.max_qty) { status.textContent = t.max; return; }
        cart[id] = q + 1;
      } else if (btn.hasAttribute('data-shop-less')) {
        if (q <= 1) delete cart[id];
        else cart[id] = q - 1;
      }
      status.textContent = '';
      takeToken();
      // the result is the row itself (its count): it stays under the finger while the cart lines change
      follow(null, { anchor: btn, change: draw, scroll: false });
      // the one announcement of a cart change: the item, its quantity, the total
      if (say) say.textContent = byId[id].name + ' × ' + (cart[id] || 0) + '. ' + t.total + ': ' + money(total(cfg, cart), cfg.currency_sign);
    });
    // Back from the payment page may show this page from the browser's cache, still «busy»: wake it up
    win.addEventListener('pageshow', function (event) {
      if (!event.persisted) return;
      busy = false;
      token = null;
      status.textContent = '';
      draw();
    });
    draw();
    var ret = returned(win.location.search);
    if (ret) back(ret);
  }

  function init(doc, win) {
    Array.prototype.forEach.call(doc.querySelectorAll('[data-shop-demo]'), function (box) {
      if (box.hasAttribute('data-shop-demo-ready')) return;
      box.setAttribute('data-shop-demo-ready', '');
      attach(box, win);
    });
  }

  root.ShopDemo = { money: money, items: items, total: total, safeCheckout: safeCheckout, returned: returned, init: init };
  if (root.document && !root.ShopDemoNoAuto) {
    var start = function () { init(root.document, root); };
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start);
    else start();
  }
})(typeof window !== 'undefined' ? window : globalThis);
