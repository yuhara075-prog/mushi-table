// 共通部品：エスケープ・保存・画像・モーダル・トースト
import { SAMPLE_CARDS, SAMPLE_DECKS } from '../shared/sample-cards.js';
import { DEFAULT_RULES, sanitizeRules } from '../shared/deck.js';
import { sanitizeCard } from '../shared/effects.js';

export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

// ---- localStorage（使えない環境でも落ちない） ----
export const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { toast('端末に保存できませんでした（容量不足かプライベートモード）'); return false; } },
  del(k) { try { localStorage.removeItem(k); } catch { /* */ } },
};

// ---- カード ----
export const customCards = () => LS.get('mt.cards', []).map(sanitizeCard).filter(c => c.id);
export function saveCustomCards(list) { return LS.set('mt.cards', list); }
export function allCards() {
  const map = new Map(SAMPLE_CARDS.map(c => [c.id, { ...c, sample: true }]));
  for (const c of customCards()) if (!map.has(c.id)) map.set(c.id, c);
  return map;
}
export const getCard = (id) => allCards().get(id);
export function newCardId() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const ids = allCards();
  let id;
  do { id = 'C-' + Array.from(crypto.getRandomValues(new Uint8Array(8)), b => A[b % A.length]).join(''); } while (ids.has(id));
  return id;
}

// ---- デッキ ----
export const savedDecks = () => LS.get('mt.decks', []);
export const saveDecks = (d) => LS.set('mt.decks', d);
export const sampleDecks = () => SAMPLE_DECKS.map(d => ({ ...d, sample: true }));
export const rules = () => sanitizeRules(LS.get('mt.rules', DEFAULT_RULES));
export const playerName = () => LS.get('mt.name', '');

// ---- 画像（IndexedDB。画像はデッキコードやカード定義には含めない） ----
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const r = indexedDB.open('mushi-table', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('img');
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }).catch(() => null);
  return dbp;
}
const imgCache = new Map();
export async function putImage(id, dataUrl) {
  imgCache.set(id, dataUrl);
  const d = await db(); if (!d) return;
  await new Promise(r => { const t = d.transaction('img', 'readwrite'); t.objectStore('img').put(dataUrl, id); t.oncomplete = r; t.onerror = r; });
}
export async function delImage(id) {
  imgCache.delete(id);
  const d = await db(); if (!d) return;
  d.transaction('img', 'readwrite').objectStore('img').delete(id);
}
export async function loadImages(ids) {
  const d = await db(); if (!d) return;
  await Promise.all(ids.filter(id => !imgCache.has(id)).map(id => new Promise(r => {
    const q = d.transaction('img').objectStore('img').get(id);
    q.onsuccess = () => { if (q.result) imgCache.set(id, q.result); r(); }; q.onerror = r;
  })));
}
export const cachedImage = (id) => imgCache.get(id);

/** 画像を縦長サイズに縮めて JPEG の dataURL にする */
export function resizeImage(file, max = 560) {
  return new Promise((res, rej) => {
    const url = URL.createObjectURL(file);
    const im = new Image();
    im.onload = () => {
      const k = Math.min(1, max / Math.max(im.width, im.height));
      const c = document.createElement('canvas');
      c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
      c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', 0.82));
    };
    im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('画像を読み込めませんでした')); };
    im.src = url;
  });
}

// ---- テスト用カードの絵（文字なしの単純な図形） ----
function hue(id) { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
const artCache = new Map();
export function sampleArt(card) {
  if (artCache.has(card.id)) return artCache.get(card.id);
  const h = hue(card.id), c1 = `hsl(${h} 55% 42%)`, c2 = `hsl(${(h + 30) % 360} 60% 70%)`, bg = `hsl(${(h + 180) % 360} 30% 88%)`;
  const bug = `<g transform="translate(50 74)"><g stroke="#2a2a2a" stroke-width="3" stroke-linecap="round" fill="none">
    <path d="M-14 -6 L-30 -16 M-15 4 L-32 4 M-14 14 L-28 26 M14 -6 L30 -16 M15 4 L32 4 M14 14 L28 26 M-5 -30 L-12 -44 M5 -30 L12 -44"/></g>
    <ellipse cx="0" cy="6" rx="18" ry="24" fill="${c1}"/><ellipse cx="0" cy="-24" rx="10" ry="8" fill="#2a2a2a"/>
    <path d="M0 -16 V30" stroke="${c2}" stroke-width="2.5"/><circle cx="-8" cy="2" r="4" fill="${c2}"/><circle cx="8" cy="12" r="4" fill="${c2}"/></g>`;
  const leaf = `<g transform="translate(50 72) rotate(-30)"><path d="M0 -36 C24 -20 24 18 0 36 C-24 18 -24 -20 0 -36Z" fill="${c1}"/>
    <path d="M0 -30 V34 M0 -8 L12 -18 M0 6 L-12 -4 M0 18 L12 8" stroke="${c2}" stroke-width="2.5" fill="none"/></g>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 140"><rect width="100" height="140" fill="${bg}"/>
    <circle cx="50" cy="72" r="40" fill="#fff" opacity=".55"/>${card.kind === 'spell' ? leaf : bug}</svg>`;
  const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  artCache.set(card.id, url);
  return url;
}
const blank = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 140"><rect width="100" height="140" fill="#e9efe2"/><text x="50" y="78" font-size="12" text-anchor="middle" fill="#7a8a7d">画像なし</text></svg>');
/** カード画像のURL。remote は対戦相手のカード画像（サーバー経由）を取るための関数 */
export function artOf(card, remote) {
  if (!card) return blank;
  if (card.sample || /^TS-/.test(card.id)) return sampleArt(card);
  const local = imgCache.get(card.id);
  if (local) return local;
  if (remote && card.hasImage) return remote(card.id);
  return blank;
}

// ---- トースト・モーダル ----
export function toast(text, ms = 3200) {
  const box = $('#toast');
  box.replaceChildren();
  const el = document.createElement('div');
  el.textContent = text;
  box.append(el);
  setTimeout(() => el.remove(), ms);
}
/** modal(html, [{label, value, kind}]) → 押したボタンの value（閉じたら null）。onOpen(root) で中身に処理を付けられる */
export function modal(html, buttons = [{ label: '閉じる', value: null }], onOpen) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'modal-back';
    back.innerHTML = `<div class="modal" role="dialog" aria-modal="true">${html}<div class="acts">${buttons.map((b, i) => `<button class="btn ${b.kind || ''}" data-i="${i}">${esc(b.label)}</button>`).join('')}</div></div>`;
    const close = (v) => { back.remove(); document.removeEventListener('keydown', onKey); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') close(null); };
    back.addEventListener('click', (e) => {
      if (e.target === back) return close(null);
      const b = e.target.closest('[data-i]');
      if (b && b.parentElement.classList.contains('acts')) {
        const def = buttons[+b.dataset.i];
        if (def.check && !def.check(back)) return;
        close(typeof def.value === 'function' ? def.value(back) : def.value);
      }
    });
    document.addEventListener('keydown', onKey);
    $('#modal-root').append(back);
    onOpen?.(back, close);
    back.querySelector('.modal [autofocus], .modal .acts button:last-child')?.focus();
  });
}
export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); toast('コピーしました'); return true; }
  catch {
    const ta = document.createElement('textarea'); ta.value = text; document.body.append(ta); ta.select();
    let ok = false; try { ok = document.execCommand('copy'); } catch { /* */ }
    ta.remove(); toast(ok ? 'コピーしました' : 'コピーできませんでした。表示されたコードを長押しして選択してください'); return ok;
  }
}
export function download(name, text) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
export const effBadge = (e) => `<span class="badge ${e.mode}">${{ auto: '自動', select: '選択して処理', manual: '手動' }[e.mode]}</span>`;
export const nav = { go: null };
