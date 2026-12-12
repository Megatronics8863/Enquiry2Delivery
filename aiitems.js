'use strict';
/**
 * ═══════════════════════════════════════════════════════════════════════
 *  AI ITEMS — products from the Nodzo call summary
 *
 *  Nodzo writes an AI summary of every call ("Customer asked for 2 nos
 *  SOS 18 inch LF18X1800 and a Yamaha mixer…"). This file finds YOUR IMS
 *  products mentioned in that text, with a quantity, so the app can add
 *  them to the enquiry for staff to CHECK and CORRECT.
 *
 *  Safety rules
 *   • Only products that exist in the IMS / product list are suggested
 *     (never free text from the AI).
 *   • A product already in the enquiry is never added again, and items
 *     typed by staff are never changed or removed (append only).
 *   • Every suggested item is marked "🤖 from call … — check".
 *   • Nothing here can crash a call save: errors → no suggestions.
 * ═══════════════════════════════════════════════════════════════════════
 */

// Words that say nothing about WHICH product (ignored when matching)
const STOP = new Set(('a an and or the of for with to in on at by from is are was be it this that pcs pc nos no qty quantity piece pieces unit units set sets pair pairs ' +
  'speaker speakers audio sound system systems inch inches mm watt watts w amp model new black white box price rate customer asked wants need needs ' +
  'enquiry inquiry call called about please available stock').split(/\s+/));

// Number words → numbers (quantities like "two speakers")
const NUMW = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
  ek: 1, teen: 3, char: 4, paanch: 5, ondu: 1, eradu: 2, mooru: 3, nalku: 4, aidu: 5, couple: 2 };

/** lower-case, letters/digits only, single spaces: 'SOS AUDIO - 18" LF18X1800' → 'sos audio 18 lf18x1800' */
function norm(s) {
  return String(s == null ? '' : s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}
/** model-like code = has letters AND digits, 3+ chars (LF18X1800, MG10XU, X32) */
const isModel = (t) => t.length >= 3 && /[a-z]/.test(t) && /\d/.test(t);

/**
 * Prepare the product list once per sync (fast matching for thousands of calls).
 * products = [{ name, stock }]  →  [{ name, model:[codes], words:[key words] }]
 */
function prepare(products) {
  const out = [];
  (products || []).forEach((p) => {
    if (!p || !p.name) return;
    const toks = norm(p.name).split(' ').filter(Boolean);
    const model = toks.filter(isModel);
    const words = toks.filter((t) => !isModel(t) && t.length >= 3 && !STOP.has(t) && !/^\d+$/.test(t));
    if (!model.length && words.length < 2) return;      // too vague to match safely (e.g. "Speaker")
    out.push({ name: String(p.name).slice(0, 200), model, words });
  });
  return out;
}

/** Quantity said near position `at` in the normalised text (null = none said there). Max 999. */
function qtyNear(text, at, len) {
  const before = text.slice(Math.max(0, at - 40), at), after = text.slice(at + len, at + len + 40);
  const pick = (n) => { n = Number(n); return n >= 1 && n <= 999 ? n : null; };
  const notNextProduct = (rest) => { const nx = (rest.trim().split(' ')[0] || ''); return !isModel(nx); };   // "5 nos LF15X1200" belongs to LF15X1200
  let m;
  // AFTER the product: "LF18X1800 2 nos", "X32 digital mixer x 2", "qty 4"
  if ((m = after.match(/^\s*(?:[a-z]+\s+){0,3}?(?:x|qty|quantity)\s*(\d{1,3})\b/))) return pick(m[1]);
  if ((m = after.match(/^\s*(\d{1,3})\s*(?:nos|no|pcs|pieces|units|sets|pairs)\b(.*)$/)) && notNextProduct(m[2])) return pick(m[1]);
  // BEFORE the product: "2 nos LF18X1800", "qty of 3 …", "two SM58"
  if ((m = before.match(/(?:qty|quantity)\s*(?:of\s*)?(\d{1,3})\s*(?:[a-z]+\s*){0,3}$/))) return pick(m[1]);
  if ((m = before.match(/\b(\d{1,3})\s*(?:nos|no|pcs|pieces|units|sets|pairs|x)\s*(?:of\s*)?(?:[a-z]+\s*){0,3}$/))) return pick(m[1]);
  const last = before.trim().split(' ').slice(-3).reverse();
  for (const w of last) if (NUMW[w]) return NUMW[w];
  if ((m = before.match(/\b(\d{1,2})\s+$/))) return pick(m[1]);                                 // "2 lf18x1800"
  return null;
}

/** Biggest quantity said at ANY mention of the product (default 1). */
function qtyAll(text, hit) {
  let best = null, i = text.indexOf(' ' + hit + ' ');
  while (i >= 0) { const q = qtyNear(text, i + 1, hit.length); if (q && (!best || q > best)) best = q; i = text.indexOf(' ' + hit + ' ', i + 1); }
  return best || 1;
}

/**
 * Products mentioned in one summary.
 * Returns [{ product, qty }] — best matches only, max 10, no duplicates.
 */
function findItems(summary, prepared) {
  try {
    const text = ' ' + norm(summary) + ' ';
    if (text.trim().length < 3 || !prepared || !prepared.length) return [];
    const has = (t) => text.indexOf(' ' + t + ' ') >= 0;
    const found = [];
    prepared.forEach((p) => {
      let score = 0, hit = '';
      const models = p.model.filter(has);
      if (models.length) { score = 100 + models.length * 10 + p.words.filter(has).length; hit = models[0]; }
      else if (p.words.length >= 2 && p.words.every(has)) { score = 10 + p.words.length; hit = p.words[0]; }
      if (!score) return;
      found.push({ product: p.name, qty: qtyAll(text, hit), score, hit, pos: text.indexOf(' ' + hit + ' ') });
    });
    // same code / word matched by several products → keep the best one per hit
    found.sort((a, b) => b.score - a.score || a.product.length - b.product.length);
    const usedHit = {}, usedName = {}, out = [];
    for (const f of found) {
      if (usedHit[f.hit] || usedName[f.product.toLowerCase()]) continue;
      usedHit[f.hit] = 1; usedName[f.product.toLowerCase()] = 1;
      out.push({ product: f.product, qty: f.qty, pos: f.pos });
      if (out.length >= 10) break;
    }
    out.sort((a, b) => a.pos - b.pos);                   // same order as the customer said them
    return out.map((x) => ({ product: x.product, qty: x.qty }));
  } catch (e) {
    return [];                                           // never let a strange summary stop the call save
  }
}

module.exports = { prepare, findItems, norm, qtyNear };
