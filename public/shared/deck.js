// デッキの検証・デッキコード・カード定義コード（ブラウザとサーバーの両方で使う）
import { sanitizeCard, ID_RE } from './effects.js';

export const DEFAULT_RULES = { deckMin: 20, deckMax: 40, sameName: 3, life: 20, hand: 5, boardMax: 5 };

export function sanitizeRules(r = {}) {
  const n = (v, lo, hi, d) => { const x = Math.trunc(Number(v)); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
  const out = {
    deckMin: n(r.deckMin, 1, 100, DEFAULT_RULES.deckMin),
    deckMax: n(r.deckMax, 1, 100, DEFAULT_RULES.deckMax),
    sameName: n(r.sameName, 1, 20, DEFAULT_RULES.sameName),
    life: n(r.life, 1, 99, DEFAULT_RULES.life),
    hand: n(r.hand, 0, 10, DEFAULT_RULES.hand),
    boardMax: n(r.boardMax, 1, 8, DEFAULT_RULES.boardMax),
  };
  if (out.deckMax < out.deckMin) out.deckMax = out.deckMin;
  return out;
}

/** [[id,枚数],...] を ID順・重複なしにそろえる（並び順に依存しない） */
export function normalizeList(list) {
  const m = new Map();
  for (const [id, c] of list || []) {
    const k = String(id), v = Math.trunc(Number(c));
    if (!Number.isFinite(v) || v <= 0) continue;
    m.set(k, (m.get(k) || 0) + v);
  }
  return [...m.entries()].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** デッキの検証。getCard(id) はカード定義か undefined を返す */
export function validateDeck(list, getCard, rules) {
  const r = sanitizeRules(rules);
  const errors = [], unknown = [];
  let total = 0;
  const byName = new Map();
  for (const [id, c] of normalizeList(list)) {
    total += c;
    const card = getCard(id);
    if (!card) { unknown.push(id); continue; }
    byName.set(card.name, (byName.get(card.name) || 0) + c);
  }
  if (unknown.length) errors.push(`未登録のカードがあります：${unknown.join('、')}`);
  for (const [name, c] of byName) if (c > r.sameName) errors.push(`《${name}》が${c}枚あります（同名カードは${r.sameName}枚まで）`);
  if (total < r.deckMin || total > r.deckMax) {
    errors.push(r.deckMin === r.deckMax ? `合計${total}枚です（${r.deckMin}枚ちょうどにしてください）` : `合計${total}枚です（${r.deckMin}〜${r.deckMax}枚にしてください）`);
  }
  return { ok: errors.length === 0, total, errors, unknown };
}

// ---- base64url（UTF-8） ----
function b64e(s) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64d(s) {
  let t = s.replace(/-/g, '+').replace(/_/g, '/');
  while (t.length % 4) t += '=';
  const bin = atob(t);
  return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}
function check4(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36).padStart(7, '0').slice(-4);
}

export const DECK_PREFIX = 'MT1';
export const DEFS_PREFIX = 'MTC1';

/** デッキコードを作る：MT1.<中身>.<チェック値>。中身はデッキ名とID順の[ID,枚数] */
export function encodeDeck(name, list) {
  const body = b64e(JSON.stringify({ n: String(name || '').slice(0, 40), c: normalizeList(list) }));
  return `${DECK_PREFIX}.${body}.${check4(body)}`;
}

function splitCode(code, prefix, label) {
  const t = String(code || '').replace(/\s+/g, '');
  if (!t) return { error: 'コードが空です' };
  const parts = t.split('.');
  if (parts[0] !== prefix) {
    if (parts[0] === DECK_PREFIX || parts[0] === DEFS_PREFIX) {
      return { error: parts[0] === DECK_PREFIX ? 'これはデッキコードです。デッキ画面の「コードから復元」に貼ってください' : 'これはカード定義コードです。カード画面の「定義をインポート」に貼ってください' };
    }
    return { error: `${prefix} で始まる${label}ではありません` };
  }
  if (parts.length !== 3) return { error: 'コードの一部が欠けています（区切りの「.」の数が違います）' };
  if (check4(parts[1]) !== parts[2]) return { error: 'コードが途中で切れているか、書き換えられています（チェック値が一致しません）' };
  try { return { json: JSON.parse(b64d(parts[1])) }; } catch { return { error: 'コードの中身を読み取れませんでした（文字化けしています）' }; }
}

export function decodeDeck(code) {
  const r = splitCode(code, DECK_PREFIX, 'デッキコード');
  if (r.error) return { ok: false, error: r.error };
  const j = r.json;
  if (!j || !Array.isArray(j.c)) return { ok: false, error: 'コードの中身の形式が正しくありません' };
  const bad = j.c.find(e => !Array.isArray(e) || !ID_RE.test(String(e[0])) || !Number.isInteger(e[1]) || e[1] < 1 || e[1] > 99);
  if (bad) return { ok: false, error: `カードの記録が正しくありません（${String(bad).slice(0, 30)}）` };
  return { ok: true, name: String(j.n || '').slice(0, 40) || '名前なしデッキ', list: normalizeList(j.c) };
}

/** カード定義コード（画像は含めない） */
export function encodeDefs(cards) {
  const defs = cards.map(c => { const s = sanitizeCard(c); return s; });
  const body = b64e(JSON.stringify({ v: 1, d: defs }));
  return `${DEFS_PREFIX}.${body}.${check4(body)}`;
}
export function decodeDefs(text) {
  const t = String(text || '').trim();
  let arr;
  if (t.startsWith('{') || t.startsWith('[')) {
    try { const j = JSON.parse(t); arr = Array.isArray(j) ? j : j.d || j.cards; } catch { return { ok: false, error: 'JSONとして読み取れませんでした' }; }
  } else {
    const r = splitCode(t, DEFS_PREFIX, 'カード定義コード');
    if (r.error) return { ok: false, error: r.error };
    arr = r.json?.d;
  }
  if (!Array.isArray(arr)) return { ok: false, error: 'カード定義が見つかりません' };
  const defs = [], errors = [];
  for (const raw of arr.slice(0, 500)) {
    const c = sanitizeCard(raw);
    if (!c.id) errors.push(`IDが正しくないカードを飛ばしました（${String(raw?.name || raw?.id || '').slice(0, 20)}）`);
    else defs.push(c);
  }
  return { ok: true, defs, errors };
}
