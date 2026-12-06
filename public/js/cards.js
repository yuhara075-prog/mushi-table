// カード一覧・登録（OCR／貼り付け → 整理案 → 人が直して確定）・定義のエクスポート／インポート
import { $, $$, esc, LS, toast, modal, copyText, download, allCards, customCards, saveCustomCards, newCardId, putImage, delImage, loadImages, artOf, resizeImage, effBadge } from './util.js';
import { TRG, TGT, ACT, DUR, FIELD, ACT_TGT, CHOICE, parseEffectText, sanitizeEffect, sanitizeCard, problems, describe, cleanOcr } from '../shared/effects.js';
import { encodeDefs, decodeDefs } from '../shared/deck.js';

let filt = { q: '', kind: '', set: '', rarity: '', src: '' };

export function cardMeta(c) {
  return `${c.kind === 'unit' ? `虫・コスト${c.cost}・${c.atk}/${c.hp}` : `術・コスト${c.cost}`}${c.set ? `・${esc(c.set)}` : ''}${c.rarity ? `・${esc(c.rarity)}` : ''}`;
}
export function filterBar(cards, f, idp) {
  const sets = [...new Set(cards.map(c => c.set).filter(Boolean))].sort();
  const rars = [...new Set(cards.map(c => c.rarity).filter(Boolean))].sort();
  const opt = (arr, cur) => arr.map(x => `<option ${x === cur ? 'selected' : ''}>${esc(x)}</option>`).join('');
  return `<div class="filters">
    <label class="f" style="grid-column:1/-1">検索（カード名・効果文）<input type="search" id="${idp}q" value="${esc(f.q)}" placeholder="例：ダメージ、アリ"></label>
    <label class="f">種類<select id="${idp}kind"><option value="">すべて</option><option value="unit" ${f.kind === 'unit' ? 'selected' : ''}>虫</option><option value="spell" ${f.kind === 'spell' ? 'selected' : ''}>術</option></select></label>
    <label class="f">収録弾<select id="${idp}set"><option value="">すべて</option>${opt(sets, f.set)}</select></label>
    <label class="f">レアリティ<select id="${idp}rarity"><option value="">すべて</option>${opt(rars, f.rarity)}</select></label>
    <label class="f">登録元<select id="${idp}src"><option value="">すべて</option><option value="sample" ${f.src === 'sample' ? 'selected' : ''}>テスト用（同梱）</option><option value="custom" ${f.src === 'custom' ? 'selected' : ''}>自分で登録</option></select></label>
  </div>`;
}
export function applyFilter(cards, f) {
  const q = f.q.trim();
  return cards.filter(c => (!q || c.name.includes(q) || c.text.includes(q) || c.id.includes(q.toUpperCase()))
    && (!f.kind || c.kind === f.kind) && (!f.set || c.set === f.set) && (!f.rarity || c.rarity === f.rarity)
    && (!f.src || (f.src === 'sample' ? c.sample : !c.sample)));
}
export function bindFilter(root, f, idp, rerender) {
  for (const k of Object.keys(f)) {
    const el = $('#' + idp + k, root); if (!el) continue;
    el.addEventListener(k === 'q' ? 'input' : 'change', () => { f[k] = el.value; rerender(); });
  }
}

export async function showCard(c, extraButtons = []) {
  await loadImages([c.id]);
  return modal(`<div class="detail"><img src="${esc(artOf(c))}" alt="${esc(c.name)}"><div>
    <h2>${esc(c.name)}</h2><p class="sub">${cardMeta(c)}・ID ${esc(c.id)}${c.sample ? '（テスト用）' : ''}</p>
    ${c.text ? `<div class="txt">${esc(c.text)}</div>` : '<p class="sub">効果なし</p>'}
    ${c.effects.length ? `<h3>対戦での処理</h3><ul>${c.effects.map(e => `<li>${effBadge(e)} ${esc(describe(e))}</li>`).join('')}</ul>` : ''}</div></div>`,
  [{ label: '閉じる', value: null }, ...extraButtons]);
}

export function renderCards(v) {
  const all = [...allCards().values()];
  loadImages(all.filter(c => !c.sample).map(c => c.id)).then(() => draw());
  v.innerHTML = `
  <h1>カード</h1>
  <p class="sub">カード画像や効果文は、利用する権限のある素材を取り込んでください。同梱の「テスト弾」はオリジナルのテスト用カードです。</p>
  <div class="row" style="margin:10px 0"><button class="btn primary" id="c-new">カードを追加</button><button class="btn" id="c-exp">カード定義をエクスポート</button><button class="btn" id="c-imp">カード定義をインポート</button></div>
  ${filterBar(all, filt, 'cf-')}
  <p class="sub" id="c-count"></p>
  <div class="cards" id="c-list"></div>`;
  const draw = () => {
    const list = applyFilter([...allCards().values()], filt);
    $('#c-count', v).textContent = `${list.length}枚`;
    $('#c-list', v).innerHTML = list.map(c => `<button class="ctile" data-id="${esc(c.id)}"><img src="${esc(artOf(c))}" alt="" loading="lazy"><b>${esc(c.name)}</b><span class="meta">${cardMeta(c)}</span><span>${c.effects.map(effBadge).join(' ')}</span></button>`).join('') || '<p class="sub">見つかりません</p>';
  };
  draw();
  bindFilter(v, filt, 'cf-', draw);
  $('#c-new', v).onclick = () => openEditor(v, null);
  $('#c-exp', v).onclick = () => exportDefs();
  $('#c-imp', v).onclick = async () => { if (await importDefsModal()) renderCards(v); };
  $('#c-list', v).onclick = async (e) => {
    const t = e.target.closest('[data-id]'); if (!t) return;
    const c = allCards().get(t.dataset.id);
    const r = await showCard(c, c.sample ? [{ label: '複製して自作カードにする', value: 'dup', kind: 'primary' }] : [{ label: '削除', value: 'del' }, { label: '編集', value: 'edit', kind: 'primary' }]);
    if (r === 'edit') openEditor(v, c);
    if (r === 'dup') openEditor(v, { ...c, id: null, name: c.name + '（複製）', sample: false, set: '', effects: c.effects });
    if (r === 'del') {
      const ok = await modal(`<h2>《${esc(c.name)}》を削除しますか？</h2><p class="sub">このカードを使っている保存済みデッキは、復元時に「未登録カード」になります。</p>`, [{ label: 'やめる', value: false }, { label: '削除する', value: true, kind: 'primary' }]);
      if (ok) { saveCustomCards(customCards().filter(x => x.id !== c.id)); delImage(c.id); toast('削除しました'); renderCards(v); }
    }
  };
}

// ---------- 登録・編集 ----------
function openEditor(v, base) {
  const d = {
    id: base?.id || null, name: base?.name || '', kind: base?.kind || 'unit', cost: base?.cost ?? 1, atk: base?.atk ?? 1, hp: base?.hp ?? 1,
    set: base?.set || '', rarity: base?.rarity || '', text: base?.text || '',
    effects: (base?.effects || []).map(e => ({ ...e, check: [], notes: {} })),
    image: null, rights: false, useImage: true, method: 'paste', ocrRaw: '', ocrFile: null, parsed: !!base,
  };
  const existingImg = base?.id ? artOf(base) : null;
  const draw = () => drawEditor(v, d, existingImg, draw);
  draw();
}

function drawEditor(v, d, existingImg, redraw) {
  const unit = d.kind === 'unit';
  const blocking = blockers(d);
  v.innerHTML = `
  <div class="row" style="justify-content:space-between"><h1>${d.id ? 'カードを編集' : 'カードを追加'}</h1><button class="btn ghost" id="e-back">一覧に戻る</button></div>
  <div class="panel">
    <h2 style="margin-top:0">1. 効果文を取り込む</h2>
    <div class="row" role="tablist">
      <button class="btn ${d.method === 'ocr' ? 'primary' : ''}" data-method="ocr" role="tab" aria-selected="${d.method === 'ocr'}">画像から読み取る（OCR）</button>
      <button class="btn ${d.method === 'paste' ? 'primary' : ''}" data-method="paste" role="tab" aria-selected="${d.method === 'paste'}">テキストを貼り付ける</button>
    </div>
    ${d.method === 'ocr' ? `
      <label class="chk"><input type="checkbox" id="e-rights" ${d.rights ? 'checked' : ''}> このカード画像を取り込む権限があります（自分で撮影した手持ちのカード、利用を許可された素材など）</label>
      <label class="f">カード画像<input type="file" id="e-file" accept="image/*" ${d.rights ? '' : 'disabled'}></label>
      ${d.image ? `<img src="${esc(d.image)}" alt="取り込んだ画像" style="max-width:220px;border-radius:10px;margin-top:8px">
        <label class="chk"><input type="checkbox" id="e-useimg" ${d.useImage ? 'checked' : ''}> この画像をカード画像として使う</label>` : ''}
      <div class="row"><button class="btn primary" id="e-ocr" ${d.rights && d.ocrFile ? '' : 'disabled'}>効果文を読み取る</button><span class="sub" id="e-ocr-st"></span></div>
      <p class="sub">日本語のOCRはサーバーで行います（初回は準備に数十秒かかることがあります）。読み取り結果は必ず原文と見比べて直してください。</p>
      ${d.ocrRaw ? `<details><summary class="sub">OCRの生の結果を見る</summary><pre class="code" style="white-space:pre-wrap">${esc(d.ocrRaw)}</pre></details>` : ''}`
    : `<label class="f">効果文を貼り付け<textarea id="e-paste" placeholder="例：登場時：相手の虫1体に2ダメージを与える。">${esc(d.text)}</textarea></label>
      <div class="row"><button class="btn primary" id="e-parse">整理案を作る</button></div>`}
  </div>

  <div class="panel">
    <h2 style="margin-top:0">2. カード情報</h2>
    <div class="filters" style="grid-template-columns:repeat(auto-fit,minmax(130px,1fr))">
      <label class="f" style="grid-column:1/-1">カード名<input type="text" id="e-name" maxlength="40" value="${esc(d.name)}"></label>
      <label class="f">種類<select id="e-kind"><option value="unit" ${unit ? 'selected' : ''}>虫（場に出す）</option><option value="spell" ${!unit ? 'selected' : ''}>術（使い切り）</option></select></label>
      <label class="f">コスト<input type="number" inputmode="numeric" id="e-cost" value="${d.cost}"></label>
      ${unit ? `<label class="f">ATK<input type="number" inputmode="numeric" id="e-atk" value="${d.atk}"></label><label class="f">HP<input type="number" inputmode="numeric" id="e-hp" value="${d.hp}"></label>` : ''}
      <label class="f">収録弾<input type="text" id="e-set" maxlength="30" value="${esc(d.set)}"></label>
      <label class="f">レアリティ<input type="text" id="e-rarity" maxlength="10" value="${esc(d.rarity)}"></label>
    </div>
    ${!d.image && existingImg ? `<p class="sub">現在の画像：</p><img src="${esc(existingImg)}" alt="" style="max-width:120px;border-radius:8px">` : ''}
  </div>

  <div class="panel">
    <h2 style="margin-top:0">3. 原文と整理案を見比べて確定</h2>
    <label class="f">効果文（原文）<textarea id="e-text">${esc(d.text)}</textarea></label>
    <div class="row"><button class="btn" id="e-reparse">原文から整理し直す</button><button class="btn" id="e-add">効果を追加</button></div>
    ${d.parsed ? (d.effects.length ? d.effects.map((e, i) => effRow(e, i, d.kind)).join('') : '<p class="sub">効果はありません（効果のないカードとして登録されます）。</p>') : '<p class="sub">効果文を取り込むと、ここに「発動条件・対象・処理・持続期間」に整理した案が出ます。</p>'}
  </div>

  <div class="panel sticky" style="bottom:0">
    ${blocking.length ? `<div class="msg warn">確定する前に確認してください<ul>${blocking.map(b => `<li>${esc(b)}</li>`).join('')}</ul></div>` : '<p class="msg ok">確定できます。確定した設定が対戦でそのまま使われます。</p>'}
    <button class="btn primary block" id="e-save" ${blocking.length ? 'disabled' : ''}>確定して保存</button>
  </div>`;

  const val = (id) => $('#' + id, v)?.value;
  const syncInfo = () => {
    d.name = val('e-name') ?? d.name; d.cost = val('e-cost') ?? d.cost; d.set = val('e-set') ?? d.set; d.rarity = val('e-rarity') ?? d.rarity;
    if ($('#e-atk', v)) { d.atk = val('e-atk'); d.hp = val('e-hp'); }
    if ($('#e-text', v)) d.text = val('e-text');
  };
  ['e-name', 'e-cost', 'e-atk', 'e-hp', 'e-set', 'e-rarity', 'e-text'].forEach(id => $('#' + id, v)?.addEventListener('input', syncInfo));
  $('#e-name', v).addEventListener('change', () => { syncInfo(); redraw(); });
  $('#e-kind', v).onchange = () => { syncInfo(); d.kind = val('e-kind'); redraw(); };
  $('#e-back', v).onclick = () => renderCards(v);
  $$('[data-method]', v).forEach(b => b.onclick = () => { syncInfo(); d.method = b.dataset.method; redraw(); });
  $('#e-rights', v)?.addEventListener('change', (e) => { d.rights = e.target.checked; if (!d.rights) { d.ocrFile = null; d.image = null; } redraw(); });
  $('#e-useimg', v)?.addEventListener('change', (e) => { d.useImage = e.target.checked; });
  $('#e-file', v)?.addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    syncInfo();
    d.ocrFile = f;
    try { d.image = await resizeImage(f); } catch (err) { toast(err.message); }
    redraw();
  });
  $('#e-ocr', v)?.addEventListener('click', async (e) => {
    const btn = e.currentTarget; btn.disabled = true; syncInfo();
    $('#e-ocr-st', v).textContent = '読み取り中…';
    try {
      const big = d.ocrFile.size > 7e6 ? await (await fetch(await resizeImage(d.ocrFile, 2000))).blob() : d.ocrFile;
      const r = await fetch('/api/ocr', { method: 'POST', headers: { 'content-type': big.type || 'image/jpeg' }, body: big }).then(x => x.json());
      if (r.error) throw new Error(r.error);
      d.ocrRaw = r.raw; d.text = cleanOcr(r.text);
      d.effects = parseEffectText(d.text, d.kind); d.parsed = true;
      // OCRは読み取りミスがありうるので、整理案の処理内容はすべて要確認にする
      for (const ef of d.effects) if (!ef.check.includes('act')) { ef.check.push('act'); ef.notes.act = ef.notes.act || `OCRで読み取った文です（認識の確からしさ${r.confidence}%）。原文と見比べて確認してください`; }
      toast('読み取りました。原文と整理案を確認してください');
    } catch (err) { toast('読み取れませんでした：' + err.message); }
    redraw();
  });
  const parse = (txt) => { syncInfo(); d.text = txt; d.effects = parseEffectText(txt, d.kind); d.parsed = true; redraw(); };
  $('#e-parse', v)?.addEventListener('click', () => parse(val('e-paste')));
  $('#e-reparse', v).onclick = () => parse(val('e-text'));
  $('#e-add', v).onclick = () => { syncInfo(); d.parsed = true; d.effects.push({ raw: '', trg: d.kind === 'spell' ? 'cast' : 'play', tgt: 'none', act: 'manual', n: 0, a: 0, h: 0, dur: 'instant', mode: 'manual', check: [], notes: {} }); redraw(); };

  // 効果行の操作
  v.querySelectorAll('[data-ef]').forEach(row => {
    const i = +row.dataset.ef, e = d.effects[i];
    row.querySelectorAll('[data-k]').forEach(el => el.addEventListener('change', () => {
      syncInfo();
      const k = el.dataset.k;
      e[k] = ['n', 'a', 'h'].includes(k) ? Number(el.value) : el.value;
      if (k === 'act') {
        e.check = e.check.filter(x => x !== 'act');
        if (e.act === 'manual') { e.mode = 'manual'; e.tgt = 'none'; e.dur = 'instant'; }
        else { if (!ACT_TGT[e.act].includes(e.tgt)) e.tgt = ACT_TGT[e.act][0]; if (e.mode === 'manual') e.mode = 'auto'; if ((e.act === 'buff' || e.act === 'cost') && e.dur === 'instant') e.dur = 'eot'; }
      }
      if (k === 'mode' && e.mode !== 'manual' && e.act === 'manual') { e.act = 'damage'; e.tgt = 'oppUnit'; e.n = 1; }
      if (k === 'a' || k === 'h') e.check = e.check.filter(x => x !== 'n');
      e.check = e.check.filter(x => x !== k);
      if (e.mode !== 'manual') e.mode = CHOICE.has(e.tgt) ? 'select' : 'auto';
      redraw();
    }));
    row.querySelector('[data-raw]')?.addEventListener('input', (ev) => { e.raw = ev.target.value; });
    row.querySelectorAll('[data-ok]').forEach(b => b.onclick = () => { syncInfo(); e.check = e.check.filter(x => x !== b.dataset.ok); redraw(); });
    row.querySelector('[data-del]')?.addEventListener('click', () => { syncInfo(); d.effects.splice(i, 1); redraw(); });
  });

  $('#e-save', v).onclick = async () => {
    syncInfo();
    if (blockers(d).length) return redraw();
    const id = d.id || newCardId();
    const card = sanitizeCard({ ...d, id, effects: d.effects.map(e => sanitizeEffect(e)) });
    const list = customCards().filter(c => c.id !== id);
    list.push(card);
    if (!saveCustomCards(list)) return;
    if (d.image && d.rights && d.useImage) await putImage(id, d.image);
    toast(`《${card.name}》を保存しました`);
    renderCards(v);
  };
}

function blockers(d) {
  const out = [];
  if (!String(d.name).trim()) out.push('カード名を入れてください');
  d.effects.forEach((e, i) => {
    const s = sanitizeEffect(e);
    for (const k of e.check || []) out.push(`効果${i + 1}の「${FIELD[k]}」が要確認です`);
    for (const p of problems(s)) out.push(`効果${i + 1}：${p}`);
  });
  return out;
}

function effRow(e, i, kind) {
  const need = (k) => (e.check || []).includes(k);
  const note = (k) => need(k) ? `<div class="chkline"><span class="badge check">要確認</span><span>${esc(e.notes?.[k] || '確認してください')}</span><button class="btn small" data-ok="${k}">このままでOK</button></div>` : '';
  const sel = (k, map, allowed) => `<label class="f ${need(k) ? 'needs' : ''}">${FIELD[k]}<select data-k="${k}">${Object.entries(map).filter(([v]) => !allowed || allowed.includes(v)).map(([v, l]) => `<option value="${v}" ${e[k] === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>`;
  const manual = e.mode === 'manual';
  const trgs = Object.fromEntries(Object.entries(TRG).filter(([k]) => kind === 'spell' ? k === 'cast' : k !== 'cast'));
  const modes = { auto: '自動', select: '対象を選んで処理', manual: '手動' };
  const modeAllowed = manual ? ['auto', 'select', 'manual'].filter(m => m === 'manual' || (CHOICE.has(e.tgt) ? m === 'select' : m === 'auto')) : [CHOICE.has(e.tgt) ? 'select' : 'auto', 'manual'];
  return `<div class="eff" data-ef="${i}">
    <div class="orig"><b>原文</b>${(e.check || []).length ? ' <span class="badge check">要確認あり</span>' : ''}<textarea data-raw="1" aria-label="効果${i + 1}の原文">${esc(e.raw)}</textarea>
      <p class="sub">整理した内容：${esc(describe(sanitizeEffect(e)))}</p></div>
    <div>
      <div class="fields">
        ${sel('trg', trgs)}
        ${sel('mode', modes, modeAllowed)}
        ${sel('act', ACT)}
        ${manual ? '<label class="f">対象<input type="text" value="（手動で処理）" disabled></label>' : sel('tgt', TGT, ACT_TGT[e.act])}
        ${!manual && ['damage', 'heal', 'draw', 'cost'].includes(e.act) ? `<label class="f ${need('n') ? 'needs' : ''}">${e.act === 'cost' ? 'コストの増減' : '数値'}<input type="number" inputmode="numeric" data-k="n" value="${e.n}"></label>` : ''}
        ${!manual && e.act === 'buff' ? `<label class="f ${need('n') ? 'needs' : ''}">ATKの増減<input type="number" data-k="a" value="${e.a}"></label><label class="f ${need('n') ? 'needs' : ''}">HPの増減<input type="number" data-k="h" value="${e.h}"></label>` : ''}
        ${!manual && (e.act === 'buff' || e.act === 'cost') ? sel('dur', { eot: DUR.eot, perm: DUR.perm }) : `<label class="f">${FIELD.dur}<input type="text" value="${DUR.instant}" disabled></label>`}
      </div>
      ${['trg', 'mode', 'act', 'tgt', 'n', 'dur'].map(note).join('')}
      <div class="row" style="margin-top:6px"><button class="btn small ghost" data-del="1">この効果を削除</button></div>
    </div>
  </div>`;
}

// ---------- 定義のエクスポート／インポート ----------
export async function exportDefs(preselect) {
  const cs = customCards();
  if (!cs.length) return modal('<h2>エクスポートできるカードがありません</h2><p class="sub">自分で登録したカードがあると、その定義（画像なし）をコードやファイルにできます。テスト用カードは相手側にも入っているので不要です。</p>');
  const pre = new Set(preselect || cs.map(c => c.id));
  await modal(`<h2>カード定義をエクスポート</h2><p class="sub">選んだ自作カードの定義（名前・数値・効果文・処理設定）をコードにします。画像は含みません。</p>
    <div class="list" id="x-list">${cs.map(c => `<label class="chk"><input type="checkbox" value="${esc(c.id)}" ${pre.has(c.id) ? 'checked' : ''}> 《${esc(c.name)}》 <span class="tag">${esc(c.id)}</span></label>`).join('')}</div>
    <div class="row"><button class="btn primary" id="x-make">コードを作る</button><button class="btn" id="x-file">ファイルで保存</button></div>
    <textarea id="x-out" class="code" readonly placeholder="ここにコードが出ます" style="margin-top:8px"></textarea>
    <div class="row"><button class="btn" id="x-copy">コピー</button></div>`, [{ label: '閉じる', value: null }], (root) => {
    const picked = () => cs.filter(c => root.querySelector(`#x-list input[value="${c.id}"]`)?.checked);
    root.querySelector('#x-make').onclick = () => { root.querySelector('#x-out').value = encodeDefs(picked()); };
    root.querySelector('#x-copy').onclick = () => { const t = root.querySelector('#x-out').value || encodeDefs(picked()); root.querySelector('#x-out').value = t; copyText(t); };
    root.querySelector('#x-file').onclick = () => download('card-definitions.json', JSON.stringify({ v: 1, d: picked() }, null, 1));
  });
}

/** 定義コード／JSONを読み込む。needIds があれば、その不足カードが解決するかも表示。読み込んだら true */
export async function importDefsModal(needIds = []) {
  let parsed = null;
  const r = await modal(`<h2>カード定義をインポート</h2>
    ${needIds.length ? `<p class="msg warn">不足しているカード：${needIds.map(esc).join('、')}。相手から「カード定義コード」かファイルを受け取って読み込んでください。</p>` : ''}
    <label class="f">カード定義コード（MTC1. で始まる）またはJSON<textarea id="i-text" class="code"></textarea></label>
    <label class="f">またはファイル<input type="file" id="i-file" accept=".json,application/json,text/plain"></label>
    <div class="row"><button class="btn" id="i-check">内容を確認</button></div><div id="i-prev"></div>`,
  [{ label: 'やめる', value: false }, { label: 'インポートする', value: true, kind: 'primary', check: () => !!parsed?.ok && parsed.defs.length > 0 }], (root) => {
    const show = () => {
      parsed = decodeDefs(root.querySelector('#i-text').value);
      const prev = root.querySelector('#i-prev');
      if (!parsed.ok) { prev.innerHTML = `<p class="msg err">${esc(parsed.error)}</p>`; return; }
      const mine = allCards();
      const rows = parsed.defs.map(c => {
        const ex = mine.get(c.id);
        const st = !ex ? '<span class="badge auto">新規</span>' : ex.sample ? '<span class="badge">テスト用カードと同じID（読み込みません）</span>' : JSON.stringify(sanitizeCard(ex)) === JSON.stringify(c) ? '<span class="badge">登録済み（同じ内容）</span>' : '<span class="badge check">同じIDで内容が違う（上書きします）</span>';
        return `<li><span>《${esc(c.name)}》 <span class="tag">${esc(c.id)}</span></span>${st}</li>`;
      }).join('');
      const solved = needIds.filter(id => parsed.defs.some(d => d.id === id));
      prev.innerHTML = `<ul class="decklist">${rows}</ul>${parsed.errors.map(e => `<p class="msg warn">${esc(e)}</p>`).join('')}${needIds.length ? `<p class="msg ${solved.length === needIds.length ? 'ok' : 'warn'}">不足カード ${needIds.length}種のうち ${solved.length}種が解決します</p>` : ''}`;
    };
    root.querySelector('#i-check').onclick = show;
    root.querySelector('#i-file').onchange = async (e) => { const f = e.target.files[0]; if (f) { root.querySelector('#i-text').value = await f.text(); show(); } };
  });
  if (!r || !parsed?.ok) return false;
  const mine = allCards();
  const list = customCards();
  let n = 0;
  for (const c of parsed.defs) {
    if (mine.get(c.id)?.sample) continue;
    const at = list.findIndex(x => x.id === c.id);
    if (at >= 0) list[at] = c; else list.push(c);
    n++;
  }
  saveCustomCards(list);
  toast(`${n}枚のカード定義を読み込みました（画像は各自で追加してください）`);
  return true;
}
