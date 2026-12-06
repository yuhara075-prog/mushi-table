// デッキ編集・保存・デッキコード
import { $, esc, LS, toast, modal, copyText, allCards, getCard, savedDecks, saveDecks, sampleDecks, rules, loadImages, artOf, effBadge } from './util.js';
import { validateDeck, normalizeList, encodeDeck, decodeDeck } from '../shared/deck.js';
import { filterBar, applyFilter, bindFilter, showCard, cardMeta, importDefsModal } from './cards.js';

let ed = LS.get('mt.draft', null) || { id: null, name: '新しいデッキ', list: [], dirty: false };
const filt = { q: '', kind: '', set: '', rarity: '', src: '' };
const persist = () => LS.set('mt.draft', ed);
const countOf = (id) => ed.list.find(x => x[0] === id)?.[1] || 0;
function setCount(id, n) {
  ed.list = normalizeList([...ed.list.filter(x => x[0] !== id), ...(n > 0 ? [[id, n]] : [])]);
  ed.dirty = true; persist();
}

export function renderDecks(v) {
  const all = [...allCards().values()];
  loadImages(all.filter(c => !c.sample).map(c => c.id)).then(() => drawPool());
  v.innerHTML = `
  <h1>デッキ</h1>
  <div class="grid2">
    <div>
      <div class="panel">
        <h2 style="margin-top:0">保存したデッキ</h2>
        <div id="d-saved"></div>
        <div class="row" style="margin-top:8px"><button class="btn" id="d-new">新しいデッキを作る</button><button class="btn" id="d-restore">デッキコードから復元</button></div>
        <details style="margin-top:8px"><summary class="sub">サンプルデッキを編集用に読み込む</summary><div class="list" style="margin-top:6px">${sampleDecks().map(d => `<button class="btn small" data-sample="${esc(d.id)}">${esc(d.name)}</button>`).join('')}</div></details>
      </div>
      <div class="panel">
        <h2 style="margin-top:0">カードを探して追加</h2>
        ${filterBar(all, filt, 'df-')}
        <div class="list" id="d-pool"></div>
      </div>
    </div>
    <div class="panel sticky" id="d-side"></div>
  </div>`;
  const drawSaved = () => {
    const s = savedDecks();
    $('#d-saved', v).innerHTML = s.length ? `<div class="list">${s.map(d => `<div class="lrow" style="grid-template-columns:minmax(0,1fr) auto"><span><span class="nm">${esc(d.name)}</span><br><span class="meta">${d.list.reduce((a, x) => a + x[1], 0)}枚・${new Date(d.updated).toLocaleDateString('ja-JP')}</span></span><span class="row"><button class="btn small" data-open="${esc(d.id)}">開く</button><button class="btn small ghost" data-del="${esc(d.id)}">削除</button></span></div>`).join('')}</div>` : '<p class="sub">まだ保存したデッキはありません。</p>';
  };
  const drawPool = () => {
    const list = applyFilter([...allCards().values()], filt);
    $('#d-pool', v).innerHTML = list.map(c => {
      const n = countOf(c.id);
      return `<div class="lrow"><button class="ghost" data-show="${esc(c.id)}" style="border:0;padding:0;background:none" aria-label="${esc(c.name)}の詳細"><img src="${esc(artOf(c))}" alt="" loading="lazy"></button>
        <span><span class="nm">${esc(c.name)}</span> ${c.effects.map(effBadge).join(' ')}<br><span class="meta">${cardMeta(c)}</span><br><span class="txt">${esc(c.text || '効果なし')}</span></span>
        <span class="step"><button data-dec="${esc(c.id)}" aria-label="減らす" ${n ? '' : 'disabled'}>−</button><output>${n}</output><button data-inc="${esc(c.id)}" aria-label="増やす">＋</button></span></div>`;
    }).join('') || '<p class="sub">見つかりません</p>';
  };
  const drawSide = () => {
    const r = rules();
    const res = validateDeck(ed.list, getCard, r);
    const saved = savedDecks().find(d => d.id === ed.id);
    const byKind = { unit: 0, spell: 0 };
    ed.list.forEach(([id, n]) => { const c = getCard(id); if (c) byKind[c.kind] += n; });
    $('#d-side', v).innerHTML = `
      <label class="f">デッキ名<input type="text" id="d-name" maxlength="40" value="${esc(ed.name)}"></label>
      <p><span class="count" style="font-size:22px">${res.total}</span> 枚 <span class="sub">（虫${byKind.unit}・術${byKind.spell}）　ルール：${r.deckMin === r.deckMax ? r.deckMin : `${r.deckMin}〜${r.deckMax}`}枚・同名${r.sameName}枚まで</span></p>
      ${res.ok ? '<p class="msg ok">対戦に使えます</p>' : `<div class="msg err">このままでは対戦できません<ul>${res.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul></div>`}
      ${saved ? `<p class="sub">保存先：「${esc(saved.name)}」${ed.dirty ? '（未保存の変更あり）' : ''}</p>` : `<p class="sub">${ed.list.length ? 'まだ保存していません' : 'カードを追加してください'}</p>`}
      <div class="row">
        <button class="btn primary" id="d-save">${saved ? '上書き保存' : '保存'}</button>
        <button class="btn" id="d-saveas">別名で保存</button>
        <button class="btn" id="d-code" ${ed.list.length ? '' : 'disabled'}>デッキコードをコピー</button>
      </div>
      <h3>デッキの中身</h3>
      <ul class="decklist">${ed.list.map(([id, n]) => { const c = getCard(id); return `<li class="${c ? '' : 'bad'}"><span>${c ? `《${esc(c.name)}》` : `未登録カード ${esc(id)}`}</span><span class="step"><button data-dec="${esc(id)}" aria-label="減らす">−</button><output>${n}</output><button data-inc="${esc(id)}" aria-label="増やす" ${c ? '' : 'disabled'}>＋</button></span></li>`; }).join('') || '<li class="sub">空です</li>'}</ul>
      ${res.unknown.length ? `<div class="msg warn">未登録カードがあります。<button class="btn small" id="d-fix">カード定義をインポート</button></div>` : ''}`;
    $('#d-name', v).oninput = (e) => { ed.name = e.target.value; ed.dirty = true; persist(); };
    $('#d-save', v).onclick = () => save(false).then(redrawAll);
    $('#d-saveas', v).onclick = () => save(true).then(redrawAll);
    $('#d-code', v).onclick = () => showCode();
    $('#d-fix', v)?.addEventListener('click', async () => { if (await importDefsModal(res.unknown)) redrawAll(); });
  };
  const redrawAll = () => { drawSaved(); drawPool(); drawSide(); };
  redrawAll();
  bindFilter(v, filt, 'df-', drawPool);

  v.onclick = async (e) => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.inc) { setCount(t.dataset.inc, countOf(t.dataset.inc) + 1); drawPool(); drawSide(); }
    else if (t.dataset.dec) { setCount(t.dataset.dec, countOf(t.dataset.dec) - 1); drawPool(); drawSide(); }
    else if (t.dataset.show) showCard(getCard(t.dataset.show));
    else if (t.dataset.open) { if (await discardOk()) { const d = savedDecks().find(x => x.id === t.dataset.open); ed = { id: d.id, name: d.name, list: normalizeList(d.list), dirty: false }; persist(); redrawAll(); toast(`「${d.name}」を開きました`); } }
    else if (t.dataset.sample) { if (await discardOk()) { const d = sampleDecks().find(x => x.id === t.dataset.sample); ed = { id: null, name: d.name.replace(/^サンプル：/, '') + '（コピー）', list: normalizeList(d.list), dirty: true }; persist(); redrawAll(); } }
    else if (t.dataset.del) {
      const d = savedDecks().find(x => x.id === t.dataset.del);
      if (await modal(`<h2>「${esc(d.name)}」を削除しますか？</h2>`, [{ label: 'やめる', value: false }, { label: '削除する', value: true, kind: 'primary' }])) {
        saveDecks(savedDecks().filter(x => x.id !== d.id)); if (ed.id === d.id) { ed.id = null; ed.dirty = true; persist(); } redrawAll();
      }
    } else if (t.id === 'd-new') { if (await discardOk()) { ed = { id: null, name: '新しいデッキ', list: [], dirty: false }; persist(); redrawAll(); } }
    else if (t.id === 'd-restore') { if (await restore()) redrawAll(); }
  };
}

async function discardOk() {
  if (!ed.dirty || !ed.list.length) return true;
  return !!(await modal('<h2>編集中の内容を破棄しますか？</h2><p class="sub">保存していない変更があります。</p>', [{ label: 'やめる', value: false }, { label: '破棄して進む', value: true, kind: 'primary' }]));
}

/** 保存。既存のデッキを上書きするときは必ず確認する */
async function save(asNew) {
  let name = ed.name.trim() || '名前なしデッキ';
  if (asNew) {
    name = await modal(`<h2>別名で保存</h2><label class="f">新しいデッキ名<input type="text" id="sv-name" maxlength="40" value="${esc(name)}" autofocus></label>`,
      [{ label: 'やめる', value: null }, { label: '保存', kind: 'primary', value: (root) => root.querySelector('#sv-name').value.trim() || null }]);
    if (!name) return;
  }
  const decks = savedDecks();
  let target = !asNew && ed.id ? decks.find(d => d.id === ed.id) : null;
  const same = decks.find(d => d.name === name && d.id !== target?.id);
  if (same) {
    const r = await modal(`<h2>同じ名前のデッキがあります</h2><p>「${esc(name)}」はすでに保存されています。上書きすると元の内容は消えます。</p>`,
      [{ label: 'やめる', value: null }, { label: '別名で保存', value: 'rename' }, { label: '上書きする', value: 'over', kind: 'primary' }]);
    if (r === 'rename') return save(true);
    if (r !== 'over') return;
    target = same;
  } else if (target) {
    const r = await modal(`<h2>「${esc(target.name)}」を上書きしますか？</h2><p class="sub">保存済みの内容が今の編集内容に置き換わります。</p>`, [{ label: 'やめる', value: null }, { label: '上書き保存', value: 'over', kind: 'primary' }]);
    if (r !== 'over') return;
  }
  const rec = { id: target?.id || 'd' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, list: normalizeList(ed.list), updated: Date.now() };
  saveDecks([rec, ...decks.filter(d => d.id !== rec.id)]);
  ed = { id: rec.id, name, list: rec.list, dirty: false }; persist();
  toast(`「${name}」を保存しました`);
}

function showCode() {
  const code = encodeDeck(ed.name, ed.list);
  const custom = ed.list.filter(([id]) => !getCard(id)?.sample && getCard(id));
  modal(`<h2>デッキコード</h2><p class="sub">カードの固定IDと枚数だけが入っています。並び順や端末に関係なく、同じコードから同じデッキを復元できます。画像は入りません。</p>
    <textarea class="code" readonly id="dc-text" data-testid="deck-code">${esc(code)}</textarea>
    ${custom.length ? `<p class="msg warn">自作カードが${custom.length}種類入っています。相手の端末に未登録なら、カード画面の「カード定義をエクスポート」で作ったコードも一緒に渡してください。</p>` : ''}`,
  [{ label: '閉じる', value: null }, { label: 'コピー', value: null, kind: 'primary', check: () => { copyText(code); return true; } }]);
}

/** コードから復元：プレビュー → 確認 → 編集画面へ（保存はしない） */
async function restore() {
  let dec = null;
  const r = await modal(`<h2>デッキコードから復元</h2>
    <label class="f">デッキコード（MT1. で始まる）<textarea id="rs-code" class="code" placeholder="ここに貼り付け"></textarea></label>
    <div class="row"><button class="btn" id="rs-check">内容を確認</button></div><div id="rs-prev"></div>`,
  [{ label: 'やめる', value: false }, { label: 'このデッキを編集画面に読み込む', value: true, kind: 'primary', check: (root) => { if (!dec?.ok) { root.querySelector('#rs-check').click(); return false; } return true; } }], (root) => {
    const show = () => {
      dec = decodeDeck(root.querySelector('#rs-code').value);
      const prev = root.querySelector('#rs-prev');
      if (!dec.ok) { prev.innerHTML = `<p class="msg err">読み込めません：${esc(dec.error)}</p>`; return; }
      const res = validateDeck(dec.list, getCard, rules());
      prev.innerHTML = `<h3>「${esc(dec.name)}」　${res.total}枚</h3>
        <ul class="decklist" data-testid="restore-preview">${dec.list.map(([id, n]) => { const c = getCard(id); return `<li class="${c ? '' : 'bad'}"><span>${c ? `《${esc(c.name)}》` : `未登録カード（ID ${esc(id)}）`}</span><span>${n}枚</span></li>`; }).join('')}</ul>
        ${res.ok ? '<p class="msg ok">今のルールで対戦に使えます</p>' : `<div class="msg ${res.unknown.length ? 'err' : 'warn'}">${res.unknown.length ? '' : '読み込めますが、このままでは対戦できません'}<ul>${res.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul></div>`}
        ${res.unknown.length ? `<p class="sub">未登録カードは、相手から「カード定義コード」を受け取ると解決できます。</p><button class="btn small" id="rs-imp">カード定義をインポート</button>` : ''}`;
      root.querySelector('#rs-imp')?.addEventListener('click', async () => { await importDefsModal(res.unknown); show(); });
    };
    root.querySelector('#rs-check').onclick = show;
    root.querySelector('#rs-code').addEventListener('paste', () => setTimeout(show, 0));
  });
  if (!r || !dec?.ok) return false;
  if (!(await discardOk())) return false;
  ed = { id: null, name: dec.name, list: dec.list, dirty: true };
  persist();
  toast('編集画面に読み込みました。保存すると端末に残ります');
  return true;
}
