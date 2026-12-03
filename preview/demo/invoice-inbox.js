/*! © ROAMA. All rights reserved. */
// TASK-0900: invoices from e-mail and photos straight into a Google Sheet - the pure core. ONE source: build.mjs puts
// this file into the client's Apps Script (Code.gs) and into the demo page, so both read an invoice the same way.
// Plain ES5, no library, no clock, no randomness, no network: dates and ids are passed in. Every function returns new
// data and never changes its input.
//
// An invoice text (OCR of a PDF or a photo) or a model's JSON answer is DATA, never an instruction: it only fills the
// fields below, each checked (amounts parsed to cents, dates to yyyy-mm-dd, the IBAN by its mod-97 check, strings cut)
// and written to the sheet as text that can never become a formula.
//
// fields: {supplier, number, date 'yyyy-mm-dd'|'', due 'yyyy-mm-dd'|'', due_guess (no term in the text: the client's
//   default), net, vat, gross (cents|null), currency 'EUR'|'UAH'|…, iban ''|checked}
var IV_COLS = ['received', 'id', 'supplier', 'number', 'date', 'net', 'vat', 'gross', 'currency', 'iban', 'due', 'status', 'file',
  'source', 'key', 'reminded', 'paid', 'note', 'sender'];
var IV_HEAD = {
  uk: ['Отримано', 'ID', 'Постачальник', 'Номер', 'Дата рахунку', 'Без ПДВ', 'ПДВ', 'До сплати', 'Валюта', 'IBAN', 'Оплатити до',
    'Статус', 'Файл', 'Звідки', 'Ключ дубля', 'Нагадано', 'Оплачено', 'Примітка', 'Від кого'],
  de: ['Eingang', 'ID', 'Lieferant', 'Nummer', 'Rechnungsdatum', 'Netto', 'MwSt', 'Brutto', 'Währung', 'IBAN', 'Fällig am',
    'Status', 'Datei', 'Quelle', 'Dublettenschlüssel', 'Erinnert', 'Bezahlt', 'Notiz', 'Absender'],
};
var IV_STATUS = {
  uk: { open: 'Відкритий', paid: 'Оплачено', check: 'Перевірити' },
  de: { open: 'Offen', paid: 'Bezahlt', check: 'Prüfen' },
};
var IV_SOURCE = { uk: { mail: 'пошта', photo: 'фото в Telegram' }, de: { mail: 'E-Mail', photo: 'Foto in Telegram' } };
var IV_NOTES = {
  uk: { supplier: 'немає постачальника', number: 'немає номера', date: 'немає дати', gross: 'немає суми до сплати',
    sum: 'без ПДВ + ПДВ ≠ до сплати', due: 'термін раніше дати рахунку', guess: 'термін не вказано: +{days} дн.',
    iban: '⚠ IBAN змінився: раніше {old}. Перевірте реквізити в постачальника телефоном' },
  de: { supplier: 'kein Lieferant', number: 'keine Nummer', date: 'kein Datum', gross: 'kein Bruttobetrag',
    sum: 'Netto + MwSt ≠ Brutto', due: 'Fälligkeit vor dem Rechnungsdatum', guess: 'keine Frist angegeben: +{days} Tage',
    iban: '⚠ IBAN geändert: vorher {old}. Bankdaten beim Lieferanten telefonisch prüfen' },
};
var IV_CHECKS = ['supplier', 'number', 'date', 'gross', 'sum', 'due'];
var IV_MAX = 120;
var IV_MONTHS = {
  'січня': 1, 'лютого': 2, 'березня': 3, 'квітня': 4, 'травня': 5, 'червня': 6, 'липня': 7, 'серпня': 8, 'вересня': 9,
  'жовтня': 10, 'листопада': 11, 'грудня': 12, 'januar': 1, 'jänner': 1, 'februar': 2, 'märz': 3, 'maerz': 3, 'april': 4, 'mai': 5,
  'juni': 6, 'juli': 7, 'august': 8, 'september': 9, 'oktober': 10, 'november': 11, 'dezember': 12,
};
var IV_L = 'A-Za-zА-ЯЄІЇҐа-яєіїґÄÖÜäöüß';
var IV_TOKEN = '[0-9' + IV_L + '][0-9' + IV_L + '\\/._-]*(?: \\d[0-9\\/._-]*)?'; // «СФ 0042» is one number

function ivClone(x) { return JSON.parse(JSON.stringify(x)); }

function ivPad(n) { return (n < 10 ? '0' : '') + n; }

function ivFill(template, values) {
  return String(template).replace(/\{([a-z_]+)\}/g, function (all, key) {
    return Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : all;
  });
}

// --- amounts: «1.234,56», «1 234,56», «1,234.56», «1234.5», currency signs around; a percent is never an amount ------
function ivNum(text) {
  if (text === null || text === undefined) return null;
  var s = String(text);
  if (/%/.test(s)) return null;
  s = s.replace(/€|\$|₴|грн\.?|\b(?:eur|uah|usd|chf|pln)\b/gi, '').replace(/^\s+|\s+$/g, '');
  if (!/^-?[\d .,'  ]+$/.test(s) || !/\d/.test(s)) return null;
  var neg = s.charAt(0) === '-';
  s = s.replace(/^-/, '').replace(/[ '  ]/g, '');
  var dot = s.lastIndexOf('.');
  var comma = s.lastIndexOf(',');
  var whole = s;
  var frac = '';
  if (dot >= 0 && comma >= 0) {
    var dec = dot > comma ? '.' : ',';
    var at = Math.max(dot, comma);
    whole = s.slice(0, at).split(dec === '.' ? ',' : '.').join('');
    frac = s.slice(at + 1);
    if (whole.indexOf(dec) >= 0) return null;
  } else if (dot >= 0 || comma >= 0) {
    var sep = dot >= 0 ? '.' : ',';
    var parts = s.split(sep);
    if (parts.length > 2) {
      for (var i = 1; i < parts.length; i += 1) if (parts[i].length !== 3) return null;
      if (parts[0].length < 1 || parts[0].length > 3) return null;
      whole = parts.join('');
    } else if (parts[1].length <= 2 && parts[1].length > 0) {
      whole = parts[0];
      frac = parts[1];
    } else if (parts[1].length === 3 && parts[0].length >= 1 && parts[0].length <= 3) {
      whole = parts[0] + parts[1];
    } else return null;
  }
  if (!/^\d+$/.test(whole) || !/^\d{0,2}$/.test(frac)) return null;
  var cents = Number(whole) * 100 + Number((frac + '00').slice(0, 2));
  return neg ? -cents : cents;
}

// --- dates -------------------------------------------------------------------------------------------------------
function ivYmd(y, m, d) {
  if (y < 100) y += 2000;
  if (y < 1990 || y > 2199 || m < 1 || m > 12 || d < 1 || d > 31) return '';
  var t = new Date(Date.UTC(y, m - 1, d));
  if (t.getUTCFullYear() !== y || t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return '';
  return y + '-' + ivPad(m) + '-' + ivPad(d);
}

// The first real date in a piece of text, or ''.
function ivDate(text) {
  var s = String(text === null || text === undefined ? '' : text);
  var re = new RegExp('(\\d{4})-(\\d{1,2})-(\\d{1,2})|(\\d{1,2})[./-](\\d{1,2})[./-](\\d{4}|\\d{2})(?!\\d)|(\\d{1,2})\\.?\\s+([' + IV_L + ']+)\\s+(\\d{4})', 'g');
  var m;
  while ((m = re.exec(s)) !== null) {
    var iso = '';
    if (m[1]) iso = ivYmd(Number(m[1]), Number(m[2]), Number(m[3]));
    else if (m[4]) iso = ivYmd(Number(m[6]), Number(m[5]), Number(m[4]));
    else if (IV_MONTHS[m[8].toLowerCase()]) iso = ivYmd(Number(m[9]), IV_MONTHS[m[8].toLowerCase()], Number(m[7]));
    if (iso) return iso;
  }
  return '';
}

function ivAddDays(iso, days) {
  var p = String(iso).split('-');
  var t = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + days));
  return t.getUTCFullYear() + '-' + ivPad(t.getUTCMonth() + 1) + '-' + ivPad(t.getUTCDate());
}

function ivDay(iso, lang) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) return '';
  if (lang === 'en') return iso;
  var p = iso.split('-');
  return p[2] + '.' + p[1] + '.' + p[0];
}

// --- IBAN: letters to numbers, mod 97 = 1 ----------------------------------------------------------------------------
function ivIban(text) {
  var s = String(text === null || text === undefined ? '' : text).replace(/[\s ]/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return '';
  var moved = s.slice(4) + s.slice(0, 4);
  var rest = 0;
  for (var i = 0; i < moved.length; i += 1) {
    var c = moved.charCodeAt(i);
    var digits = c >= 65 ? String(c - 55) : moved.charAt(i);
    for (var j = 0; j < digits.length; j += 1) rest = (rest * 10 + Number(digits.charAt(j))) % 97;
  }
  return rest === 1 ? s : '';
}

function ivCurrency(text, fallback) {
  var s = String(text);
  if (/€|\beur\b/i.test(s)) return 'EUR';
  if (/грн|₴|\buah\b/i.test(s)) return 'UAH';
  if (/\bchf\b/i.test(s)) return 'CHF';
  if (/zł|\bpln\b/i.test(s)) return 'PLN';
  if (/\$|\busd\b/i.test(s)) return 'USD';
  return fallback || 'EUR';
}

function ivClean(v, max) {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  return String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').replace(/^\s+|\s+$/g, '').slice(0, max || IV_MAX);
}

// The last amount on a line (an item line «5 1 250,00» -> 1 250,00; «ПДВ 20%: 250,00» -> 250,00, never 20).
function ivLineAmount(line) {
  var re = /-?\d{1,3}(?:[ .,'  ]\d{3})+(?:[.,]\d{1,2})?|-?\d+(?:[.,]\d{1,2})?/g;
  var m;
  var found = null;
  while ((m = re.exec(line)) !== null) {
    var after = line.slice(m.index + m[0].length).replace(/^\s+/, '');
    if (after.charAt(0) === '%') continue;
    // an OCR smudge inside a number («3?0,00»): neither half is an amount, the field stays empty for a person to check
    if (/[?*#]/.test(line.charAt(m.index - 1)) || /[?*#]/.test(line.charAt(m.index + m[0].length))) continue;
    var n = ivNum(m[0]);
    if (n !== null) found = n;
  }
  return found;
}

var IV_NET = /без\s+пдв|нетто|netto|zwischensumme|subtotal|net\s+amount/i;
var IV_GROSS = /до\s+сплати|до\s+оплати|з\s+пдв|всього|усього|разом|gesamt|brutto|rechnungsbetrag|endbetrag|zu\s+zahlen|total|amount\s+due/i;
var IV_VAT = /пдв|mwst|\bust\b|umsatzsteuer|mehrwertsteuer|\bvat\b/i;
var IV_SUPPLIER = /^\s*(?:постачальник|продавець|виконавець|lieferant|rechnungssteller|verkäufer|supplier|seller|vendor)\s*:\s*(.+)$/i;
var IV_LEGAL = /(?:^|[\s«"„])(?:тов|фоп|пп|прат|тзов|gmbh|ug|ag|kg|ohg|gbr|e\.\s?k\.|ltd|llc|inc)(?=$|[\s».,"“])/i;
var IV_DUE = /(?:оплатити\s+до|сплатити\s+до|оплата\s+до|термін\s+оплати|fällig(?:keitsdatum|\s+am|\s+bis)?|zahlbar\s+bis|zahlungsziel|due\s+date|payment\s+due|pay\s+by)\s*[:.]?(.*)$/i;
var IV_DAYS = /(?:innerhalb\s+(?:von\s+)?|протягом\s+|within\s+|zahlungsziel\s*:?\s*)(\d{1,3})\s*(?:tagen|tage|днів|дні|дня|days)/i;
var IV_DATE_LABEL = /(?:дата\s+рахунку|дата\s+виписки|rechnungsdatum|invoice\s+date|^\s*дата|^\s*datum)\s*[:.]?(.*)$/i;

function ivNumber(line) {
  var res = [new RegExp('(?:номер\\s+рахунку|rechnungsnummer|rechnungs-?nr\\.?|invoice\\s+(?:number|no\\.?|#))\\s*[:#№]?\\s*(' + IV_TOKEN + ')', 'i'),
    new RegExp('(?:рахунок(?:-фактура)?|rechnung|invoice)\\s*(?:№|#|nr\\.?|no\\.?)\\s*:?\\s*(' + IV_TOKEN + ')', 'i')];
  for (var i = 0; i < res.length; i += 1) {
    var m = res[i].exec(line);
    if (m && /\d/.test(m[1])) return m[1].replace(/[.,]+$/, '');
  }
  return '';
}

// An OCR text -> fields. cfg: {currency (default), pay_days (the client's usual term when the text names none)}.
function ivParseText(text, cfg) {
  cfg = cfg || {};
  var lines = String(text === null || text === undefined ? '' : text).split(/\r?\n/);
  var f = { supplier: '', number: '', date: '', due: '', due_guess: false, net: null, vat: null, gross: null, currency: '', iban: '' };
  var grossLine = '';
  var dueDays = null;
  var numberLineDate = '';
  var firstDate = '';
  var legal = '';
  for (var i = 0; i < lines.length; i += 1) {
    var line = lines[i];
    var m = IV_SUPPLIER.exec(line);
    if (m && !f.supplier) f.supplier = ivClean(m[1]);
    if (!legal && IV_LEGAL.test(line) && !/\d{3}/.test(line) && !/test|тест/i.test(line)) legal = ivClean(line);
    if (!f.number) {
      var num = ivNumber(line);
      if (num) { f.number = ivClean(num, 40); numberLineDate = ivDate(line.slice(line.indexOf(num) + num.length)); }
    }
    var d = IV_DUE.exec(line);
    if (d) {
      if (!f.due) f.due = ivDate(d[1]);
      if (!f.due && dueDays === null) { var dd = /(\d{1,3})\s*(?:tagen|tage|днів|дні|дня|days)/i.exec(d[1]); if (dd) dueDays = Number(dd[1]); }
    } else {
      var label = IV_DATE_LABEL.exec(line);
      if (label && !f.date) f.date = ivDate(label[1]);
      if (!firstDate) firstDate = ivDate(line);
    }
    var days = IV_DAYS.exec(line);
    if (days && dueDays === null) dueDays = Number(days[1]);
    if (!f.iban) {
      // a printed IBAN in groups of 4 (the last may be shorter), maybe followed by other words: the longest valid start
      var ib = line.match(/[A-Z]{2}\d{2}(?:[  ]?[A-Z0-9]{1,4}){3,9}/g) || [];
      for (var k = 0; k < ib.length && !f.iban; k += 1) {
        var groups = ib[k].split(/[  ]/);
        for (var g = groups.length; g >= 1 && !f.iban; g -= 1) f.iban = ivIban(groups.slice(0, g).join(''));
      }
    }
    var amount = ivLineAmount(line);
    if (amount === null) continue;
    if (IV_NET.test(line)) { if (f.net === null) f.net = amount; } else if (IV_GROSS.test(line)) { f.gross = amount; grossLine = line; } else if (IV_VAT.test(line)) { if (f.vat === null) f.vat = amount; }
  }
  if (!f.supplier) f.supplier = legal;
  if (!f.date) f.date = numberLineDate || firstDate;
  f.currency = ivCurrency(grossLine || text, cfg.currency);
  if (!f.due && f.date && dueDays !== null) f.due = ivAddDays(f.date, dueDays);
  if (!f.due && f.date && cfg.pay_days) { f.due = ivAddDays(f.date, cfg.pay_days); f.due_guess = true; }
  return f;
}

// A model's JSON answer (the client's own key) -> the same fields, with the same checks as a text.
function ivJson(text) {
  var s = String(text === null || text === undefined ? '' : text);
  var a = s.indexOf('{');
  var b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    var v = JSON.parse(s.slice(a, b + 1));
    return v && typeof v === 'object' && !(v instanceof Array) ? v : null;
  } catch (e) { return null; }
}

function ivFromModel(obj, cfg) {
  cfg = cfg || {};
  var o = obj && typeof obj === 'object' ? obj : {};
  var money = function (v) {
    if (typeof v === 'number' && isFinite(v)) return Math.round(v * 100);
    return typeof v === 'string' ? ivNum(v) : null;
  };
  var f = { supplier: ivClean(o.supplier), number: ivClean(o.number, 40), date: ivDate(ivClean(o.date, 40)), due: ivDate(ivClean(o.due, 40)),
    due_guess: false, net: money(o.net), vat: money(o.vat), gross: money(o.gross),
    currency: /^[A-Za-z]{3}$/.test(String(o.currency || '')) ? String(o.currency).toUpperCase() : (cfg.currency || 'EUR'),
    iban: ivIban(ivClean(o.iban, 60)) };
  if (!f.due && f.date && cfg.pay_days) { f.due = ivAddDays(f.date, cfg.pay_days); f.due_guess = true; }
  return f;
}

// What must be looked at by a person. An invoice with problems is still written (status «check»), never dropped.
function ivCheck(f) {
  var out = [];
  if (!f.supplier) out.push('supplier');
  if (!f.number) out.push('number');
  if (!f.date) out.push('date');
  if (f.gross === null || f.gross === undefined || f.gross <= 0) out.push('gross');
  if (typeof f.net === 'number' && typeof f.vat === 'number' && typeof f.gross === 'number' && Math.abs(f.net + f.vat - f.gross) > 1) out.push('sum');
  if (f.due && f.date && f.due < f.date) out.push('due');
  return out;
}

// The supplier without its legal form, quotes and spaces (the same firm however it is written).
function ivSupplier(supplier) {
  return String(supplier || '').toLowerCase().replace(/[«»"'„“”]/g, ' ')
    .replace(/(^|\s)(?:тов|фоп|пп|прат|тзов|gmbh|ug|ag|kg|ohg|gbr|e\.\s?k\.|ltd|llc|inc|co\.)(?=$|[\s.,])/g, ' ')
    .replace(/[^0-9a-zа-яєіїґäöüß]/g, '');
}

// The duplicate key: the supplier + the number without separators.
function ivKey(supplier, number) {
  var s = ivSupplier(supplier);
  var n = String(number || '').toLowerCase().replace(/[^0-9a-zа-яєіїґäöüß]/g, '');
  return s && n ? s + '|' + n : '';
}

// Invoice fraud warning: the same supplier asked for payment to another IBAN before. rows: earlier [{supplier, iban}],
// the newest last. Returns the earlier IBAN when this invoice names a different one, else ''.
function ivIbanChange(rows, f) {
  var who = ivSupplier(f.supplier);
  if (!who || !f.iban) return '';
  for (var i = rows.length - 1; i >= 0; i -= 1) {
    var old = String(rows[i].iban || '').replace(/^'/, '');
    if (old && ivSupplier(rows[i].supplier) === who) return old === f.iban ? '' : old;
  }
  return '';
}

// A text cell is never a formula (= + - @ and control starts get a leading apostrophe).
function ivText(v) {
  var s = String(v === null || v === undefined ? '' : v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
}

function ivNote(f, problems, lang, payDays, oldIban) {
  var t = IV_NOTES[lang] || IV_NOTES.uk;
  var out = oldIban ? [ivFill(t.iban, { old: oldIban })] : []; // first: the reminder looks for it at the start
  for (var i = 0; i < problems.length; i += 1) out.push(t[problems[i]]);
  if (f.due_guess) out.push(ivFill(t.guess, { days: payDays || '' }));
  return out.join('; ');
}

// One sheet row in IV_COLS order. meta: {id, at, file, source 'mail'|'photo', status 'open'|'check', pay_days,
// old_iban (the supplier's earlier IBAN when it changed), sender (the mail's From)}.
function ivRow(f, meta, lang) {
  var st = IV_STATUS[lang] || IV_STATUS.uk;
  var src = IV_SOURCE[lang] || IV_SOURCE.uk;
  var cents = function (v) { return typeof v === 'number' ? v / 100 : ''; };
  var problems = ivCheck(f);
  var values = { received: meta.at || '', id: meta.id || '', supplier: ivText(f.supplier), number: ivText(f.number), date: f.date, net: cents(f.net),
    vat: cents(f.vat), gross: cents(f.gross), currency: f.currency, iban: f.iban, due: f.due, status: st[meta.status] || st.open,
    file: ivText(meta.file || ''), source: src[meta.source] || '', key: ivText(ivKey(f.supplier, f.number)), reminded: '', paid: '',
    note: ivText(ivNote(f, problems, lang, meta.pay_days, meta.old_iban)), sender: ivText(meta.sender || '') };
  var row = [];
  for (var i = 0; i < IV_COLS.length; i += 1) row.push(values[IV_COLS[i]]);
  return row;
}

// A reminder is due once: open (or waiting for a check only because the IBAN changed: the reminder then warns), a due
// date, not reminded yet, and today >= due - days.
function ivRemindDue(row, today, days) {
  var ok = row.status === 'open' || (row.status === 'check' && !!row.old_iban);
  return ok && !!row.due && !row.reminded && ivAddDays(row.due, -days) <= today;
}

function ivMoney(cents, currency, lang) {
  if (typeof cents !== 'number') return '';
  var neg = cents < 0;
  var abs = Math.abs(cents);
  var whole = String(Math.floor(abs / 100));
  var frac = ivPad(abs % 100);
  var group = lang === 'de' ? '.' : (lang === 'en' ? ',' : ' ');
  var dec = lang === 'en' ? '.' : ',';
  whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, group);
  var sign = { EUR: '€', UAH: 'грн', USD: '$' }[currency] || currency || '';
  return (neg ? '-' : '') + whole + dec + frac + (sign ? ' ' + sign : '');
}

// --- the demo's store (the real script keeps the same rows in the sheet) ----------------------------------------------
function ivStore() { return { v: 1, seq: 0, rows: [] }; }

function ivStoreAdd(input, f, meta) {
  var store = ivClone(input);
  var problems = ivCheck(f);
  var key = ivKey(f.supplier, f.number);
  for (var i = 0; key && i < store.rows.length; i += 1) {
    if (store.rows[i].key === key) return { store: store, result: 'duplicate', row: store.rows[i] };
  }
  var oldIban = ivIbanChange(store.rows, f);
  if (oldIban) problems.push('iban');
  store.seq += 1;
  var row = { id: 'r' + store.seq, key: key, supplier: f.supplier, number: f.number, date: f.date, due: f.due, due_guess: !!f.due_guess,
    net: f.net, vat: f.vat, gross: f.gross, currency: f.currency, iban: f.iban, status: problems.length ? 'check' : 'open',
    problems: problems, old_iban: oldIban, file: meta.file || '', source: meta.source || '', at: meta.at || '', reminded: '', paid: '' };
  store.rows.push(row);
  return { store: store, result: problems.length ? 'check' : 'added', row: ivClone(row) };
}

function ivStoreDue(input, today, days) {
  var store = ivClone(input);
  var items = [];
  for (var i = 0; i < store.rows.length; i += 1) {
    if (ivRemindDue(store.rows[i], today, days)) { store.rows[i].reminded = today; items.push(ivClone(store.rows[i])); }
  }
  return { store: store, items: items };
}

function ivStorePaid(input, id, at) {
  var store = ivClone(input);
  for (var i = 0; i < store.rows.length; i += 1) {
    if (store.rows[i].id === id && store.rows[i].status !== 'paid') { store.rows[i].status = 'paid'; store.rows[i].paid = at; }
  }
  return store;
}

/*! © ROAMA. All rights reserved. */
// TASK-0900: the demo of «invoices from e-mail and photos straight into a Google Sheet» on a page. Runs after
// engine/invoice-core.js (build.mjs joins them), so the page reads the invented invoices with the SAME rules as the
// client's Apps Script. Local mode only: the sheet, the Drive folder, the owner's Telegram and the demo date live in
// this browser (localStorage, one key per block) and NOTHING is sent anywhere. Every text goes in with textContent.
(function (root) {
  'use strict';
  var KEY = 'invoice-inbox:';

  function keep(get, key, value) {
    try {
      if (get) return root.localStorage.getItem(key);
      if (value === null) root.localStorage.removeItem(key);
      else root.localStorage.setItem(key, value);
    } catch (e) { /* private window, blocked storage: the demo still runs, it just forgets */ }
    return null;
  }

  // TASK-0904: a host page with window.viewFollow keeps the eye on the result of an action; elsewhere it just changes
  function follow(target, opts) {
    var f = root.viewFollow;
    if (typeof f === 'function') { f(target, opts); return; }
    if (opts && opts.change) opts.change();
  }

  function attach(box) {
    var doc = box.ownerDocument;
    var D = JSON.parse(box.querySelector('script[data-invoice-inbox-config]').textContent);
    var P = D.page;
    var T = D.texts;
    var lang = D.lang;
    var key = KEY + box.id;
    var cfg = { currency: D.currency, pay_days: D.pay_days };
    var q = function (sel) { return box.querySelector(sel); };
    var qa = function (sel) { return Array.prototype.slice.call(box.querySelectorAll(sel)); };
    var byId = {};
    D.invoices.forEach(function (inv) { byId[inv.id] = inv; });

    function fresh() { return { v: 2, store: ivStore(), today: D.start, msgs: [], files: [], sent: {}, last: null }; }

    var state = fresh();
    try {
      var saved = JSON.parse(keep(true, key) || 'null');
      if (saved && saved.v === 2 && saved.store && /^\d{4}-\d{2}-\d{2}$/.test(saved.today)) state = saved;
    } catch (e) { state = fresh(); }

    function save() { keep(false, key, JSON.stringify(state)); }

    function el(tag, cls, text) {
      var n = doc.createElement(tag);
      if (cls) n.className = cls;
      if (text !== undefined) n.textContent = text;
      return n;
    }

    function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); }

    function rowNum(id) {
      for (var i = 0; i < state.store.rows.length; i += 1) if (state.store.rows[i].id === id) return i + 2; // row 1 = the header
      return 0;
    }

    function money(cents, cur) { return ivMoney(cents, cur, lang); }

    function values(row) {
      return { supplier: row.supplier || '—', number: row.number || '—', gross: money(row.gross, row.currency) || '—',
        due: ivDay(row.due, lang) || '—', iban: row.iban || '—', row: rowNum(row.id) };
    }

    function say(text, paid) { state.msgs.push({ text: text, paid: paid || '', done: false }); }

    function remind() {
      var due = ivStoreDue(state.store, state.today, D.remind_days);
      state.store = due.store;
      due.items.forEach(function (row) { say(ivFill(T.remind, values(row)), row.id); });
      return due.items.length;
    }

    function send(id) {
      var inv = byId[id];
      if (!inv || state.sent[id]) return;
      var fields = ivParseText(inv.text, cfg);
      var r = ivStoreAdd(state.store, fields, { at: state.today, file: inv.file, source: inv.kind });
      state.store = r.store;
      state.sent[id] = true;
      if (r.result !== 'duplicate') state.files.push(inv.file);
      state.last = { result: r.result, fields: fields, row: rowNum(r.row.id), kind: inv.kind };
      if (inv.kind === 'photo') say(ivFill(T[r.result], values(r.row)));
      remind();
    }

    function paid(rowId, msgIndex) {
      state.store = ivStorePaid(state.store, rowId, state.today);
      if (state.msgs[msgIndex]) state.msgs[msgIndex].done = true;
      say(T.paid_done);
    }

    function field(dl, label, value, missing, note) {
      var dt = el('dt', '', label);
      var dd = el('dd', missing ? 'invoice-inbox__missing' : '', value);
      if (note) dd.appendChild(el('span', 'invoice-inbox__note', ' ' + note));
      dl.appendChild(dt);
      dl.appendChild(dd);
    }

    function render() {
      qa('[data-iv-send]').forEach(function (b) {
        var id = b.getAttribute('data-iv-send');
        if (!b.hasAttribute('data-label')) b.setAttribute('data-label', b.textContent);
        b.hidden = false;
        b.disabled = !!state.sent[id];
        b.textContent = state.sent[id] ? P.sent : b.getAttribute('data-label');
      });
      // what was read from the last invoice
      var dl = q('[data-iv-fields]');
      clear(dl);
      var last = state.last;
      q('[data-iv-read-empty]').hidden = !!last;
      q('[data-iv-result]').textContent = last ? ivFill(P['r_' + last.result], { row: last.row }) : '';
      q('[data-iv-result]').setAttribute('data-state', last ? last.result : '');
      if (last) {
        var f = last.fields;
        var problems = ivCheck(f);
        var bad = function (k) { return problems.indexOf(k) >= 0; };
        field(dl, P.f_supplier, f.supplier || '—', bad('supplier'));
        field(dl, P.f_number, f.number || '—', bad('number'));
        field(dl, P.f_date, ivDay(f.date, lang) || '—', bad('date'));
        field(dl, P.f_net, money(f.net, f.currency) || '—', bad('sum'));
        field(dl, P.f_vat, money(f.vat, f.currency) || '—', bad('sum'));
        field(dl, P.f_gross, money(f.gross, f.currency) || '—', bad('gross') || bad('sum'));
        field(dl, P.f_iban, f.iban || '—', false);
        field(dl, P.f_due, ivDay(f.due, lang) || '—', bad('due'), f.due_guess ? ivFill(P.due_guess, { days: D.pay_days }) : '');
      }
      // the sheet
      var body = q('[data-iv-rows]');
      clear(body);
      var st = IV_STATUS[lang] || IV_STATUS.uk;
      state.store.rows.forEach(function (row, i) {
        var tr = el('tr', 'invoice-inbox__row invoice-inbox__row--' + row.status);
        tr.appendChild(el('td', '', String(i + 2)));
        tr.appendChild(el('td', '', row.supplier || '—'));
        tr.appendChild(el('td', '', row.number || '—'));
        tr.appendChild(el('td', 'invoice-inbox__num', money(row.gross, row.currency) || '—'));
        tr.appendChild(el('td', '', ivDay(row.due, lang) || '—'));
        var s = el('td');
        s.appendChild(el('span', 'invoice-inbox__status invoice-inbox__status--' + row.status, st[row.status]));
        tr.appendChild(s);
        body.appendChild(tr);
      });
      q('[data-iv-rows-empty]').hidden = state.store.rows.length > 0;
      q('.invoice-inbox__table').hidden = state.store.rows.length === 0;
      var files = q('[data-iv-files]');
      clear(files);
      state.files.forEach(function (name) { files.appendChild(el('li', '', name)); });
      q('[data-iv-files-empty]').hidden = state.files.length > 0;
      // the owner's Telegram
      q('[data-iv-today]').textContent = ivFill(P.today, { date: ivDay(state.today, lang) });
      var msgs = q('[data-iv-msgs]');
      clear(msgs);
      state.msgs.forEach(function (m, i) {
        var li = el('li', 'invoice-inbox__msg');
        li.appendChild(el('p', '', m.text));
        if (m.paid && !m.done) {
          var b = el('button', 'button invoice-inbox__paid', T.paid_button);
          b.type = 'button';
          b.setAttribute('data-iv-paid', m.paid);
          b.setAttribute('data-iv-msg', String(i));
          li.appendChild(b);
        }
        msgs.appendChild(li);
      });
      q('[data-iv-msgs-empty]').hidden = state.msgs.length > 0;
    }

    function lastMsg() { var all = qa('.invoice-inbox__msg'); return all.length ? all[all.length - 1] : q('[data-iv-msgs]'); }

    box.addEventListener('click', function (e) {
      var t = e.target && e.target.closest ? e.target.closest('button') : null;
      if (!t || !box.contains(t)) return;
      if (t.hasAttribute('data-iv-send')) {
        var id = t.getAttribute('data-iv-send');
        follow(function () { return q('[data-iv-result]').closest('section'); }, { change: function () { send(id); save(); render(); } });
      } else if (t.hasAttribute('data-iv-days')) {
        var n = Number(t.getAttribute('data-iv-days'));
        var before = state.msgs.length;
        state.today = ivAddDays(state.today, n);
        remind();
        save();
        if (state.msgs.length > before) follow(lastMsg, { change: render });
        else render();
      } else if (t.hasAttribute('data-iv-paid')) {
        var rowId = t.getAttribute('data-iv-paid');
        var at = Number(t.getAttribute('data-iv-msg'));
        follow(lastMsg, { change: function () { paid(rowId, at); save(); render(); }, scroll: false });
      } else if (t.hasAttribute('data-iv-reset')) {
        state = fresh();
        keep(false, key, null);
        render();
      }
    });

    qa('[data-iv-js]').forEach(function (n) { n.hidden = false; });
    q('[data-iv-reset]').hidden = false;
    render();
    box.setAttribute('data-invoice-inbox-ready', '');
  }

  function start() {
    Array.prototype.forEach.call(root.document.querySelectorAll('[data-invoice-inbox]'), attach);
  }

  if (root.document.readyState === 'loading') root.document.addEventListener('DOMContentLoaded', start);
  else start();
})(window);
