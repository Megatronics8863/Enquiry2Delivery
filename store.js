/* MEGATRONICS STORE: the customer side. The server checks everything again; nothing here is trusted. */
(function () {
'use strict';
/* ================= small tools ================= */
var $ = function (s, r) { return (r || document).querySelector(s); };
var $$ = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };
// Every piece of text from outside goes through esc() before it reaches the page, so it can never run as code.
var esc = function (v) { return String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); };
var rs = function (n) { return '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 }); };
var when = function (ms) { return new Date(ms).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }); };
var day = function (ms) { return new Date(ms).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }); };
var rid = function () { return 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12); };
// The browser's storage can be blocked; the store then still works, it only forgets the cart on refresh.
var store = {
  get: function (k, d) { try { var v = JSON.parse(localStorage.getItem('mg_' + k)); return v === null ? d : v; } catch (e) { return d; } },
  set: function (k, v) { try { localStorage.setItem('mg_' + k, JSON.stringify(v)); } catch (e) { /* ignore */ } }
};
var toastTimer;
function toast(msg, bad) { var t = $('#toast'); t.textContent = msg; t.className = bad ? 'bad' : ''; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, bad ? 8000 : 4500); }

/** Calls the server. Always ends in either the result or a readable error. */
function call(action, payload) {
  return fetch('/api/' + action, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload || {}) })
    .then(function (r) { return r.json(); })
    .catch(function () { throw new Error('Could not reach the store. Check your internet and try again.'); })
    .then(function (r) { if (r && r.ok) return r; var e = new Error(r && r.message || 'No answer from the store. Please try again.'); e.code = r && r.code; throw e; });
}
/** Disables the button while the server works, so a double tap cannot send twice. */
function busy(btn, text, job) {
  if (btn.disabled) return;
  var old = btn.textContent; btn.disabled = true; btn.dataset.busy = '1'; btn.textContent = text;
  job().catch(function (e) { toast(e.message, true); }).then(function () { btn.disabled = false; delete btn.dataset.busy; btn.textContent = old; });
}

/* ================= simple line drawings used when a product has no photo ================= */
var ART = {
  'Source': '<rect x="3" y="9" width="42" height="30" rx="3"/><circle cx="15" cy="24" r="8"/><circle cx="33" cy="24" r="8"/><circle cx="15" cy="24" r="2"/><circle cx="33" cy="24" r="2"/><path d="M24 14v20"/>',
  'Mixer': '<rect x="6" y="5" width="36" height="38" rx="3"/><path d="M14 22v15M24 22v15M34 22v15M11 31h6M21 26h6M31 33h6"/><circle cx="14" cy="13" r="3"/><circle cx="24" cy="13" r="3"/><circle cx="34" cy="13" r="3"/>',
  'Microphone': '<path d="M30 6a8 8 0 0 1 12 12l-5 4L26 11z"/><path d="M26 11l11 11L12 42l-6-6z"/><path d="M20 24l4 4"/>',
  'Processor': '<rect x="3" y="15" width="42" height="18" rx="2"/><rect x="8" y="20" width="14" height="8"/><circle cx="29" cy="24" r="2.5"/><circle cx="38" cy="24" r="2.5"/>',
  'Amplifier': '<rect x="3" y="13" width="42" height="22" rx="2"/><circle cx="12" cy="24" r="5"/><circle cx="36" cy="24" r="5"/><path d="M20 19v10M24 19v10M28 19v10"/>',
  'Top speaker': '<path d="M12 4h24l3 40H9z"/><circle cx="24" cy="30" r="9"/><circle cx="24" cy="30" r="3"/><path d="M17 10h14l-3 6h-8z"/>',
  'Subwoofer': '<rect x="5" y="5" width="38" height="38" rx="2"/><circle cx="24" cy="24" r="14"/><circle cx="24" cy="24" r="5"/>',
  'Cables': '<path d="M8 8v8a6 6 0 0 0 12 0V8M14 22v8c0 12 20 12 20 0v-6"/><rect x="28" y="8" width="12" height="16" rx="2"/><path d="M32 8V4M36 8V4"/>'
};
var CATART = { 'DJ Controllers': 'Source', 'Amplifiers': 'Amplifier', 'Processors': 'Processor', 'Microphones': 'Microphone', 'Cables': 'Cables', 'Accessories': 'Cables', 'Mixers': 'Mixer', 'Subwoofers': 'Subwoofer' };
var art = function (n) { return '<svg viewBox="0 0 48 48" fill="none" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">' + (ART[n] || ART['Top speaker']) + '</svg>'; };
/** Small line icons for phone, WhatsApp, map and clock. */
var ICON = {
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  wa: '<path d="M3 21l1.6-4.7A8.5 8.5 0 1 1 7.8 19.6Z"/><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l1-1.6-2-1-1 .9a5 5 0 0 1-2.3-2.3l.9-1-1-2Z"/>',
  pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'
};
var icon = function (n) { return '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[n] + '</svg>'; };
var waLink = function (text) { return 'https://wa.me/91' + C.store.whatsapp + (text ? '?text=' + encodeURIComponent(text) : ''); };
var telLink = function () { return 'tel:' + String(C.store.phone).replace(/[^\d+]/g, ''); };
var mapLink = function () { var s = C.store; return s.map || (s.address ? 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(s.name + ', ' + s.address) : ''); };
/** The ready-made WhatsApp message. On a product page it names that product, so staff know at once what the customer wants. */
function waText() {
  var n = C.store.name, p = view && view.name === 'product' && byId(view.arg.id);
  if (p) return 'Hello ' + n + ', I saw the ' + p.name + ' on your website (code ' + p.id + '). Could you please share the best price and availability? Thank you.';
  return 'Hello ' + n + ', I found you on your website and would like help choosing the right DJ / PA sound equipment. Could you please share prices and details? Thank you.';
}
/** The cart as a tidy WhatsApp enquiry slip: date, each item with quantity, price and link, delivery and total. */
function enquiryText(l) {
  var t = totals(), d = new Date(), lines = l.slice(0, 25), base = location.origin;
  var out = ['*ENQUIRY - ' + C.store.name.toUpperCase() + ' WEBSITE*', 'Date: ' + d.getDate() + ' ' + 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[d.getMonth()] + ' ' + d.getFullYear(), '', '*Items*'];
  lines.forEach(function (x, i) { out.push((i + 1) + '. ' + x.p.name, x.p.price ? '    Qty ' + x.qty + ' x ' + rs(x.p.price) + ' = *' + rs(x.p.price * x.qty) + '*' : '    Qty ' + x.qty + ' - *price please*', '    ' + base + '/p/' + x.p.id); });
  var ask = l.filter(function (x) { return !x.p.price; }).length;
  if (l.length > lines.length) out.push('...and ' + (l.length - lines.length) + ' more items in my cart');
  if (ask === l.length) out.push('', 'Please send me the price and availability of these items. Thank you.');
  else out.push('', 'Items total: ' + rs(t.sub) + (ask ? ' (+ ' + ask + ' item' + (ask > 1 ? 's' : '') + ' price to be confirmed)' : ''), 'Delivery: ' + (t.fee ? rs(t.fee) : 'Free'), '*Total: ' + rs(t.total) + '* (including GST)', '', 'Please confirm availability and your best price. Thank you.');
  return out.join('\n');
}
/** Call, WhatsApp and Location buttons. Only the ones that are filled in under Settings are shown. */
function contactBtns() {
  var s = C.store, out = [];
  if (s.phone) out.push('<a class="cbtn" href="' + esc(telLink()) + '">' + icon('phone') + '<span><b>Call us</b><small>' + esc(s.phone) + '</small></span></a>');
  if (s.whatsapp) out.push('<a class="cbtn wa" href="' + esc(waLink(waText())) + '" target="_blank" rel="noopener">' + icon('wa') + '<span><b>WhatsApp</b><small>Chat with us</small></span></a>');
  if (mapLink()) out.push('<a class="cbtn" href="' + esc(mapLink()) + '" target="_blank" rel="noopener">' + icon('pin') + '<span><b>Location</b><small>Get directions</small></span></a>');
  return out.join('');
}
var yt = function (id) { return 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg'; };
/** The main picture: first photo, else the YouTube picture, else a drawing. */
/** Shown where a product has no photo yet: the full logo in big boxes, the red M in small ones (CSS picks). */
var NOPHOTO = '<span class="nophoto"><img class="lg" src="/logo.png" alt=""><img class="mk" src="/icon.png" alt=""></span>';
var pic = function (p) {
  var f = p.media.filter(function (m) { return m.k === 'p'; })[0], y = p.media.filter(function (m) { return m.k === 'y'; })[0], u = f ? C.media + f.t : y ? yt(y.s) : '';
  return '<span class="pic">' + (u ? '<img loading="lazy" src="' + esc(u) + '" alt="' + esc(p.name) + '" data-fallback="' + esc(p.part || CATART[p.cat] || '') + '">' : NOPHOTO) + (p.media.some(function (m) { return m.k !== 'p'; }) ? '<span class="vid">Video</span>' : '') + '</span>';
};
/** Small picture for lists, and a product name that opens its page with the large photos. */
/* ---------- "What is included" lists: a photo of each item from the shop ---------- */
var BRANDS_RX = [[/\bn[\s-]*labs?\b/g, ' nlabs '], [/\bnx[\s-]*(audio)?/g, ' nxaudio '], [/\bd\s*b\s*x\b/g, ' dbx ']];
var STOP = { with: 1, and: 1, for: 1, the: 1, of: 1, box: 1, amp: 1, amplifier: 1, speaker: 1, spk: 1, warranty: 1, year: 1, years: 1, channel: 1, mic: 1, microphone: 1, kit: 1, set: 1, case: 1, cable: 1, cables: 1 };
var BRANDTOK = { nlabs: 1, nxaudio: 1, yamaha: 1, numark: 1, dbx: 1, dynamite: 1, digimore: 1, lavoce: 1, pioneer: 1, jbl: 1, behringer: 1, shure: 1, sennheiser: 1, bose: 1 };
/** Words of a name, tidied so "N-Labs QX 2", "NLABS QX2" and "n lab qx-2" all give the same model "qx2". */
function nameTokens(name) {
  var x = String(name || '').toLowerCase().replace(/\([^)]*\)/g, ' ');
  BRANDS_RX.forEach(function (r) { x = x.replace(r[0], r[1]); });
  var t = [];       // "audio154" -> audio 154, "750hf" -> 750 hf
  x.replace(/[^a-z0-9.]+/g, ' ').split(' ').forEach(function (w) { if (!w) return; var m = /^([a-z]{4,})(\d[a-z0-9.]*)$/.exec(w), h = /^(\d+)(hf|lf|mf)$/.exec(w); if (m) t.push(m[1], m[2]); else if (h) t.push(h[1], h[2]); else t.push(w.replace(/\.$/, '')); });
  var out = [];
  for (var i = 0; i < t.length; i++) { if (/^[a-z]{1,3}$/.test(t[i]) && !BRANDTOK[t[i]] && /^\d/.test(t[i + 1] || '')) { out.push(t[i] + t[i + 1]); i++; } else out.push(t[i]); }
  return out;
}
/** A model number: has a digit, is not a size ("15", "21") and not a unit ("1800w", "10mtr", "8u"). */
var isModel = function (w) { return /\d/.test(w) && !/^\d+(\.\d+)?$/.test(w) ? !/^\d+(\.\d+)?(w|kw|mtr|m|mm|u|ch|hz|khz|inch|v)$/.test(w) : /^\d{3,}$/.test(w); };
/** "mg16" is the same model as "mg16xu"; "m600" is in "djm600"; but "qx2" is not "qx20". */
function sameModel(m, y) {
  if (m === y) return true;
  if (y.indexOf(m) === 0 && /^[a-z]/.test(y.slice(m.length))) return true;
  var at = y.indexOf(m); return m.length >= 4 && /[a-z]/.test(m) && at > 0 && /[a-z]/.test(y[at - 1]) && !/\d/.test(y[at + m.length] || '');
}
var ITEMIX = null;
function itemIndex() {
  if (ITEMIX) return ITEMIX;
  ITEMIX = C.products.filter(function (p) { return !/combo/i.test(p.cat) && !/^mega combo/i.test(p.name); }).map(function (p) { var t = nameTokens(p.brand + ' ' + p.name); return { p: p, t: t, brand: t.filter(function (w) { return BRANDTOK[w]; }) }; });
  return ITEMIX;
}
/** Finds the shop product an item line means, or null when it is not clear. */
function findItem(text) {
  var t = nameTokens(text), models = t.filter(isModel), words = t.filter(function (w) { return !isModel(w) && !BRANDTOK[w] && !STOP[w] && w.length >= 2 && !/^\d/.test(w); }), brand = t.filter(function (w) { return BRANDTOK[w]; });
  if (!models.length) return null;
  var best = null, score = 0;
  itemIndex().forEach(function (x) {
    if (brand.length && x.brand.length && !brand.some(function (b) { return x.brand.indexOf(b) >= 0; })) return;      // another brand
    if (!models.every(function (m) { return x.t.some(function (y) { return sameModel(m, y); }); })) return;            // every model number must be there
    var w = words.filter(function (y) { return x.t.indexOf(y) >= 0; }).length + brand.filter(function (b) { return x.brand.indexOf(b) >= 0; }).length;
    if (!models.some(function (m) { return /[a-z]/.test(m) && m.length >= 3; }) && !w) return;                         // "750" or "Q9" alone is too weak
    var sc = models.length * 3 + w + (x.p.media.some(function (m) { return m.k === 'p'; }) ? 0.5 : 0);
    if (sc > score) { score = sc; best = x.p; }
  });
  return best;
}
/** Specifications: lines that start with "-" become a list with a photo for each item. [P1234] at the end of a line picks the product by hand. */
function specsHtml(p) {
  var out = '', open = false;
  String(p.specs).split('\n').forEach(function (line) {
    var m = /^\s*[-•*]\s*(.+)$/.exec(line);
    if (!m) { if (open) { out += '</ul>'; open = false; } if (line.trim()) out += '<p class="ihead">' + esc(line.trim()) + '</p>'; return; }
    if (!open) { out += '<ul class="incl">'; open = true; }
    var raw = m[1], pick = /\[\s*(P\d+)\s*\]/i.exec(raw), txt = raw.replace(/\s*\[\s*P\d+\s*\]\s*/i, ' ').trim();
    var q = /^(\d+)\s*[x×]\s+(.+)$/i.exec(txt), qty = q ? q[1] : '', name = q ? q[2] : txt;
    var hit = pick ? byId(pick[1].toUpperCase()) : findItem(name);
    if (hit && hit.id === p.id) hit = null;
    var photo = hit && hit.media.some(function (x) { return x.k === 'p'; });
    var link = function (inner, cls) { return '<a class="' + cls + '" href="/p/' + esc(hit.id) + '" data-go="product" data-id="' + esc(hit.id) + '" title="' + esc(hit.name) + '">' + inner + '</a>'; };
    out += '<li>' + (photo ? link(pic(hit), 'ith') : '<span class="ith none">' + NOPHOTO + '</span>') + '<span class="itx">' + (qty ? '<b class="num">' + esc(qty) + ' ×</b> ' : '') + (hit ? link(esc(name), 'iname') : esc(name)) + '</span></li>';
  });
  return out + (open ? '</ul>' : '');
}
var isCombo = function (c) { return /combo/i.test(c || ''); };
var mini = function (p) { return '<span class="mini">' + pic(p) + '</span>'; };
var nameLink = function (p) { return '<a class="nl" href="/p/' + esc(p.id) + '" data-go="product" data-id="' + esc(p.id) + '">' + esc(p.name) + '</a>'; };
/** All photos and videos of one product. A video is loaded only when the customer presses play. */
function gallery(p) {
  if (!p.media.length) return pic(p);
  var part = esc(p.part || CATART[p.cat] || '');
  return '<div class="strip" id="strip" tabindex="0" aria-label="Photos and videos">' + p.media.map(function (m, i) {
    return '<div class="shot">' + (m.k === 'p' ? '<button data-zoom="' + i + '" aria-label="Enlarge photo ' + (i + 1) + '"><img ' + (i ? 'loading="lazy" ' : '') + 'src="' + esc(C.media + m.s) + '" alt="' + esc(p.name) + ', photo ' + (i + 1) + '" data-fallback="' + part + '"></button>' : '<button class="play" data-play="' + i + '">' + (m.k === 'y' ? '<img loading="lazy" src="' + esc(yt(m.s)) + '" alt="">' : '') + '<span>Play video</span></button>') + '</div>';
  }).join('') + '</div>' + (p.media.length > 1 ? '<div class="thumbs">' + p.media.map(function (m, i) { return '<button data-shot="' + i + '" class="' + (i ? '' : 'on') + (m.k === 'p' ? '' : ' v') + '" aria-label="' + (m.k === 'p' ? 'Photo ' : 'Video ') + (i + 1) + '">' + (m.k === 'p' ? '<img loading="lazy" src="' + esc(C.media + m.t) + '" alt="">' : 'Video') + '</button>'; }).join('') + '</div>' : '');
}
function play(i, btn) {
  var m = byId(view.arg.id).media[i], el;
  if (m.k === 'y') { el = document.createElement('iframe'); el.src = 'https://www.youtube-nocookie.com/embed/' + m.s + '?autoplay=1&rel=0'; el.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen'; el.allowFullscreen = true; el.title = 'Product video'; }
  else { el = document.createElement('video'); el.src = C.media + m.s; el.controls = true; el.autoplay = true; el.playsInline = true; }
  btn.replaceWith(el);
}
function zoom(i) {
  var z = $('#zoom'); z.innerHTML = '<button class="btn cue" data-zoomx>Close</button><img src="' + esc(C.media + byId(view.arg.id).media[i].s) + '" alt="Enlarged photo">';
  z.showModal();
}
// A broken photo link is replaced by the drawing.
document.addEventListener('error', function (e) { if (e.target.dataset && 'fallback' in e.target.dataset) e.target.outerHTML = NOPHOTO; }, true);

/* ================= data kept in the browser ================= */
var C = null;                                                    // catalog from the server
var cart = store.get('cart', {});                                // product id -> quantity
var refs = store.get('refs', []);                                // orders and quotes made on this device
var build = Object.assign({ items: {}, suggest: {}, eventType: '', venue: '', crowd: '', requirement: '', budget: '' }, store.get('build', {}));
/** The customer's budget in rupees, or 0 when none is given. */
var budgetOf = function () { var n = Number(String(build.budget || '').replace(/\D/g, '')); return n > 0 ? n : 0; };
var lakh = function (n) { return n >= 100000 && n % 100000 === 0 ? (n / 100000) + ' lakh' : rs(n); };
/** Budget box: amount, quick choices, and how it compares. */
function budgetHtml() {
  var b = budgetOf();
  return '<div class="budget"><label class="f" style="margin:0">Your budget (₹)<input class="inp" data-b="budget" inputmode="numeric" maxlength="11" placeholder="For example 150000" value="' + (b ? b : '') + '" aria-describedby="bhint"></label>' +
    '<div class="bchips" role="group" aria-label="Quick budget">' + [100000, 200000, 300000, 500000, 1000000].map(function (n) { return '<button type="button" class="chip' + (b === n ? ' on' : '') + '" data-budget="' + n + '">₹' + lakh(n) + '</button>'; }).join('') + (b ? '<button type="button" class="link small" data-budget="0">Clear</button>' : '') + '</div>' +
    '<span class="small mute" id="bhint">' + (b ? 'Budget ' + rs(b) + ' including GST' : 'Optional. We use it to show what fits.') + '</span></div>';
}
/** Mega Combos that fit the budget: the three closest below it. */
function comboFit() {
  var b = budgetOf(); if (!b) return '';
  var l = C.products.filter(function (p) { return /combo/i.test(p.cat) && p.price && p.price <= b; }).sort(function (x, y) { return y.price - x.price; }).slice(0, 3);
  if (!l.length) return '';
  return '<div class="card cfit"><h3>Mega Combos in your budget</h3><p class="small mute" style="margin:2px 0 10px">Complete packages, ready to play. Or keep building your own below.</p>' +
    l.map(function (p) { return '<a class="cfrow" href="/p/' + esc(p.id) + '" data-go="product" data-id="' + esc(p.id) + '">' + mini(p) + '<span class="grow"><b>' + esc(p.name) + '</b></span><span class="num">' + rs(p.price) + '</span></a>'; }).join('') + '</div>';
}
var me = store.get('me', {});                                    // delivery details, to save typing next time
var reqIds = {};                                                 // one id per attempt: prevents duplicate orders
var byId = function (id) { return C.products.filter(function (p) { return p.id === id; })[0]; };
function remember(d) { refs = [{ id: d.id, mobile: d.mobile }].concat(refs.filter(function (r) { return r.id !== d.id; })).slice(0, 20); store.set('refs', refs); }
function cartLines() { return Object.keys(cart).map(function (id) { return { p: byId(id), qty: cart[id] }; }).filter(function (l) { return l.p && l.p.stock !== 0; }); }
/** True when some cart item has no price yet: then the cart goes only as a WhatsApp enquiry, not to online checkout. */
function cartUnpriced() { return cartLines().some(function (l) { return !l.p.price; }); }
/* ---------- staff mode: the same shop, but products go into a quote for a customer ---------- */
var sq = store.get('sq', []);                                    // quote being made: [{ id, name, qty, price }]
var sc = { delivery: '0', days: '7', note: '', name: '', mobile: '', city: '' };      // customer details, kept only until the page is closed
var sent = null;                                                 // the quote just made
var staff = function () { return C && C.staff; };
var shut = function () { return C.closed && !C.staff; };         // closed to customers
function saveSq() { store.set('sq', sq); var n = sq.length; $('#cartN').hidden = !n; $('#cartN').textContent = n; }
function addSq(id, n) {
  sent = null;
  var p = byId(id), l = sq.filter(function (x) { return x.id === id; })[0];
  if (l) l.qty = Math.min(999, Number(l.qty) + (n || 1)); else sq.push({ id: id, name: p.name, qty: n || 1, price: p.price || '' });
  saveSq(); toast(p.name + (l ? ': quantity is now ' + l.qty + '.' : ' added to the quote.') + (p.stock === 0 ? ' It is out of stock.' : ''));
}
function sqTotal() { return sq.reduce(function (a, l) { return a + Number(l.qty) * Number(l.price); }, 0) + Number(sc.delivery); }
function staffQuote() {
  if (sent) return '<div class="card"><h1>Quote <span class="num">' + esc(sent.quote.id) + '</span> is ready</h1><p>For ' + esc(sent.quote.name) + ', ' + esc(sent.quote.mobile) + '. Total <b class="num">' + rs(sent.quote.total) + '</b>.</p><div class="row wrapx">' + (sent.wa ? '<a class="btn" target="_blank" rel="noopener" data-wa="' + esc(sent.wa.id) + '" href="https://wa.me/91' + esc(sent.wa.mobile) + '?text=' + encodeURIComponent(sent.wa.text) + '">Send on WhatsApp</a>' : '') + '<a class="btn line" href="/admin#' + esc(sent.quote.id) + '">Change it, or save as PDF</a><button class="btn line" data-sqnew>Make another quote</button></div>' + (sent.wa ? '<p class="small mute">WhatsApp opens with this message. Press send there.</p><p class="note ok" style="white-space:pre-line;overflow-wrap:anywhere">' + esc(sent.wa.text) + '</p>' : '') + '</div>';
  var f = function (n, l, x) { return '<label class="f">' + l + '<input name="' + n + '" data-sc="' + n + '" value="' + esc(sc[n]) + '" ' + x + '></label>'; };
  return '<h1 style="margin-bottom:16px">Quote for a customer</h1><form id="squote" class="split" novalidate><div class="card">' + (sq.length ? sq.map(function (l, i) {
    return '<div class="sq" data-i="' + i + '">' + (byId(l.id) ? mini(byId(l.id)) : '<span class="mini"></span>') + '<input class="inp n" data-sk="name" maxlength="200" aria-label="Item" value="' + esc(l.name) + '"><label class="small mute">Quantity<input class="inp" data-sk="qty" type="number" min="1" max="999" value="' + esc(l.qty) + '"></label><label class="small mute">Price each, with GST<input class="inp" data-sk="price" type="number" min="1" step="0.01" placeholder="Type a price" value="' + esc(l.price) + '"></label><button type="button" class="link small" data-sqrm="' + i + '">Remove</button></div>';
  }).join('') : '<p class="mute">Nothing added yet. Open a product or category and press "Add to quote".</p>') + '<div class="row wrapx" style="margin-top:14px"><button type="button" class="btn line" data-go="list">Add more products</button><button type="button" class="btn line" data-sqadd>Add something not in the list</button></div><div class="two" style="margin-top:18px">' + f('delivery', 'Delivery charge', 'type="number" min="0" step="0.01"') + f('days', 'Valid for how many days', 'type="number" min="1" max="90"') + '</div><label class="f" style="margin:0">Note for the customer (optional)<textarea name="note" data-sc="note" rows="3" maxlength="500" placeholder="Warranty, delivery time, payment terms">' + esc(sc.note) + '</textarea></label></div>' +
    '<aside class="card sticky"><h3 style="margin-bottom:10px">Customer</h3>' + f('name', 'Name', 'maxlength="60" required') + f('mobile', 'WhatsApp number', 'type="tel" inputmode="numeric" maxlength="16" required') + f('city', 'City', 'maxlength="60" required') + '<div class="sum t"><span>Total</span><span class="num" id="sqt">' + rs(sqTotal()) + '</span></div><button class="btn full" style="margin-top:12px"' + (sq.length ? '' : ' disabled') + '>Make quote</button></aside></form>';
}

function saveCart() { if (staff()) return saveSq(); store.set('cart', cart); var n = cartLines().reduce(function (a, l) { return a + l.qty; }, 0); $('#cartN').hidden = !n; $('#cartN').textContent = n; }
function saveBuild() { store.set('build', build); }
/** After the budget changes: the summary, the combo suggestions and any open product list are drawn again. The box being typed in is left alone. */
function budgetChanged(redrawBox) {
  var bx = $('.budget'); if (bx && redrawBox) bx.outerHTML = budgetHtml();
  else if (bx) { var b = budgetOf(); $('#bhint').textContent = b ? 'Budget ' + rs(b) + ' including GST' : 'Optional. We use it to show what fits.'; [].forEach.call(bx.querySelectorAll('[data-budget]'), function (c) { c.classList.toggle('on', Number(c.dataset.budget) === b); }); }
  var cf = $('#cfit'); if (cf) cf.innerHTML = comboFit();
  [].forEach.call(document.querySelectorAll('.slot .opts'), function (o) { var part = o.closest('.slot').id; var f = C.parts.filter(function (n) { return 'slot-' + n.replace(/\W/g, '') === part; })[0]; if (f) o.innerHTML = optsHtml(C.products.filter(function (p) { return p.part === f; })); });
  keepForm(); $('#bsum').innerHTML = buildSum();
}
function totals() { var sub = cartLines().reduce(function (a, l) { return a + (l.p.price || 0) * l.qty; }, 0); sub = Math.round(sub * 100) / 100; var s = C.store, fee = s.freeAbove && sub >= s.freeAbove ? 0 : s.deliveryFee; return { sub: sub, fee: fee, total: Math.round((sub + fee) * 100) / 100 }; }
function addCart(id, n) {
  var p = byId(id), q = (cart[id] || 0) + n, max = p.stock === null ? 999 : p.stock;
  if (q > max) { toast('Only ' + max + ' in stock.', true); q = max; } else toast(p.name + ' added to your cart.');
  if (q > 0) cart[id] = q; saveCart();
}
function addBuild(id, n) { build.items[id] = Math.min(999, (build.items[id] || 0) + (n || 1)); saveBuild(); }

/* ================= moving between pages ================= */
var view = { name: 'home', arg: {} };
/** Every page has a real address, so it can be shared, bookmarked and found by Google. */
function pathOf(v) {
  var a = v.arg, e = encodeURIComponent, q;
  if (v.name === 'list') { q = ['q', 'cat', 'sub', 'brand', 'sort', 'priced', 'all'].filter(function (k) { return a[k]; }).map(function (k) { return k + '=' + e(a[k]); }).join('&'); return '/search' + (q ? '?' + q : ''); }
  if (v.name === 'ref') return '/track?id=' + e(a.id);
  return { home: '/', product: '/p/' + e(a.id), cart: '/cart', checkout: '/checkout' + (a.quote ? '?quote=' + e(a.quote.id) : ''), orders: '/track', builder: '/builder' }[v.name];
}
function viewOf(loc) {
  var p = loc.pathname.split('/'), g = new URLSearchParams(loc.search), id = refNo(g.get('id') || g.get('quote') || ''), known = refs.filter(function (r) { return r.id === id; })[0];
  if (p[1] === 'p') return { name: 'product', arg: { id: decodeURIComponent(p[2] || '') } };
  if (p[1] === 'search') return { name: 'list', arg: { q: g.get('q') || '', cat: g.get('cat') || '', sub: g.get('sub') || '', brand: g.get('brand') || '', sort: g.get('sort') || '', priced: g.get('priced') || '', all: g.get('all') || '' } };
  if (id && known) return { name: 'ref', arg: { id: known.id, mobile: known.mobile } };
  if (p[1] === 'track' || id) return { name: 'orders', arg: { id: id } };
  return { name: { cart: 'cart', checkout: 'checkout', builder: BUILDER ? 'builder' : 'home' }[p[1]] || 'home', arg: {} };
}
var TITLES = { home: 'DJ and PA systems', list: 'Products', cart: 'Cart', checkout: 'Checkout', orders: 'Track order', ref: 'Your order', builder: 'Build your own DJ system' };
var depth = (history.state && history.state.d) || 0;          // pages visited inside the shop in this tab
/** The "Build your DJ system" page is switched off. Its code is kept, so it can be switched on again by setting this to true. */
var BUILDER = false;
function go(name, arg, fromHistory) {
  if (name === 'builder' && !BUILDER) { name = 'home'; arg = {}; }      // old links to the builder open the home page
  view = { name: name, arg: arg || {} };
  if (!fromHistory) history.pushState({ d: ++depth }, '', pathOf(view));
  draw(); if (!fromHistory) window.scrollTo(0, 0); $('#main').focus({ preventScroll: true });
  document.title = (name === 'product' && byId(view.arg.id) ? byId(view.arg.id).name : TITLES[name] || 'Products') + ' | ' + C.store.name;
}
function draw() { $('#sug').hidden = true; $('#q').value = view.name === 'list' && view.arg.q || ''; var closed = shut() && !(view.name === 'orders' || view.name === 'ref' || view.name === 'checkout' && view.arg.quote); $('#main').innerHTML = (closed || view.name === 'home' ? '' : crumbs()) + VIEWS[closed ? 'closed' : view.name](view.arg); if (!closed && AFTER[view.name]) AFTER[view.name](view.arg); var fab = $('#wafab'); if (fab && C.store.whatsapp) fab.href = waLink(waText()); }

/* ================= pieces of HTML ================= */
/** Splits "Amplifiers,Speakers" into a list. Several ticks in the filter panel travel in the address this way. */
var LIST = function (v) { return String(v || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); };
/** "wquo0001" -> "WQuo0001"; other numbers in capitals. */
var refNo = function (v) { var s = String(v || '').trim().replace(/\s+/g, ''); return /^wquo\d+$/i.test(s) ? 'WQuo' + s.slice(4) : s.toUpperCase(); };
var lc = function (x) { return String(x || '').toLowerCase(); };
/** Back button and the path to this page. Each part except the last can be clicked. */
function crumbs() {
  var a = view.arg, parts = [], L = function (t, attrs, href) { parts.push({ t: t, attrs: attrs, href: href }); };
  var listLink = function (cat, sub) { return { attrs: 'data-go="list" data-cat="' + esc(cat) + '" data-sub="' + esc(sub || '') + '"', href: '/search?cat=' + encodeURIComponent(cat) + (sub ? '&sub=' + encodeURIComponent(sub) : '') }; };
  if (view.name === 'list') {
    var cats = LIST(a.cat), subs = LIST(a.sub), brs = LIST(a.brand);
    if (a.q) L('Search: "' + a.q + '"');
    else if (!cats.length && !brs.length) L(a.priced ? 'Ready to order' : 'All products');
    if (cats.length) { var c = listLink(a.cat); L(cats.join(', '), c.attrs, c.href); }
    if (subs.length) { var u = listLink(a.cat, a.sub); L(subs.join(', '), u.attrs, u.href); }
    if (brs.length) L(brs.map(function (b) { return b === '-' ? 'Other brands' : brandName(b); }).join(', '));
  } else if (view.name === 'product') {
    var p = byId(a.id);
    if (p) { var x = listLink(p.cat); L(p.cat, x.attrs, x.href); if (p.sub) { var y = listLink(p.cat, p.sub); L(p.sub, y.attrs, y.href); } L(p.name); }
  } else L(view.name === 'cart' && staff() ? 'Quote' : TITLES[view.name] || '');
  var last = parts.length - 1;
  return '<nav class="crumbs" aria-label="You are here"><button class="back" data-back>' + '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>Back</button>' +
    '<ol><li><a href="/" data-go="home">Home</a></li>' + parts.map(function (x, i) { return '<li>' + (i < last && x.attrs ? '<a href="' + esc(x.href) + '" ' + x.attrs + '>' + esc(x.t) + '</a>' : '<span' + (i === last ? ' aria-current="page"' : '') + '>' + esc(x.t) + '</span>') + '</li>'; }).join('') + '</ol></nav>';
}
var filtersOpen = false;     // on a phone the filter panel stays open while the customer ticks boxes
/** Left-side filter panel: tick boxes for category, subcategory and brand, with how many products each has. */
function filterPanel(a, f) {
  var box = function (kind, val, label, n, on) { return '<label class="fx"><input type="checkbox" data-fx="' + kind + '" value="' + esc(val) + '"' + (on ? ' checked' : '') + '><span>' + esc(label) + '</span><small class="num">' + n + '</small></label>'; };
  var group = function (title, rows) { return rows ? '<fieldset class="fg"><legend>' + title + '</legend>' + rows + '</fieldset>' : ''; };
  var catRows = categories().map(function (c) { var n = f.base.filter(function (p) { return inCat(p, c); }).length, on = f.cats.some(function (x) { return lc(x) === lc(c); }); return n || on ? box('cat', c, c, n, on) : ''; }).join('');
  var subCount = {}; f.inCats.forEach(function (p) { if (p.sub) subCount[p.sub] = (subCount[p.sub] || 0) + 1; });
  var subNames = f.cats.length === 1 ? subsOf(f.cats[0], f.inCats) : Object.keys(subCount).sort();
  var subRows = f.cats.length ? subNames.map(function (x) { return box('sub', x, x, subCount[x] || 0, f.subs.some(function (y) { return lc(y) === lc(x); })); }).join('') : '';
  var brandRows = brandList(f.inSubs).map(function (b) { var other = b.key === '-'; return box('brand', other ? '-' : b.name, other ? 'Other brands' : b.name, b.n, f.brs.indexOf(b.key) >= 0); }).join('');
  var active = f.cats.length + f.subs.length + f.brs.length;
  var wide = window.matchMedia('(min-width: 861px)').matches;
  return '<details class="fpanel"' + (wide || filtersOpen ? ' open' : '') + '><summary>Filters' + (active ? ' <b class="fcount">' + active + '</b>' : '') + '</summary><div class="fbody">' +
    (active ? '<button class="link small" data-fclear>Clear all filters</button>' : '') +
    group('Category', catRows) + group('Type', subRows) + group('Brand', brandRows) +
    '<button class="btn full fshow" data-fshow>Show ' + f.count + (f.count === 1 ? ' product' : ' products') + '</button></div></details>';
}

function priceHtml(p) {
  if (!p.price) return '<span class="price">Ask for price</span>';
  var off = p.mrp > p.price ? Math.round((1 - p.price / p.mrp) * 100) : 0;
  return '<span class="price num">' + rs(p.price) + '</span>' + (off ? ' <span class="mrp num">' + rs(p.mrp) + '</span> <span class="small">' + off + '% off</span>' : '');
}
function actBtn(p, full) {
  if (staff()) return '<button class="btn cue ' + (full ? 'full' : '') + '" data-sq="' + esc(p.id) + '">Add to quote</button>';
  if (p.stock === 0) return '<button class="btn line ' + (full ? 'full' : '') + '" disabled>Out of stock</button>';
  return '<button class="btn cue ' + (full ? 'full' : '') + '" data-add="' + esc(p.id) + '">Add to cart</button>';
}
function tile(p) {
  return '<article class="p"><a class="open" href="/p/' + esc(p.id) + '" data-go="product" data-id="' + esc(p.id) + '">' + pic(p) + '<span class="in" style="display:block"><span class="small mute">' + esc(p.brand || p.cat) + '</span><span class="nm">' + esc(p.name) + '</span><span style="display:block;margin:6px 0">' + priceHtml(p) + '</span></span></a><div class="act">' + actBtn(p, true) + '</div></article>';
}
function qtyBox(kind, id, q) { return '<span class="qty"><button type="button" data-q="' + kind + '" data-id="' + esc(id) + '" data-d="-1" aria-label="Less">−</button><input type="number" inputmode="numeric" min="1" max="999" value="' + q + '" data-qi="' + kind + '" data-id="' + esc(id) + '" aria-label="Quantity"><button type="button" data-q="' + kind + '" data-id="' + esc(id) + '" data-d="1" aria-label="More">+</button></span>'; }
function starText(n) { n = Math.round(n); return '<span class="stars" aria-label="' + n + ' out of 5 stars">' + '★★★★★'.slice(0, n) + '☆☆☆☆☆'.slice(0, 5 - n) + '</span>'; }
function field(name, label, val, extra) { return '<label class="f">' + label + '<input name="' + name + '" value="' + esc(val || '') + '" ' + (extra || '') + '></label>'; }
function contact() { var w = C.store.whatsapp, t = C.store.phone; return (w ? '<a href="https://wa.me/91' + esc(w) + '" target="_blank" rel="noopener">WhatsApp us</a>' : '') + (w && t ? ' or ' : '') + (t ? 'call <a href="tel:' + esc(String(t).replace(/[^\d+]/g, '')) + '">' + esc(t) + '</a>' : '') || 'contact us'; }
function linesHtml(lines, quote) {
  return lines.map(function (l) { return '<div class="sum"><span>' + esc(l.qty) + ' × ' + esc(l.name) + '</span><span class="num" style="white-space:nowrap">' + (l.price ? rs(l.price * l.qty) : quote ? 'To be priced' : '') + '</span></div>'; }).join('');
}

/** Word search: every typed word must appear somewhere; matches in the name count most. */
function find(q) {
  var words = q.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean);
  if (!words.length) return C.products.slice();
  return C.products.map(function (p) {
    var name = p.name.toLowerCase(), all = (name + ' ' + p.brand + ' ' + p.cat + ' ' + p.part + ' ' + p.specs).toLowerCase(), tight = all.replace(/[^a-z0-9]/g, ''), score = 0;
    for (var i = 0; i < words.length; i++) {
      var w = words[i], one = w.length > 3 ? w.replace(/s$/, '') : w;         // "amplifiers" also finds "amplifier"
      if (name.indexOf(one) >= 0) score += name.indexOf(one) === 0 ? 6 : 4;
      else if (all.indexOf(one) >= 0) score += 2;
      else if (tight.indexOf(one.replace(/\./g, '')) >= 0) score += 1;        // "cpa800" finds "CPA 800"
      else return null;
    }
    return { p: p, s: score };
  }).filter(Boolean).sort(function (a, b) { return b.s - a.s; }).map(function (x) { return x.p; });
}

/* ================= the pages ================= */
var PART_TEXT = {
  'Source': 'Where the music starts: DJ controller, player or laptop', 'Mixer': 'Blends music and mics, sets the levels', 'Microphone': 'For the MC, singer or speaker',
  'Processor': 'Tunes the sound and protects the speakers', 'Amplifier': 'Gives power to speakers without a built-in amplifier', 'Top speaker': 'Voice and melody, aimed at the crowd', 'Subwoofer': 'The bass you feel', 'Cables': 'Signal and speaker cables, connectors'
};
var STEPS = ['Placed', 'Confirmed', 'Packed', 'Shipped', 'Out for delivery', 'Delivered'];

var VIEWS = {
  home: function () {
    var st = C.store, cats = categories(), r = C.rating;
    var buy = C.products.filter(function (p) { return p.price && p.stock !== 0; });
    var withPic = function (l) { return l.filter(function (p) { return p.media.some(function (m) { return m.k === 'p'; }); }); };
    // Banner: who we are, how to reach us, and three product photos.
    var show = cats.map(function (c) { return withPic(C.products.filter(function (p) { return inCat(p, c); }))[0]; }).filter(Boolean).slice(0, 3);
    var hero = '<section class="hero"><div class="hl">' + (st.tagline ? '<p class="eyebrow">' + esc(st.tagline) + '</p>' : '') +
      '<h1>DJ, PA and pro audio from the brands you trust</h1><p class="lead">Speakers, amplifiers, mixers, microphones and more. Ask us for the best price, or build your own system and get a quote.</p>' +
      '<div class="cbtns">' + contactBtns() + '</div></div>' +
      (show.length ? '<div class="hr">' + show.map(function (p) { return '<a href="/p/' + esc(p.id) + '" data-go="product" data-id="' + esc(p.id) + '" aria-label="' + esc(p.name) + '">' + pic(p) + '</a>'; }).join('') + '</div>' : '') + '</section>';
    // Shop by category: one picture tile each.
    var tiles = '<div class="sec"><h2>Shop by category</h2></div><div class="ctiles">' + cats.map(function (c) {
      var l = C.products.filter(function (p) { return inCat(p, c); }), f = withPic(l)[0] || l[0];
      return '<a class="ctile' + (isCombo(c) ? ' hot' : '') + '" href="/search?cat=' + encodeURIComponent(c) + '" data-go="list" data-cat="' + esc(c) + '">' + (isCombo(c) ? '<span class="ribbon">OFFER</span>' : '') + (f ? pic(f) : '') + '<span><b>' + esc(c) + '</b><small>' + l.length + (l.length === 1 ? ' product' : ' products') + '</small></span></a>';
    }).join('') + '</div>';
    // Shop by brand: logos, most products first.
    var bl = brandList(C.products).filter(function (b) { return b.key !== '-'; });
    var brands = bl.length ? '<div class="sec"><h2>Shop by brand</h2></div><div class="blogos">' + bl.map(function (b) {
      var logo = logoOf(b.name);
      return '<a class="bl' + (logo ? '' : ' noimg') + '" href="/search?brand=' + encodeURIComponent(b.name) + '" data-go="list" data-brand="' + esc(b.name) + '" title="' + esc(b.name) + '">' + (logo ? '<img loading="lazy" src="' + esc(logo) + '" alt="' + esc(b.name) + '">' : '<b>' + esc(b.name) + '</b>') + '</a>';
    }).join('') + '</div>' : '';
    var chain = '<section class="chain"><div><h2>Build your own DJ system</h2><p>Pick each part of the sound chain, see an estimate straight away, and our team confirms the final price.</p></div><ol>' +
      C.parts.map(function (n) { return '<li><button data-go="builder" data-part="' + esc(n) + '">' + art(n) + esc(n) + '</button></li>'; }).join('') +
      '</ol><button class="btn cue" data-go="builder">Start building</button></section>';
    // A few short rows that swipe sideways: the categories with the most photos.
    var rail = function (title, l, attrs, n) { return '<div class="sec"><h2>' + esc(title) + '</h2><button class="link" ' + attrs + '>See all ' + n + '</button></div><div class="rail">' + l.slice(0, 10).map(tile).join('') + '</div>'; };
    var top = cats.map(function (c) { var l = C.products.filter(function (p) { return inCat(p, c); }); return { c: c, l: photoFirst(l), n: withPic(l).length }; })
      .filter(function (x) { return x.n >= 3 && !isCombo(x.c); }).sort(function (a, b) { return b.n - a.n; }).slice(0, 4);
    // Order: the system builder first, then who we are, categories, brands and a few product rows.
    // Mega Combos: a highlighted strip with the lowest price and a swipe row of combos.
    var cc = cats.filter(isCombo)[0], combo = '';
    if (cc) {
      var cl = photoFirst(C.products.filter(function (p) { return inCat(p, cc); })), low = cl.map(function (p) { return p.price; }).filter(Boolean).sort(function (a, b) { return a - b; })[0];
      combo = '<section class="mcombo"><div class="mtop"><div><p class="eyebrow">Special offer</p><h2>' + esc(cc) + '</h2><p>Complete, ready-to-play sound packages: speakers, amplifiers, mixer and cables together, many with a free gift.' + (low ? ' From <b>' + rs(low) + '</b>.' : '') + '</p></div>' +
        '<a class="btn cue" href="/search?cat=' + encodeURIComponent(cc) + '" data-go="list" data-cat="' + esc(cc) + '">See all ' + cl.length + ' combos</a></div><div class="rail">' + cl.slice(0, 12).map(tile).join('') + '</div></section>';
    }
    return (BUILDER ? chain : '') + combo + hero + tiles + brands +
      (buy.length ? rail('Ready to order', buy, 'data-go="list" data-priced="1"', buy.length) : '') +
      top.map(function (x) { return rail(x.c, x.l, 'data-go="list" data-cat="' + esc(x.c) + '" data-all="1"', x.l.length); }).join('') +
      (r.count ? '<div class="sec"><h2>What customers say about our service</h2><span>' + starText(r.average) + ' <b class="num">' + r.average + '</b> <span class="mute">from ' + r.count + (r.count === 1 ? ' rating' : ' ratings') + '</span></span></div><div class="grid">' + C.reviews.map(function (v) { return '<div class="card">' + starText(v.stars) + '<p style="margin:8px 0;overflow-wrap:anywhere">' + esc(v.comment) + '</p><span class="small mute">' + esc(v.name) + ', ' + day(v.time) + '</span></div>'; }).join('') + '</div>' : '');
  },

  list: function (a) {
    // Filters from the address: several categories, subcategories or brands are separated by commas.
    var cats = LIST(a.cat), subs = LIST(a.sub), brs = LIST(a.brand).map(lc);
    var base = find(a.q || '');
    if (a.priced) base = base.filter(function (p) { return p.price && p.stock !== 0; });
    var inCats = cats.length ? base.filter(function (p) { return cats.some(function (c) { return inCat(p, c); }); }) : base;
    var inSubs = subs.length ? inCats.filter(function (p) { return subs.some(function (x) { return lc(x) === lc(p.sub); }); }) : inCats;
    var l = brs.length ? inSubs.filter(function (p) { return brs.indexOf(p.brand ? lc(p.brand) : '-') >= 0; }) : inSubs;
    var bl = brandList(inSubs), one = cats.length === 1 ? cats[0] : '';
    var panel = filterPanel(a, { base: base, inCats: inCats, inSubs: inSubs, cats: cats, subs: subs, brs: brs, count: l.length });
    var chips = one && !a.q ? subBar(a, subsOf(one, inCats)) : '';
    var lay = function (body) { return '<div class="lay">' + panel + '<div class="lmain">' + body + '</div></div>'; };
    // A category first shows its brands as logos. Clicking one (or ticking a brand) shows the products.
    if (cats.length && !a.q && !brs.length && !a.all && bl.length > 1) return lay(chips + brandPage(a, bl, inSubs.length));
    if (!a.q) l = photoFirst(l);
    // Products without a price go last when sorting by price.
    if (a.sort === 'low') l.sort(function (x, y) { return (x.price || 1e12) - (y.price || 1e12); });
    if (a.sort === 'high') l.sort(function (x, y) { return y.price - x.price; });
    var opt = function (v, t, cur) { return '<option value="' + esc(v) + '"' + (v === (cur || '') ? ' selected' : '') + '>' + esc(t) + '</option>'; };
    var what = subs.length === 1 ? subs[0] : one || (cats.length ? cats.join(', ') : '');
    var bname = brs.length === 1 ? (brs[0] === '-' ? 'Other' : brandName(brs[0])) : '';
    var title = a.q ? 'Results for "' + a.q + '"' : bname && what ? bname + ' ' + what : bname ? bname + ' products' : what || (a.priced ? 'Ready to order' : 'All products');
    var logo = bname && bname !== 'Other' && logoOf(bname);
    return lay(chips + '<div class="row between wrapx" style="margin-bottom:16px"><div style="display:flex;gap:14px;align-items:center">' + (logo ? '<img class="blogo" src="' + esc(logo) + '" alt="">' : '') + '<div><h1>' + esc(title) + '</h1><span class="mute">' + l.length + (l.length === 1 ? ' product' : ' products') + '</span></div></div>' +
      '<select class="inp" style="width:auto" data-filter="sort" aria-label="Sort">' + opt('', 'Best match', a.sort) + opt('low', 'Price: low to high', a.sort) + opt('high', 'Price: high to low', a.sort) + '</select></div>' +
      (l.length ? '<div class="grid">' + l.map(tile).join('') + '</div>' : '<div class="card"><h3>No product matches</h3><p>Untick a filter, try a shorter word, or send us what you need on WhatsApp and we will quote it.</p><a class="btn" href="' + esc(waLink(waText())) + '" target="_blank" rel="noopener">Ask on WhatsApp</a></div>'));
  },

  product: function (a) {
    var p = byId(a.id);
    if (!p) return '<div class="card"><h2>This product is no longer listed</h2><p><button class="btn" data-go="list">See all products</button></p></div>';
    var same = C.products.filter(function (x) { return x.cat === p.cat && x.id !== p.id; }).slice(0, 5);
    return '<div class="split"><div class="card"><div style="max-width:640px;margin:0 auto">' + gallery(p) + '</div><p class="mute" style="margin:18px 0 2px">' + esc(p.brand || p.cat) + '</p><h1>' + esc(p.name) + '</h1>' + (p.specs ? specsHtml(p) : '') + (p.watts ? '<p>Power: <b class="num">' + p.watts + ' W</b>' + (p.power ? ' (' + (p.power === 'Active' ? 'amplifier built in' : 'needs an amplifier') + ')' : '') + '</p>' : '') + '</div>' +
      '<aside class="card sticky">' + priceHtml(p) + (p.price ? '<p class="small mute" style="margin:4px 0 12px">Includes ' + p.gst + '% GST</p>' : '<p class="small mute">Add it to a quote and our team will send you the price.</p>') +
      (p.price && p.stock !== 0 ? '<p>' + (p.stock === null ? 'Available to order' : p.stock <= 5 ? 'Only ' + p.stock + ' left' : 'In stock') + '</p>' : '') +
      actBtn(p, true) + (staff() ? '' : (p.price && p.stock !== 0 ? '<button class="btn full" style="margin-top:10px" data-buy="' + esc(p.id) + '">Buy now</button>' : '') + (BUILDER && p.part ? '<button class="link" data-quote="' + esc(p.id) + '" style="margin-top:8px">Use it in my own system</button>' : '')) + '</aside></div>' +
      (same.length ? '<div class="sec"><h2>More in ' + esc(p.cat) + '</h2></div><div class="grid">' + same.map(tile).join('') + '</div>' : '');
  },

  closed: function () { return '<div class="card" style="text-align:center;padding:48px 20px"><h1>Our online store opens soon</h1><p>Have a quote from us? Open it with your quote number and mobile number.</p><button class="btn" data-go="orders">Open my quote</button><p>To order now, ' + contact() + '.</p><p class="small"><a href="/admin?shop">Staff sign in</a></p></div>'; },

  cart: function () {
    if (staff()) return staffQuote();
    var l = cartLines();
    if (!l.length) return '<div class="card"><h1>Your cart is empty</h1><p>Find a product or a Mega Combo and add it to your cart.</p><div class="row wrapx"><button class="btn" data-go="list">Browse products</button></div></div>';
    return '<h1 style="margin-bottom:16px">Cart</h1><div class="split"><div class="card">' + l.map(function (x, i) {
      return '<div class="item"' + (i ? '' : ' style="border:0;margin:0;padding-top:0"') + '>' + mini(x.p) + '<div>' + nameLink(x.p) + '<br><span class="small mute num">' + (x.p.price ? rs(x.p.price) + ' each' : 'Price on enquiry') + '</span></div>' + qtyBox('cart', x.p.id, x.qty) + '<b class="num" style="min-width:90px;text-align:right">' + (x.p.price ? rs(x.p.price * x.qty) : 'Ask for price') + '</b><button class="link small" data-rm="' + esc(x.p.id) + '">Remove</button></div>';
    }).join('') + '</div><aside class="card sticky">' + sumHtml() + (C.store.whatsapp
      // Customers send the cart as a ready-made enquiry slip on WhatsApp; checkout shows only once online payment is open.
      ? '<a class="btn full wabtn" style="margin-top:14px" href="' + esc(waLink(enquiryText(l))) + '" target="_blank" rel="noopener">' + icon('wa') + 'Send enquiry on WhatsApp</a><p class="small mute" style="margin:8px 0 0">Opens WhatsApp to +91 ' + esc(C.store.whatsapp) + ' with your list ready. Just press send.</p>' +
        (C.store.ready && !cartUnpriced() ? '<button class="btn line full" style="margin-top:10px" data-go="checkout">Or pay online: go to checkout</button>' : '')
      : '<button class="btn full" style="margin-top:14px" data-go="checkout" ' + (C.store.ready && !cartUnpriced() ? '' : 'disabled') + '>Go to checkout</button>' + (C.store.ready && !cartUnpriced() ? '' : '<p class="note small">' + (cartUnpriced() ? 'Some items have no price yet. Please ' : 'Online payment is not open yet. Please ') + contact() + ' to order.</p>')) + '</aside></div>';
  },

  checkout: function (a) {
    var q = a.quote;                                     // filled when accepting an approved quote
    if (!q && (!cartLines().length || cartUnpriced())) return VIEWS.cart();   // items without a price can't be paid online
    var st = me.state || 'Karnataka';
    return '<h1 style="margin-bottom:16px">' + (q ? 'Accept quote ' + esc(q.id) : 'Checkout') + '</h1><form id="checkout" class="split" novalidate><div class="card"><h2 style="margin-bottom:14px">Delivery address</h2><div class="two">' +
      field('name', 'Full name', q ? q.name : me.name, 'autocomplete="name" maxlength="60" required') + field('mobile', 'Mobile number (WhatsApp)', q ? q.mobile : me.mobile, 'type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="16" required' + (q ? ' readonly' : '')) + '</div>' +
      field('address', 'House or shop, street, area', me.address, 'autocomplete="street-address" maxlength="250" required') + '<div class="two">' + field('city', 'City', q ? q.city : me.city, 'autocomplete="address-level2" maxlength="60" required') + field('pincode', 'PIN code', me.pincode, 'inputmode="numeric" autocomplete="postal-code" maxlength="6" required') + '</div>' + field('state', 'State', st, 'autocomplete="address-level1" maxlength="60" required') +
      '<h2 style="margin:10px 0 12px">Payment</h2>' + C.store.methods.map(function (m, i) { return '<label class="row" style="padding:10px 0;min-height:44px"><input type="radio" name="method" value="' + esc(m) + '"' + (i ? '' : ' checked') + '> <span><b>' + esc(m) + '</b><br><span class="small mute">' + (m === 'UPI' ? 'Scan a QR code with any UPI app' : 'NEFT, RTGS or IMPS to our bank account') + '</span></span></label>'; }).join('') +
      '</div><aside class="card sticky">' + (q ? linesHtml(q.lines) + sumRows({ sub: q.total - q.delivery, fee: q.delivery, total: q.total }) : linesHtml(cartLines().map(function (l) { return { name: l.p.name, qty: l.qty, price: l.p.price }; })) + sumRows(totals())) + '<button class="btn full" style="margin-top:14px">Place order</button><p class="small mute">You pay on the next page. Unpaid orders are cancelled after ' + C.store.cancelHours + ' hours.</p></aside></form>';
  },

  orders: function (a) {
    return '<div class="split"><div><h1 style="margin-bottom:14px">Track an order or quote</h1><form id="track" class="card">' + field('id', 'Order or quote number', a.id, 'placeholder="WQuo0001 or MG2612-AB3CD4" maxlength="13" autocapitalize="characters" required') + field('mobile', 'Mobile number used for it', me.mobile, 'type="tel" inputmode="numeric" maxlength="16" required') + '<button class="btn">Track</button></form></div>' +
      '<aside class="card"><h3 style="margin-bottom:8px">On this device</h3>' + (refs.length ? refs.map(function (r) { return '<button class="link num" style="display:block" data-ref="' + esc(r.id) + '" data-mobile="' + esc(r.mobile) + '">' + (/^QT/.test(r.id) ? 'Quote ' : 'Order ') + esc(r.id) + '</button>'; }).join('') : '<p class="mute">Orders and quotes you make here will be listed for quick access.</p>') + '</aside></div>';
  },

  ref: function (a) { return a.data ? (a.data.kind === 'quote' ? quoteHtml(a.data) : orderHtml(a.data)) : '<div class="load">Loading ' + esc(a.id) + '…</div>'; },

  builder: function (a) {
    var sel = function (name, label, list) { return '<label class="f">' + label + '<select name="' + name + '" data-b="' + name + '"><option value="">Choose</option>' + list.map(function (o) { return '<option' + (build[name] === o ? ' selected' : '') + '>' + o + '</option>'; }).join('') + '</select></label>'; };
    return '<h1>Build your own DJ system</h1><p class="mute" style="max-width:62ch">Follow the sound from source to speaker. Skip any part you already own. Not sure about one? Let us suggest it.</p><div class="split"><div><div class="card" style="margin-bottom:12px"><div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:0 14px">' +
      sel('eventType', 'What is it for?', ['DJ and wedding events', 'Rental business', 'Club or bar', 'Stage and live band', 'Temple, church or hall', 'School or college', 'Home party', 'Something else']) + sel('venue', 'Where will it play?', ['Indoor', 'Outdoor', 'Both']) + sel('crowd', 'How many people?', ['Up to 100', '100 to 300', '300 to 1000', 'More than 1000']) + '</div>' + budgetHtml() + '</div><div id="cfit">' + comboFit() + '</div>' +
      C.parts.map(function (n) { return '<section class="card slot" id="slot-' + n.replace(/\W/g, '') + '">' + slotHtml(n, a.part === n) + '</section>'; }).join('') + extraHtml() +
      '<div class="card"><label class="f" style="margin:0">Anything else we should know?<textarea rows="3" maxlength="1000" data-b="requirement" placeholder="Speaker size, brands you prefer, equipment you already have">' + esc(build.requirement) + '</textarea></label></div></div><aside class="card sticky" id="bsum">' + buildSum() + '</aside></div>';
  }
};
/** "Microphones" also shows "Wired Microphones" and "Wireless Microphones". */
function inCat(p, cat) { var a = p.cat.toLowerCase(), b = cat.toLowerCase(); return a === b || a.slice(-b.length - 1) === ' ' + b; }
/** Products with a photo come first; otherwise the order stays the same. */
function photoFirst(l) { return l.filter(function (p) { return p.media.length; }).concat(l.filter(function (p) { return !p.media.length; })); }
/** Menu order. A category such as "Wired Microphones" stands next to "Microphones". */
/** Brands in a list of products, most products first. "NX AUDIO" and "NX Audio" count as one. */
function brandList(l) {
  var m = {};
  l.forEach(function (p) { var k = (p.brand || '').toLowerCase(), x = m[k] = m[k] || { key: p.brand ? k : '-', names: {}, n: 0, photo: null }; x.n++; if (p.brand) x.names[p.brand] = (x.names[p.brand] || 0) + 1; if (!x.photo && p.media.some(function (y) { return y.k === 'p'; })) x.photo = p; });
  return Object.keys(m).map(function (k) { var x = m[k]; x.name = Object.keys(x.names).sort(function (a, b) { return x.names[b] - x.names[a]; })[0] || ''; return x; })
    .sort(function (a, b) { return (a.key === '-') - (b.key === '-') || b.n - a.n || a.name.localeCompare(b.name); });
}
/** The usual spelling of a brand, and its logo if one was uploaded. */
function brandName(b) { var x = brandList(C.products).filter(function (y) { return y.key === b.toLowerCase(); })[0]; return x ? x.name : b; }
function logoOf(name) { var k = Object.keys(C.logos).filter(function (n) { return n.toLowerCase() === name.toLowerCase(); })[0]; return k ? C.media + C.logos[k] : ''; }
/** Subcategories of a category that have products, in the order the shop owner made them. */
function subsOf(cat, l) {
  var have = {}; l.forEach(function (p) { if (p.sub) have[p.sub] = 1; });
  var key = Object.keys(C.subs).filter(function (c) { return c.toLowerCase() === cat.toLowerCase(); })[0], order = key ? C.subs[key] : [];
  return order.filter(function (x) { return have[x]; }).concat(Object.keys(have).filter(function (x) { return order.indexOf(x) < 0; }).sort());
}
/** Buttons at the top of a category: All, then each subcategory. */
function subBar(a, list) {
  if (!list.length) return '';
  var b = function (x, t) { return '<a class="chip' + ((a.sub || '') === x ? ' on' : '') + '" href="/search?cat=' + encodeURIComponent(a.cat) + (x ? '&sub=' + encodeURIComponent(x) : '') + '" data-go="list" data-cat="' + esc(a.cat) + '" data-sub="' + esc(x) + '">' + esc(t) + '</a>'; };
  return '<nav class="chips" aria-label="' + esc(a.cat) + ' types">' + b('', 'All ' + a.cat.toLowerCase()) + list.map(function (x) { return b(x, x); }).join('') + '</nav>';
}
/** A category's front page: one tile per brand, with only its logo. The brand name shows where there is no logo yet. */
function brandPage(a, bl, total) {
  var subs = LIST(a.sub), name = subs.length === 1 ? subs[0] : LIST(a.cat).join(', ');
  var q = '/search?cat=' + encodeURIComponent(a.cat) + (a.sub ? '&sub=' + encodeURIComponent(a.sub) : ''), ds = 'data-go="list" data-cat="' + esc(a.cat) + '" data-sub="' + esc(a.sub || '') + '"';
  return '<h1>' + esc(name) + '</h1><p class="mute" style="margin:4px 0 18px">Choose a brand, or tick brands on the left</p><div class="brands">' + bl.map(function (b) {
    var other = b.key === '-', label = other ? 'Other brands' : b.name, logo = !other && logoOf(b.name), v = other ? '-' : b.name;
    return '<a class="brand' + (logo ? '' : ' noimg') + '" href="' + esc(q + '&brand=' + encodeURIComponent(v)) + '" ' + ds + ' data-brand="' + esc(v) + '" title="' + esc(label) + ', ' + b.n + (b.n === 1 ? ' product' : ' products') + '">' + (logo ? '<img src="' + esc(logo) + '" alt="' + esc(label) + '">' : '<b>' + esc(label) + '</b>') + '</a>';
  }).join('') + '<a class="brand all" href="' + esc(q + '&all=1') + '" ' + ds + ' data-all="1"><b>All brands</b><small>' + total + ' products</small></a></div>';
}
function categories() {
  var o = ['combo', 'controller', 'player', 'speaker', 'subwoofer', 'amplifier', 'mixer', 'crossover', 'processor', 'microphone', 'stand', 'case', 'cable', 'accessor'];
  var at = function (c) { for (var i = 0; i < o.length; i++) if (c.toLowerCase().indexOf(o[i]) >= 0) return i; return 99; };
  return C.products.map(function (p) { return p.cat; }).filter(function (c, i, a) { return a.indexOf(c) === i; }).sort(function (a, b) { return at(a) - at(b) || a.length - b.length; });
}
function sumRows(t) { return '<div class="sum"><span>Items</span><span class="num">' + rs(t.sub) + '</span></div><div class="sum"><span>Delivery</span><span class="num">' + (t.fee ? rs(t.fee) : 'Free') + '</span></div><div class="sum t"><span>Total</span><span class="num">' + rs(t.total) + '</span></div><span class="small mute">Includes GST</span>'; }
function sumHtml() { var t = totals(), f = C.store.freeAbove; return '<h3 style="margin-bottom:8px">Order summary</h3>' + sumRows(t) + (cartUnpriced() ? '<p class="note small">Items marked "Ask for price" are not in this total. We will send their price on WhatsApp.</p>' : '') + (f && t.sub < f && t.fee ? '<p class="small">Add ' + rs(f - t.sub) + ' more for free delivery.</p>' : ''); }

/* ---------- order page ---------- */
function orderHtml(o) {
  var tried = o.status === 'Delivery attempted', at = STEPS.indexOf(tried ? 'Out for delivery' : o.status), cancelled = o.status === 'Cancelled';
  var last = function (s) { return o.events.filter(function (e) { return e.status === s; }).pop(); };
  var steps = cancelled ? [['Placed', 'done'], ['Cancelled', 'stop']] : STEPS.map(function (s, i) { return [s, i < at || s === 'Delivered' && i === at ? 'done' : i === at ? 'now' : '']; });
  var refunded = last('Refunded');
  var head = cancelled ? 'Order cancelled' : tried ? 'We could not deliver yet' : { 'Placed': o.payStatus === 'Verifying' ? 'We are checking your payment' : 'Waiting for your payment', 'Confirmed': 'Order confirmed', 'Packed': 'Packed and ready to ship', 'Shipped': 'On the way', 'Out for delivery': 'Out for delivery today', 'Delivered': 'Delivered' }[o.status];
  return '<div class="row between wrapx" style="margin-bottom:16px"><div><h1>' + esc(head) + '</h1><span class="mute">Order <b class="num">' + esc(o.id) + '</b>, placed ' + when(o.created) + '</span></div><button class="btn line" data-refresh>Refresh</button></div><div class="split"><div>' +
    (o.pay ? payHtml(o) : '') + (o.status === 'Delivered' && !o.rated ? rateHtml() : '') + (o.rated ? '<p class="note ok" style="margin-top:0">Thank you for rating our service.</p>' : '') +
    '<div class="card"><ol class="meter">' + steps.map(function (s) {
      var e = last(s[0]), extra = s[0] === 'Out for delivery' && tried ? last('Delivery attempted') : null, note = e && e.note;
      return '<li class="' + s[1] + '"><i aria-hidden="true"><b></b><b></b><b></b><b></b></i><div><strong>' + esc(s[0]) + '</strong>' + (e ? '<span class="small mute">' + when(e.time) + '</span>' : '') + (note ? '<br><span class="small">' + esc(note) + '</span>' : '') + (extra ? '<br><span class="small">Delivery attempted ' + when(extra.time) + (extra.note ? ': ' + esc(extra.note) : '') + '</span>' : '') + (s[0] === 'Shipped' && e && o.expected && o.status !== 'Delivered' ? '<br><span class="small">Expected by ' + esc(o.expected) + '</span>' : '') + '</div></li>';
    }).join('') + '</ol>' + (o.payStatus === 'Refund due' ? '<p class="note">Any amount we received from you will be refunded.</p>' : '') + (refunded ? '<p class="note ok">Refunded. ' + esc(refunded.note) + '</p>' : '') + '</div></div>' +
    '<aside class="card"><h3 style="margin-bottom:8px">Items</h3>' + linesHtml(o.lines) + sumRows({ sub: o.subtotal, fee: o.delivery, total: o.total }) + '<h3 style="margin:18px 0 6px">Deliver to</h3><span style="overflow-wrap:anywhere">' + esc(o.name) + '<br>' + esc(o.address) + '<br>' + esc(o.mobile) + '</span><p class="small">Need help? ' + contact() + '.</p>' + (o.status === 'Placed' && o.payStatus === 'Awaiting payment' ? '<button class="link small" data-cancel="' + esc(o.id) + '">Cancel this order</button>' : '') + '</aside></div>';
}
function copyRow(label, v) { return '<div class="sum"><span>' + label + '<br><b class="num" style="overflow-wrap:anywhere">' + esc(v) + '</b></span><button type="button" class="link small" data-copy="' + esc(v) + '">Copy</button></div>'; }
function payHtml(o) {
  var upi = !!o.pay.upi;
  return '<div class="card" style="margin-bottom:14px"><h2>Pay ' + rs(o.total) + '</h2>' + (o.payStatus === 'Rejected' ? '<p class="note bad">We could not find your last payment. ' + esc((o.events.filter(function (e) { return e.status === 'Payment not found'; }).pop() || {}).note) + '. Check the number and enter it again. Do not pay twice if the money has left your account.</p>' : '') +
    (upi ? '<div class="row wrapx" style="align-items:start;gap:24px;margin:14px 0"><div id="qr" style="width:210px;min-height:40px" class="small mute">Preparing the QR code…</div><div style="flex:1;min-width:220px">' + copyRow('UPI ID', o.pay.upi) + copyRow('Amount', o.total) + '<a class="btn line full" style="margin-top:8px" href="' + esc(upiLink(o)) + '">Open my UPI app</a></div></div>'
      : '<div style="margin:12px 0">' + copyRow('Account name', o.pay.account) + copyRow('Account number', o.pay.number) + copyRow('IFSC', o.pay.ifsc) + (o.pay.bank ? copyRow('Bank', o.pay.bank) : '') + copyRow('Amount', o.total) + copyRow('Write this as the remark', o.id) + '</div>') +
    '<form id="pay">' + field('ref', upi ? 'After paying, enter the 12-digit UTR number' : 'After paying, enter the bank reference number', '', (upi ? 'inputmode="numeric" maxlength="14"' : 'maxlength="30"') + ' required') + '<button class="btn">I have paid</button></form></div>';
}
function upiLink(o) { return 'upi://pay?pa=' + encodeURIComponent(o.pay.upi) + '&pn=' + encodeURIComponent(o.pay.name) + '&am=' + Number(o.total).toFixed(2) + '&cu=INR&tn=' + encodeURIComponent(o.id); }
/** Draws the UPI QR in the browser. The payment details are not sent to any QR website. */
function drawQr(o) {
  var box = $('#qr'); if (!box) return;
  var make = function () { try { var q = window.qrcode(0, 'M'); q.addData(upiLink(o)); q.make(); box.innerHTML = q.createSvgTag({ scalable: true, margin: 8 }); box.firstChild.setAttribute('aria-label', 'UPI QR code'); } catch (e) { none(); } };
  var none = function () { box.textContent = 'The QR code could not load. Please pay to the UPI ID shown here.'; };
  if (window.qrcode) return make();
  var s = document.createElement('script');
  s.src = '/qrcode.js';
  s.onload = make; s.onerror = none; document.head.appendChild(s);
}
function starsIn(name, label) { return '<fieldset class="rate"><legend>' + label + '</legend><div>' + [5, 4, 3, 2, 1].map(function (n) { return '<input type="radio" name="' + name + '" id="' + name + n + '" value="' + n + '"><label for="' + name + n + '" aria-label="' + n + ' stars">★</label>'; }).join('') + '</div></fieldset>'; }
function rateHtml() { return '<form id="rate" class="card" style="margin-bottom:14px"><h2 style="margin-bottom:12px">How was our service?</h2><div class="two">' + starsIn('service', 'Service') + starsIn('delivery', 'Delivery') + '</div><label class="f">Comment (optional)<textarea name="comment" rows="3" maxlength="500"></textarea></label><p class="small mute">We may show your comment and first name on the store.</p><button class="btn">Send rating</button></form>'; }

/* ---------- quote page ---------- */
function quoteHtml(q) {
  var ok = q.status === 'Approved', priced = ok || q.status === 'Ordered' || q.status === 'Expired';
  var head = { Requested: 'We are pricing your system', Approved: 'Your quote is ready', Ordered: 'Quote accepted', Declined: 'We cannot offer this one', Expired: 'This quote has expired' }[q.status] || q.status;
  return '<div class="row between wrapx" style="margin-bottom:16px"><div><h1>' + esc(head) + '</h1><span class="mute">Quote <b class="num">' + esc(q.id) + '</b>, sent ' + when(q.created) + '</span></div><button class="btn line" data-refresh>Refresh</button></div><div class="split"><div class="card"><h3 style="margin-bottom:8px">Your system</h3>' + linesHtml(q.lines, !priced) + (q.requirement ? '<p class="mute" style="white-space:pre-line;overflow-wrap:anywhere">' + esc(q.requirement) + '</p>' : '') + (q.note ? '<p class="note" style="white-space:pre-line"><b>Megatronics:</b> ' + esc(q.note) + '</p>' : '') + '</div><aside class="card sticky">' +
    (priced ? sumRows({ sub: q.total - q.delivery, fee: q.delivery, total: q.total }) : '<div class="sum t" style="border:0;margin:0;padding:0"><span>Estimate</span><span class="num">' + rs(q.estimate) + '</span></div><p class="small mute">Covers the priced parts only. We check that all parts match and confirm the final price.</p>') +
    (ok ? '<p class="small">Valid until ' + day(q.validUntil) + '</p>' + (C.store.ready ? '<button class="btn full" data-accept>Accept and pay</button>' : '<p class="note small">To accept, please ' + contact() + '.</p>') : '') + (q.orderId ? '<button class="btn full" data-ref="' + esc(q.orderId) + '" data-mobile="' + esc(q.mobile) + '">Track order ' + esc(q.orderId) + '</button>' : '') + '<p class="small">Questions? ' + contact() + '.</p></aside></div>';
}

/* ---------- system builder ---------- */
function slotHtml(part, open) {
  var all = C.products.filter(function (p) { return p.part === part; }), mine = all.filter(function (p) { return build.items[p.id]; }), sug = part in build.suggest;
  return '<div class="hd">' + art(part) + '<div><h3>' + esc(part) + '</h3><span class="small mute">' + esc(PART_TEXT[part] || '') + '</span></div></div>' +
    mine.map(function (p) { return buildLine(p); }).join('') +
    (sug ? '<div class="item"><div><label class="small">Megatronics will suggest this. What should it do?<input class="inp" data-sug="' + esc(part) + '" maxlength="120" value="' + esc(build.suggest[part]) + '" placeholder="Example: 2 pieces, strong bass"></label></div><button class="link small" data-unsug="' + esc(part) + '">Remove</button></div>' : '') +
    '<div class="row wrapx" style="margin-top:12px">' + (all.length ? '<button class="btn line" data-open="' + esc(part) + '" aria-expanded="' + !!open + '">' + (open ? 'Close list' : mine.length ? 'Add another' : 'Choose ' + esc(part.toLowerCase())) + '</button>' : '') + (sug ? '' : '<button class="btn line" data-sugadd="' + esc(part) + '">Suggest one for me</button>') + '</div>' +
    (open && all.length ? '<div class="pick">' + (all.length > 6 ? '<input class="inp" type="search" placeholder="Filter by name or brand" aria-label="Filter" data-pfilter="' + esc(part) + '">' : '') + '<div class="opts">' + optsHtml(all) + '</div></div>' : '');
}
function optsHtml(l) {
  var b = budgetOf(), left = b ? b - buildLines().reduce(function (a, x) { return a + x.p.price * x.qty; }, 0) : 0;
  return l.map(function (p) { var over = b && p.price && p.price > left; return '<button data-choose="' + esc(p.id) + '"' + (over ? ' class="overb"' : '') + '>' + mini(p) + '<span class="grow"><b>' + esc(p.name) + '</b><br><span class="small mute">' + esc(p.specs) + '</span></span><span class="num" style="white-space:nowrap;text-align:right">' + (p.price ? rs(p.price) : 'On quote') + (over ? '<br><span class="otb">Over budget</span>' : '') + '</span></button>'; }).join('') || '<p style="padding:0 12px" class="mute">Nothing matches.</p>'; }
function buildLine(p) { return '<div class="item">' + mini(p) + '<div>' + nameLink(p) + '<br><span class="small mute num">' + (p.price ? rs(p.price) + ' each' : 'Price on quote') + '</span></div>' + qtyBox('build', p.id, build.items[p.id]) + '<button class="link small" data-brm="' + esc(p.id) + '">Remove</button></div>'; }
/** Products added from the shop that are not part of the sound chain (for example a party speaker). */
function extraHtml() { var l = C.products.filter(function (p) { return build.items[p.id] && C.parts.indexOf(p.part) < 0; }); return '<section class="card slot" id="slot-extra"' + (l.length ? '' : ' hidden') + '><h3>Other products</h3>' + l.map(buildLine).join('') + '</section>'; }
function buildLines() { return Object.keys(build.items).map(function (id) { return { p: byId(id), qty: build.items[id] }; }).filter(function (l) { return l.p; }); }

/** Simple checks a salesperson would do. Staff still check every system before the price is final. */
function advice() {
  var l = buildLines(), has = function (n) { return n in build.suggest || l.some(function (x) { return x.p.part === n; }); }, tips = [], bar = '';
  var spk = l.filter(function (x) { return (x.p.part === 'Top speaker' || x.p.part === 'Subwoofer') && x.p.power !== 'Active'; }), amps = l.filter(function (x) { return x.p.part === 'Amplifier'; });
  var passive = spk.filter(function (x) { return x.p.power === 'Passive'; });
  if (passive.length && !has('Amplifier')) tips.push('Your speakers need an amplifier. Add one, or let us suggest it.');
  if (amps.length && !has('Top speaker') && !has('Subwoofer')) tips.push('You have an amplifier but no speakers yet. Skip this if you already own them.');
  if (has('Top speaker') && !has('Subwoofer') && build.venue && build.venue !== 'Indoor') tips.push('Bass gets lost outdoors. Consider a subwoofer.');
  if (spk.length && amps.length) {
    if (spk.concat(amps).every(function (x) { return x.p.watts; })) {
      var sum = function (a) { return a.reduce(function (t, x) { return t + x.p.watts * x.qty; }, 0); }, need = sum(spk), got = sum(amps), r = got / need;
      var lit = Math.max(1, Math.min(12, Math.round(r * 6)));                // 1.0x = 6 bars, 1.5x = 9 bars, 2x = 12 bars
      bar = '<h3 style="margin-top:16px">Power match</h3><div class="power" aria-hidden="true">' + Array.apply(null, Array(12)).map(function (_, i) { return '<b class="' + (i < lit ? (i < 6 ? 'a' : i < 11 ? 'g' : 'r') : '') + '"></b>'; }).join('') + '</div><p class="small" style="margin:0">' + (r < 1 ? 'The amplifier is weaker than the speakers.' : r < 1.25 ? 'Enough power, with little headroom.' : r <= 1.8 ? 'Good match.' : 'The amplifier is much stronger than the speakers.') + ' <span class="num mute">' + got + ' W for ' + need + ' W of speakers.</span></p>';
    } else tips.push('We will check that the amplifier power suits your speakers.');
  }
  return bar + tips.map(function (t) { return '<p class="note small" style="margin:12px 0 0">' + t + '</p>'; }).join('');
}
function buildSum() {
  var l = buildLines(), s = Object.keys(build.suggest), est = l.reduce(function (a, x) { return a + x.p.price * x.qty; }, 0), open = l.filter(function (x) { return !x.p.price; }).length + s.length, any = l.length || s.length || build.requirement.trim();
  return '<h3 style="margin-bottom:8px">Your system</h3>' + (l.length || s.length ? linesHtml(l.map(function (x) { return { name: x.p.name, qty: x.qty, price: x.p.price }; }), true) + s.map(function (n) { return '<div class="sum"><span>' + esc(n) + '</span><span>We suggest</span></div>'; }).join('') : '<p class="mute">Nothing added yet.</p>') +
    '<div class="sum t"><span>Estimate</span><span class="num">' + rs(est) + '</span></div><span class="small mute">' + (open ? open + (open === 1 ? ' part is' : ' parts are') + ' not priced yet. ' : '') + 'Includes GST. Delivery is added in the final quote.</span>' + budgetBar(est) + advice() +
    (staff() ? '<button class="btn full" style="margin-top:16px" data-sqbuild' + (l.length || s.length ? '' : ' disabled') + '>Move these to the quote</button>' : '<form id="quote" style="margin-top:16px" novalidate>' + field('name', 'Full name', me.name, 'autocomplete="name" maxlength="60"') + field('mobile', 'Mobile number (WhatsApp)', me.mobile, 'type="tel" inputmode="numeric" maxlength="16"') + field('city', 'City', me.city, 'maxlength="60"') + '<button class="btn full"' + (any ? '' : ' disabled') + '>Get my quote</button></form>');
}
/** Estimate against budget: green while it fits, red when it goes over. */
function budgetBar(est) {
  var b = budgetOf(); if (!b) return '';
  var pc = Math.min(100, Math.round(est / b * 100)), over = est > b;
  return '<div class="bbar' + (over ? ' over' : '') + '"><div class="sum"><span>Budget</span><span class="num">' + rs(b) + '</span></div><i aria-hidden="true"><b style="width:' + pc + '%"></b></i><span class="small">' + (over ? rs(est - b) + ' over budget' : rs(b - est) + ' left') + '</span></div>';
}
function refreshBuild(part, open) {
  keepForm();
  if (part && C.parts.indexOf(part) >= 0) $('#slot-' + part.replace(/\W/g, '')).innerHTML = slotHtml(part, open);
  var x = $('#slot-extra'); if (x) x.outerHTML = extraHtml();
  $('#bsum').innerHTML = buildSum(); saveBuild();
}
/** Remembers typed contact details before that part of the page is drawn again. */
function keepForm() { var f = $('#quote'); if (f) ['name', 'mobile', 'city'].forEach(function (k) { me[k] = f.elements[k].value; }); }

/* ---------- things to do after a page is drawn ---------- */
var AFTER = {
  product: function () {            // the small pictures follow the swipe
    var st = $('#strip'); if (st) st.addEventListener('scroll', function () { var n = Math.round(st.scrollLeft / st.clientWidth); $$('.thumbs button').forEach(function (b, i) { b.classList.toggle('on', i === n); }); }, { passive: true });
  },
  ref: function (a) { if (!a.data) loadRef(a.id, a.mobile); else if (a.data.pay && a.data.pay.upi) drawQr(a.data); },
  builder: function (a) { if (a.part) { var el = $('#slot-' + a.part.replace(/\W/g, '')); if (el) setTimeout(function () { window.scrollTo(0, el.getBoundingClientRect().top + window.pageYOffset - 130); }, 30); } }
};
function showRef(d, replace) { remember(d); if (replace) { view = { name: 'ref', arg: { id: d.id, mobile: d.mobile, data: d } }; draw(); } else go('ref', { id: d.id, mobile: d.mobile, data: d }); }
function loadRef(id, mobile) {
  return call('track', { id: id, mobile: mobile }).then(function (r) { if (view.name === 'ref' && view.arg.id === id) showRef(r.data, true); }, function (e) { toast(e.message, true); if (view.name === 'ref' && !view.arg.data) go('orders'); });
}
/** Shows the first missing field instead of sending an incomplete form. */
function formData(f) {
  var d = {}, bad = null;
  $$('input,textarea,select', f).forEach(function (i) { if (i.type === 'radio') { if (i.checked) d[i.name] = i.value; } else if (i.name) { d[i.name] = i.value.trim(); if (i.required && !d[i.name] && !bad) bad = i; } });
  if (bad) { bad.focus(); toast('Please fill in: ' + bad.parentNode.firstChild.textContent, true); return null; }
  if ('mobile' in d && !/^[6-9]\d{9}$/.test(d.mobile.replace(/[\s()+-]/g, '').replace(/^(91|0)(?=\d{10}$)/, ''))) { f.elements.mobile.focus(); toast('Enter a valid 10-digit mobile number.', true); return null; }
  if ('pincode' in d && !/^[1-9]\d{5}$/.test(d.pincode)) { f.elements.pincode.focus(); toast('Enter a 6-digit PIN code.', true); return null; }
  return d;
}
function saveMe(d) { ['name', 'mobile', 'address', 'city', 'state', 'pincode'].forEach(function (k) { if (d[k]) me[k] = d[k]; }); store.set('me', me); }

/* ================= clicks, typing and forms ================= */
document.addEventListener('click', function (e) {
  var wa = e.target.closest('[data-wa]');
  if (wa) { call('messageOpened', { id: wa.dataset.wa }).then(function (r) { toast(r.message); }, function (x) { toast(x.message, true); }); return; }      // the link itself opens WhatsApp
  var b = e.target.closest('button,a[data-go]'); if (!e.target.closest('.search')) $('#sug').hidden = true;
  if (e.target.id === 'zoom' || !b && e.target.parentNode === $('#zoom')) { if (e.target.tagName === 'IMG') e.target.classList.toggle('big'); return; }
  if (!b || b.disabled) return;
  if (b.tagName === 'A') { if (e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); }       // Ctrl+click still opens a new tab
  var d = b.dataset, p;
  if (d.go) { go(d.go, d.go === 'product' ? { id: d.id } : d.go === 'list' ? { cat: d.cat || '', sub: d.sub || '', priced: d.priced || '', brand: d.brand || '', all: d.all || '' } : d.go === 'builder' ? { part: d.part || '' } : {}); }
  else if ('back' in d) { if (depth > 0) history.back(); else go('home'); }
  else if ('fclear' in d) { filtersOpen = false; go('list', { q: view.arg.q || '', sort: view.arg.sort || '' }); }
  else if ('fshow' in d) { filtersOpen = false; var fp = $('.fpanel'); if (fp) fp.open = false; var lm = $('.lmain'); if (lm) lm.scrollIntoView({ block: 'start', behavior: 'smooth' }); }
  else if (d.zoom) zoom(d.zoom);
  else if ('zoomx' in d) $('#zoom').close();
  else if (d.play) play(d.play, b);
  else if (d.shot) { p = $('#strip'); p.scrollTo({ left: p.clientWidth * d.shot, behavior: 'smooth' }); }
  else if (d.add) addCart(d.add, 1);
  else if (d.buy) { if (!cart[d.buy]) addCart(d.buy, 1); go('cart'); }
  else if (d.quote) { addBuild(d.quote); toast('Added to your system. Add more, or ask for the quote.'); go('builder'); }
  else if (d.sq) addSq(d.sq, 1);
  else if (d.sqrm) { sq.splice(Number(d.sqrm), 1); saveSq(); draw(); }
  else if ('sqadd' in d) { sent = null; sq.push({ id: '', name: '', qty: 1, price: '' }); saveSq(); draw(); var sn = $$('[data-sk=name]').pop(); sn.focus(); }
  else if ('sqnew' in d) { sent = null; go('home'); }
  else if ('sqbuild' in d) {
    buildLines().forEach(function (l) { addSq(l.p.id, l.qty); });
    Object.keys(build.suggest).forEach(function (n) { sq.push({ id: '', name: n + (build.suggest[n] ? ': ' + build.suggest[n] : ''), qty: 1, price: '' }); });
    build.items = {}; build.suggest = {}; saveBuild(); saveSq(); go('cart');
  }
  else if (d.rm) { delete cart[d.rm]; saveCart(); draw(); }
  else if (d.q) changeQty(d.q, d.id, (d.q === 'cart' ? cart : build.items)[d.id] + Number(d.d));
  else if (d.open) refreshBuild(d.open, b.getAttribute('aria-expanded') !== 'true');
  else if (d.choose) { p = byId(d.choose); addBuild(p.id); refreshBuild(p.part, false); toast(p.name + ' added.'); }
  else if (d.brm) { p = byId(d.brm); delete build.items[d.brm]; refreshBuild(p.part); }
  else if (d.budget !== undefined) { build.budget = d.budget === '0' ? '' : d.budget; saveBuild(); budgetChanged(true); }
  else if (d.sugadd) { build.suggest[d.sugadd] = ''; refreshBuild(d.sugadd); var i = $('[data-sug="' + d.sugadd + '"]'); if (i) i.focus(); }
  else if (d.unsug) { delete build.suggest[d.unsug]; refreshBuild(d.unsug); }
  else if (d.ref) go('ref', { id: d.ref, mobile: d.mobile });
  else if ('refresh' in d) busy(b, 'Checking…', function () { return loadRef(view.arg.id, view.arg.mobile); });
  else if ('accept' in d) go('checkout', { quote: view.arg.data });
  else if (d.copy) copy(d.copy);
  else if (d.cancel) { if (b.dataset.sure) busy(b, 'Cancelling…', function () { return call('cancelOrder', { id: view.arg.id, mobile: view.arg.mobile }).then(function (r) { toast(r.message); showRef(r.data, true); }); }); else { b.dataset.sure = '1'; b.textContent = 'Press again to cancel the order'; } }
  else if (d.sugq) { go('product', { id: d.sugq }); }
});
function copy(v) {
  var done = function () { toast('Copied.'); }, old = function () { var t = document.createElement('textarea'); t.value = v; document.body.appendChild(t); t.select(); var ok = false; try { ok = document.execCommand('copy'); } catch (e) { ok = false; } t.remove(); if (ok) done(); else toast('Please copy it by hand: ' + v, true); };
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(v).then(done, old); else old();
}
// later = typed by hand: wait a moment before redrawing, so a click on the next button is not lost.
function changeQty(kind, id, q, later) {
  q = Math.floor(Number(q)); var p = byId(id), max = kind === 'cart' && p.stock !== null ? p.stock : 999;
  if (!(q >= 1)) q = 1; if (q > max) { q = max; toast('Only ' + max + ' in stock.', true); }
  if (kind === 'cart') { cart[id] = q; saveCart(); } else { build.items[id] = q; saveBuild(); }
  var here = view, show = function () { if (view === here && !$('[data-busy]')) { if (kind === 'cart') draw(); else refreshBuild(p.part); } };
  if (later) setTimeout(show, 250); else show();
}
document.addEventListener('change', function (e) {
  var t = e.target, d = t.dataset; if (!C) return;
  if (d.qi) changeQty(d.qi, d.id, t.value, true);
  else if (d.fx) {
    // A tick in the filter panel: read every ticked box of that kind.
    var f = Object.assign({}, view.arg), vals = [].slice.call(document.querySelectorAll('[data-fx="' + d.fx + '"]:checked')).map(function (x) { return x.value; });
    f[d.fx] = vals.join(','); f.all = '';
    if (d.fx === 'cat') { f.sub = ''; f.brand = ''; }
    if (d.fx === 'brand' && !vals.length) f.all = '';
    filtersOpen = !window.matchMedia('(min-width: 861px)').matches;
    go('list', f); if (filtersOpen) { var fp = $('.fpanel'); if (fp) fp.scrollIntoView({ block: 'start' }); }
  }
  else if (d.filter) { var a = Object.assign({}, view.arg); a[d.filter] = t.value; if (d.filter === 'cat') { a.brand = ''; a.sub = ''; } if (d.filter === 'brand' && !t.value) a.all = '1'; go('list', a); }
  else if (d.b && t.tagName === 'SELECT') { build[d.b] = t.value; refreshBuild(); }
});
document.addEventListener('input', function (e) {
  var t = e.target, d = t.dataset; if (!C) return;
  if (t.id === 'q') {
    var l = t.value.trim().length > 1 ? find(t.value).slice(0, 7) : [];
    $('#sug').innerHTML = l.map(function (p) { return '<button type="button" data-sugq="' + esc(p.id) + '">' + esc(p.name) + '</button>'; }).join(''); $('#sug').hidden = !l.length;
  }
  else if (d.sc) { sc[d.sc] = t.value; if ($('#sqt')) $('#sqt').textContent = rs(sqTotal()); }
  else if (d.sk) { sq[Number(t.closest('.sq').dataset.i)][d.sk] = t.value; saveSq(); $('#sqt').textContent = rs(sqTotal()); }
  else if (d.b === 'budget') { var v = t.value.replace(/\D/g, '').slice(0, 9); if (t.value !== v) t.value = v; build.budget = v; saveBuild(); budgetChanged(false); }
  else if (d.b === 'requirement') { build.requirement = t.value; saveBuild(); var g = $('#quote button'); if (g) g.disabled = !(buildLines().length || Object.keys(build.suggest).length || t.value.trim()); }
  else if (d.sug) { build.suggest[d.sug] = t.value; saveBuild(); }
  else if (d.pfilter) { var f = find(t.value).filter(function (p) { return p.part === d.pfilter; }); t.parentNode.querySelector('.opts').innerHTML = optsHtml(f); }
});
document.addEventListener('submit', function (e) {
  e.preventDefault(); // getAttribute, because the tracking form has a field called "id" that would hide f.id
  var f = e.target, form = f.getAttribute('id'), b = $('button:not([type=button])', f); if (!C) return;
  if (form === 'search') { var q = $('#q').value.trim(); $('#q').blur(); go('list', { q: q }); return; }
  var d = formData(f); if (!d) return;
  if (form === 'squote') {
    if (sq.some(function (l) { return !(Number(l.price) > 0); })) { var np = $$('[data-sk=price]').filter(function (i) { return !(Number(i.value) > 0); })[0]; np.focus(); toast('Type a price for every item.', true); return; }
    reqIds.sq = reqIds.sq || rid();
    busy(b, 'Making the quote…', function () {
      return call('newQuote', { requestId: reqIds.sq, customer: { name: sc.name, mobile: sc.mobile, city: sc.city }, lines: sq, delivery: sc.delivery, days: sc.days, note: sc.note }).then(function (r) {
        delete reqIds.sq; sent = r.data; sq = []; saveSq(); sc = { delivery: '0', days: '7', note: '', name: '', mobile: '', city: '' }; toast(r.message); if (view.name === 'cart') { draw(); window.scrollTo(0, 0); }
      }, function (err) { if (err.code === 'LOGIN' || err.code === 'CHANGE') err = new Error('Please sign in again on the staff page. Your products are kept.'); throw err; });
    });
  }
  if (form === 'track') busy(b, 'Looking…', function () { return call('track', d).then(function (r) { showRef(r.data); }); });
  if (form === 'checkout') {
    var quote = view.arg.quote, key = quote ? quote.id : 'cart'; saveMe(d); reqIds[key] = reqIds[key] || rid();
    busy(b, 'Placing your order…', function () {
      return call('placeOrder', { requestId: reqIds[key], customer: d, method: d.method, quoteId: quote ? quote.id : '', expectedTotal: quote ? quote.total : totals().total, items: cartLines().map(function (l) { return { id: l.p.id, qty: l.qty }; }) })
        .then(function (r) { delete reqIds[key]; if (!quote) { cart = {}; saveCart(); } toast(r.message); showRef(r.data); load(); },
          function (err) { if (err.code === 'PRICE' || err.code === 'STOCK') return load().then(function () { if (!quote) go('cart'); throw err; }); throw err; });
    });
  }
  if (form === 'pay') busy(b, 'Sending…', function () { return call('submitPayment', { id: view.arg.id, mobile: view.arg.mobile, ref: d.ref }).then(function (r) { toast(r.message); showRef(r.data, true); }); });
  if (form === 'rate') { if (!d.service || !d.delivery) { toast('Please choose stars for service and delivery.', true); return; } busy(b, 'Sending…', function () { return call('rate', { id: view.arg.id, mobile: view.arg.mobile, service: d.service, delivery: d.delivery, comment: d.comment }).then(function (r) { toast(r.message); showRef(r.data, true); }); }); }
  if (form === 'quote') {
    if (!d.name || !d.city) { f.elements[d.name ? 'city' : 'name'].focus(); toast('Please fill in your name and city.', true); return; }
    saveMe(d); reqIds.build = reqIds.build || rid();
    busy(b, 'Sending…', function () {
      return call('requestQuote', { requestId: reqIds.build, customer: d, items: buildLines().map(function (l) { return { id: l.p.id, qty: l.qty }; }), suggest: Object.keys(build.suggest).map(function (n) { return { part: n, note: build.suggest[n] }; }), eventType: build.eventType, venue: build.venue, crowd: build.crowd, requirement: build.requirement, budget: budgetOf() || '' })
        .then(function (r) { delete reqIds.build; build = { items: {}, suggest: {}, eventType: '', venue: '', crowd: '', requirement: '' }; saveBuild(); toast(r.message + ' We will reply on WhatsApp.'); showRef(r.data); });
    });
  }
});
$('#q').addEventListener('keydown', function (e) { if (e.key === 'Escape') $('#sug').hidden = true; });

/* ================= start ================= */
function frame() {
  var s = C.store; $('#brand').textContent = s.name;
  // Staff see "Quote" and a link to the staff panel. While the shop is closed, visitors see neither search nor cart.
  $('.cats').hidden = $('#search').hidden = $('.nav [data-go=cart]').hidden = !!shut();
  $('.nav [data-go=cart]').firstChild.textContent = staff() ? 'Quote' : 'Cart';
  var bar = $('#sbar'); if (staff() && !bar) { bar = document.createElement('div'); bar.id = 'sbar'; document.body.insertBefore(bar, document.body.firstChild); }
  if (bar) { bar.hidden = !staff(); if (staff()) bar.innerHTML = '<div class="wrap"><span>Signed in as ' + esc(C.staff.name) + '. ' + (C.closed ? 'Only staff can see this shop.' : 'Customers can see this shop too.') + '</span><a href="/admin">Staff panel</a></div>'; }
  $('#cats').innerHTML = (BUILDER ? '<button class="go" data-go="builder">Build your DJ system</button>' : '') + categories().map(function (c) { return isCombo(c) ? '<button class="hot" data-go="list" data-cat="' + esc(c) + '">' + esc(c) + ' <span class="otag">OFFER</span></button>' : '<button data-go="list" data-cat="' + esc(c) + '">' + esc(c) + '</button>'; }).join('');
  var row = function (ic, html) { return '<li>' + icon(ic) + '<span>' + html + '</span></li>'; };
  $('#foot').innerHTML = '<div class="fcols"><div><img class="flogo" src="/logo.png" alt="' + esc(s.name) + '">' + (s.tagline ? '<p>' + esc(s.tagline) + '</p>' : '') + (s.gstin ? '<p class="small">GSTIN ' + esc(s.gstin) + '</p>' : '') + '</div>' +
    '<div><h3>Contact us</h3><ul class="flist">' + (s.phone ? row('phone', '<a href="' + esc(telLink()) + '">' + esc(s.phone) + '</a>') : '') + (s.whatsapp ? row('wa', '<a href="' + esc(waLink()) + '" target="_blank" rel="noopener">WhatsApp ' + esc(s.whatsapp) + '</a>') : '') +
    (s.address || mapLink() ? row('pin', esc(s.address || 'Our shop') + (mapLink() ? '<br><a href="' + esc(mapLink()) + '" target="_blank" rel="noopener">Get directions</a>' : '')) : '') + (s.hours ? row('clock', esc(s.hours)) : '') + '</ul></div>' +
    (shut() ? '' : '<div><h3>Shop</h3><ul class="flist plain">' + categories().slice(0, 8).map(function (c) { return '<li><a href="/search?cat=' + encodeURIComponent(c) + '" data-go="list" data-cat="' + esc(c) + '">' + esc(c) + '</a></li>'; }).join('') + '</ul></div>') +
    '</div><p class="small fcopy">© ' + new Date().getFullYear() + ' ' + esc(s.name) + '</p>';
  // Green WhatsApp button in the corner of every page.
  var fab = $('#wafab'); if (s.whatsapp && !fab) { fab = document.createElement('a'); fab.id = 'wafab'; fab.target = '_blank'; fab.rel = 'noopener'; fab.setAttribute('aria-label', 'Chat with us on WhatsApp'); document.body.appendChild(fab); }
  if (fab) { fab.hidden = !s.whatsapp; fab.href = s.whatsapp ? waLink(waText()) : '#'; fab.innerHTML = icon('wa') + '<span>WhatsApp</span>'; }
  saveCart();
}
/** Gets the newest prices and stock. If it fails, the page keeps what it has. */
function load() { return call('catalog').then(function (r) { C = r.data; frame(); }, function (e) { console.error(e); }); }
C = JSON.parse($('#catalog').textContent);       // the product list came inside the page
frame();
if (!BUILDER && /^\/builder/.test(location.pathname)) try { history.replaceState(null, '', '/'); } catch (e) { }   // old builder address: show the home address
var first = viewOf(location); go(first.name, first.arg, true);
// The page may be a saved copy: refresh prices quietly, and redraw only where nobody is typing.
// Staff are also recognised on a shared page: the staff panel leaves a small mark in this browser, the server then checks the sign-in.
if (Date.now() - C.at > 60000 || !C.staff && store.get('staff', false)) load().then(function () { if ((staff() || document.activeElement === $('#main')) && ['home', 'list', 'cart', 'product'].indexOf(view.name) >= 0) draw(); });
window.addEventListener('popstate', function (e) { depth = (e.state && e.state.d) || 0; var v = viewOf(location); if ($('#zoom').open) $('#zoom').close(); go(v.name, v.arg, true); });
})();
