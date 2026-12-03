/*! © ROAMA. All rights reserved. */
// TASK-0833: the cart of an «order» field of the lead form template (a cafe menu on a page). Plain script, no library.
// The menu markup and its data (<script type="application/json" data-menu-demo-config>) come from build.mjs; this
// script only counts: −/+ per item, the cart lines with the total, and the hidden field the form sends,
// «<name> × <qty>; …» in the page's language (the server matches the names and writes the prices itself, so the
// browser's numbers are only shown, never trusted). An empty cart stops the send with a note, before lead-form.js.
// Every text goes in with textContent.
(function (root) {
  'use strict';

  // «45 ₴», «2,20 €»; English (TASK-0909) «€2.20», as receiver.gs ldMoney writes it
  function money(cfg, cents) {
    var en = cfg.lang === 'en';
    var whole = cents % 100 === 0 ? String(cents / 100) : (cents / 100).toFixed(2).replace('.', en ? '.' : ',');
    return en ? cfg.currency + whole : whole + ' ' + cfg.currency;
  }

  // The cart's items in the menu's order: only known ids, whole quantities 1..max_qty, at most max_lines.
  function lines(cfg, cart) {
    var out = [];
    cfg.items.forEach(function (item) {
      var qty = Number(cart[item.id] || 0);
      if (!(qty >= 1 && qty <= cfg.max_qty && Math.floor(qty) === qty) || out.length >= cfg.max_lines) return;
      out.push({ item: item, qty: qty, cents: item.cents * qty });
    });
    return out;
  }

  // TASK-0789 fix (Owner 30.11): the quantity as the bot writes it, «×2»
  function label(qty) { return '×' + qty; }

  function wire(cfg, cart) {
    return lines(cfg, cart).map(function (l) { return l.item.name + ' × ' + l.qty; }).join('; ');
  }

  function total(cfg, cart) {
    return lines(cfg, cart).reduce(function (sum, l) { return sum + l.cents; }, 0);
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
    var form = box.closest('form');
    var cfg = JSON.parse(box.querySelector('script[data-menu-demo-config]').textContent);
    var field = box.querySelector('[data-menu-demo-value]');
    var list = box.querySelector('[data-menu-lines]');
    var empty = box.querySelector('[data-menu-empty]');
    var sumBox = box.querySelector('[data-menu-total]');
    var sum = box.querySelector('[data-menu-sum]');
    var need = box.querySelector('[data-menu-need]');
    var cart = {};

    function rowOf(id) { return box.querySelector('[data-menu-item="' + id + '"]'); }

    function show() {
      var chosen = lines(cfg, cart);
      list.textContent = '';
      chosen.forEach(function (l) {
        var li = doc.createElement('li');
        var what = doc.createElement('span');
        what.textContent = l.item.name + ' ';
        var qty = doc.createElement('b');
        qty.className = 'menu-demo__line-qty';
        qty.textContent = label(l.qty);
        what.appendChild(qty);
        var price = doc.createElement('span');
        price.textContent = money(cfg, l.cents);
        li.appendChild(what);
        li.appendChild(price);
        list.appendChild(li);
      });
      empty.hidden = chosen.length > 0;
      sumBox.hidden = chosen.length === 0;
      sum.textContent = money(cfg, total(cfg, cart));
      field.value = wire(cfg, cart);
      cfg.items.forEach(function (item) {
        var row = rowOf(item.id);
        if (!row) return;
        var qty = cart[item.id] || 0;
        row.querySelector('[data-menu-qty]').textContent = String(qty);
        row.querySelector('[data-menu-less]').disabled = qty === 0;
        row.querySelector('[data-menu-add]').disabled = qty >= cfg.max_qty || (qty === 0 && chosen.length >= cfg.max_lines);
        row.classList.toggle('is-chosen', qty > 0);
      });
      if (chosen.length) need.hidden = true;
    }

    box.addEventListener('click', function (event) {
      var button = event.target.closest('[data-menu-add], [data-menu-less]');
      if (!button || button.disabled) return;
      var id = button.closest('[data-menu-item]').getAttribute('data-menu-item');
      var qty = (cart[id] || 0) + (button.hasAttribute('data-menu-add') ? 1 : -1);
      if (qty <= 0) delete cart[id];
      else cart[id] = Math.min(qty, cfg.max_qty);
      // the result is the row itself (its count): it stays under the finger while the cart lines change
      follow(null, { anchor: button, change: show, scroll: false });
      // the pressed button can turn off (0, or the cap): keep the focus on the row's other button
      if (button.disabled) {
        var other = button.parentNode.querySelector(button.hasAttribute('data-menu-add') ? '[data-menu-less]' : '[data-menu-add]');
        if (other && !other.disabled) { try { other.focus({ preventScroll: true }); } catch (e) { other.focus(); } }
      }
    });

    // An empty cart never reaches lead-form.js: capture listeners on the form itself run before its own ones.
    function guard(event) {
      if (field.value) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      var first = box.querySelector('[data-menu-add]:not([disabled])');
      if (root.viewFollow) {
        // the note shows where the cart is: the view goes to it, the focus to the first «+» (no second scroll)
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
      // lead-form.js resets the form after a sent order: the cart starts again (a hidden field keeps its value)
      form.addEventListener('reset', function () { cart = {}; root.setTimeout(show, 0); });
    }
    show();
  }

  function init(doc) {
    Array.prototype.forEach.call(doc.querySelectorAll('[data-menu-demo]'), function (box) {
      if (box.hasAttribute('data-menu-demo-ready')) return;
      box.setAttribute('data-menu-demo-ready', '');
      attach(box);
    });
  }

  root.MenuCart = { money: money, lines: lines, wire: wire, total: total, label: label, init: init };
  if (root.document && !root.MenuCartNoAuto) {
    var start = function () { init(root.document); };
    if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start);
    else start();
  }
})(typeof window !== 'undefined' ? window : globalThis);
