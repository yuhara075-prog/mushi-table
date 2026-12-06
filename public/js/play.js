// 対戦の入口（友達戦・CPU戦）と、部屋（ロビー）・接続
import { $, esc, LS, toast, modal, copyText, savedDecks, sampleDecks, rules, playerName, getCard, loadImages, cachedImage, nav } from './util.js';
import { validateDeck, normalizeList } from '../shared/deck.js';
import { hasManual, describe } from '../shared/effects.js';
import { Battle } from './battle.js';

const deckById = (id) => [...savedDecks(), ...sampleDecks()].find(d => d.id === id);
function deckOptions(sel) {
  const mine = savedDecks(), samples = sampleDecks();
  return `${mine.length ? `<optgroup label="保存したデッキ">${mine.map(d => `<option value="${esc(d.id)}" ${d.id === sel ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</optgroup>` : ''}
    <optgroup label="サンプル">${samples.map(d => `<option value="${esc(d.id)}" ${d.id === sel ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</optgroup>`;
}
const recent = () => LS.get('mt.recent', []);
function remember(id, mode) { LS.set('mt.recent', [{ id, mode, at: Date.now() }, ...recent().filter(r => r.id !== id)].slice(0, 6)); }

export function renderPlay(v) {
  const last = LS.get('mt.lastDeck', 'sample-basic');
  v.innerHTML = `
  <h1>友達と、すぐ対戦</h1>
  <p class="sub">招待リンクを送るだけ。ログインはいりません。</p>
  <div class="grid2">
    <div>
      <div class="panel">
        <label class="f">あなたの名前（相手に表示）<input type="text" id="pname" maxlength="16" value="${esc(playerName())}" placeholder="例：ユウ"></label>
      </div>
      <div class="panel">
        <h2 style="margin-top:0">友達と対戦</h2>
        <p class="sub">部屋を作ると招待リンクが出ます。相手がリンクを開き、2人ともデッキを確定すると始まります。</p>
        <button class="btn primary block" id="mk-friend">部屋を作って招待リンクを出す</button>
      </div>
      <div class="panel">
        <h2 style="margin-top:0">CPUと対戦</h2>
        <div class="row" role="radiogroup" aria-label="強さ">
          <label class="chk"><input type="radio" name="lv" value="easy"> やさしい</label>
          <label class="chk"><input type="radio" name="lv" value="normal" checked> ふつう</label>
        </div>
        <label class="f">使うデッキ<select id="cpu-deck">${deckOptions(last)}</select></label>
        <div id="cpu-check"></div>
        <button class="btn leaf block" id="mk-cpu" style="margin-top:8px">CPUと対戦する</button>
      </div>
    </div>
    <div>
      <div class="panel">
        <h2 style="margin-top:0">続きから</h2>
        ${recent().length ? `<div class="list">${recent().map(r => `<a class="btn" href="/m/${esc(r.id)}" data-open="${esc(r.id)}">${r.mode === 'cpu' ? 'CPU戦' : '友達戦'}・${new Date(r.at).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</a>`).join('')}</div>` : '<p class="sub">まだ対戦はありません。</p>'}
      </div>
      <div class="panel">
        <h3 style="margin-top:0">遊び方のめやす</h3>
        <p class="sub">ドロー → 資源のセット（手札1枚を裏向きで資源に） → メイン（資源を使ってカードを出す・攻撃） → 終了。相手のライフを0にしたら勝ちです。自動で処理できない効果は、両者に表示して手動で処理します。</p>
      </div>
    </div>
  </div>`;
  const nameEl = $('#pname', v);
  nameEl.onchange = () => LS.set('mt.name', nameEl.value.trim());
  const showCheck = () => { $('#cpu-check', v).innerHTML = manualNotice(deckById($('#cpu-deck', v).value)); };
  $('#cpu-deck', v).onchange = () => { LS.set('mt.lastDeck', $('#cpu-deck', v).value); showCheck(); };
  showCheck();
  $('#mk-friend', v).onclick = () => create('friend');
  $('#mk-cpu', v).onclick = async () => {
    const deck = deckById($('#cpu-deck', v).value);
    const r = validateDeck(deck.list, getCard, rules());
    if (!r.ok) return modal(`<h2>このデッキでは始められません</h2><div class="msg err"><ul>${r.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul></div>`);
    if (!(await confirmManual(deck))) return;
    create('cpu', { cpuLevel: v.querySelector('[name=lv]:checked').value, deckId: deck.id });
  };
  v.querySelectorAll('[data-open]').forEach(a => a.onclick = (e) => { e.preventDefault(); history.pushState(null, '', '/m/' + a.dataset.open); openMatch(a.dataset.open); });
}

function manualList(deck) {
  if (!deck) return [];
  return normalizeList(deck.list).map(([id]) => getCard(id)).filter(c => c && hasManual(c));
}
function manualNotice(deck) {
  const ms = manualList(deck);
  if (!ms.length) return '<p class="msg ok">このデッキはすべて自動で処理できます。</p>';
  return `<div class="msg warn">手動処理が必要なカードが${ms.length}種類あります。CPU戦では、その効果はあなたが手動で処理します。<ul>${ms.map(c => `<li>《${esc(c.name)}》</li>`).join('')}</ul></div>`;
}
async function confirmManual(deck) {
  const ms = manualList(deck);
  if (!ms.length) return true;
  const rows = ms.map(c => `<li><b>《${esc(c.name)}》</b><br><span class="sub">${c.effects.filter(e => e.mode === 'manual').map(e => esc(e.raw || c.text)).join('<br>')}</span><br><span class="tag">理由：効果が「手動」に設定されています（自動処理の対象外）</span></li>`).join('');
  const r = await modal(`<h2>手動処理が必要なカードがあります</h2>
    <p>CPUは手動の効果を確認できないため、これらの効果が発動したら<strong>あなたが内容を判断して</strong>ボタンで処理してください。</p>
    <ul>${rows}</ul><p class="sub">友達戦なら、相手と画面を見ながら一緒に処理できます。</p>`,
  [{ label: 'やめる', value: false }, { label: 'このまま始める', value: true, kind: 'primary' }]);
  return !!r;
}

async function create(mode, extra = {}) {
  const name = ($('#pname')?.value || playerName()).trim();
  LS.set('mt.name', name);
  const r = await fetch('/api/match', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode, name, rules: rules(), cpuLevel: extra.cpuLevel }) }).then(r => r.json()).catch(() => null);
  if (!r?.id) return toast('部屋を作れませんでした。サーバーが起動しているか確認してください');
  LS.set('mt.seat.' + r.id, { token: r.token, seat: r.seat });
  remember(r.id, mode);
  if (extra.deckId) LS.set('mt.pendingDeck.' + r.id, extra.deckId);
  history.pushState(null, '', '/m/' + r.id);
  openMatch(r.id);
}

// ---- 部屋に入る・つなぐ ----
let conn = null;
export async function openMatch(id) {
  conn?.close();
  const v = $('#view');
  document.querySelectorAll('.tabs button').forEach(b => b.setAttribute('aria-current', 'false'));
  v.innerHTML = '<p class="boot">部屋に接続しています…</p>';
  const saved = LS.get('mt.seat.' + id, null);
  const name = playerName();
  const r = await fetch(`/api/match/${id}/join`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: saved?.token, name }) })
    .then(async x => ({ status: x.status, j: await x.json() })).catch(() => null);
  if (!r || r.status !== 200) {
    v.innerHTML = `<h1>部屋に入れませんでした</h1><div class="msg err">${esc(r?.j?.error || 'サーバーにつながりません')}</div><button class="btn" data-nav="play">対戦の入口へ</button>`;
    return;
  }
  LS.set('mt.seat.' + id, { token: r.j.token, seat: r.j.seat });
  if (!recent().some(x => x.id === id)) remember(id, 'friend');
  conn = new Conn(id, r.j.token, r.j.seat);
}

class Conn {
  constructor(id, token, seat) {
    Object.assign(this, { id, token, seat, view: null, battle: null, closed: false });
    this.es = new EventSource(`/api/match/${id}/events?t=${encodeURIComponent(token)}`);
    this.es.onmessage = (e) => this.onView(JSON.parse(e.data));
    this.es.onerror = () => { this.battle?.setOffline(true); };
    this.es.onopen = () => { this.battle?.setOffline(false); };
  }
  close() { this.closed = true; this.es.close(); this.battle?.destroy(); this.battle = null; }
  onView(view) {
    if (this.closed) return;
    this.view = view;
    if (view.status === 'lobby') { $('#battle').hidden = true; renderLobby(this); return; }
    if (!this.battle) this.battle = new Battle(this, () => { this.close(); nav.go('play'); });
    this.battle.render(view);
  }
  async act(a) {
    const r = await fetch(`/api/match/${this.id}/act`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: this.token, aid: crypto.randomUUID(), v: this.view?.version, a }) })
      .then(x => x.json()).catch(() => ({ ok: false, error: '通信できませんでした。電波を確認してください' }));
    if (!r.ok) toast(r.error || 'その操作はできませんでした');
    return r;
  }
  imgUrl = (cid) => `/api/match/${this.id}/img/${encodeURIComponent(cid)}?t=${encodeURIComponent(this.token)}`;
}

function renderLobby(c) {
  const v = $('#view'), w = c.view, me = c.seat, op = me === 'A' ? 'B' : 'A';
  const link = `${location.origin}/m/${c.id}`;
  const r = w.rules;
  const pending = LS.get('mt.pendingDeck.' + c.id, null);
  const sel = $('#lb-deck', v)?.value || pending || LS.get('mt.lastDeck', 'sample-basic');
  const seatLine = (s) => `<li>${s === me ? '<b>あなた</b>' : esc(w.names[s] || (w.mode === 'cpu' ? 'CPU' : '相手'))}：${w.joined[s] ? (w.ready[s] ? '<span class="badge auto">デッキ確定</span>' : 'デッキを選んでいます') : 'まだ来ていません'}${w.joined[s] && s !== me && w.mode !== 'cpu' ? (w.online[s] ? '' : ' <span class="tag">（接続していません）</span>') : ''}</li>`;
  v.innerHTML = `
  <h1>${w.mode === 'cpu' ? 'CPU戦の準備' : '対戦の部屋'}</h1>
  <div class="grid2">
    <div>
      ${w.mode === 'friend' ? `<div class="panel">
        <h2 style="margin-top:0">招待リンク</h2>
        <p class="code" id="lb-link">${esc(link)}</p>
        <div class="row"><button class="btn primary" id="lb-copy">リンクをコピー</button></div>
        <p class="sub">このリンクを相手に送ってください。${/localhost|127\.0\.0\.1/.test(location.hostname) ? '<br><strong>注意：</strong>今は localhost で開いているため、スマホではこのリンクを開けません。PCのIPアドレス（例：http://192.168.0.10:8787）で開き直すか、READMEの手順で公開してください。' : ''}</p>
      </div>` : ''}
      <div class="panel">
        <h2 style="margin-top:0">参加者</h2>
        <ul>${seatLine('A')}${seatLine('B')}</ul>
        <p class="sub">この部屋のルール：デッキ${r.deckMin === r.deckMax ? r.deckMin : `${r.deckMin}〜${r.deckMax}`}枚・同名${r.sameName}枚まで・ライフ${r.life}・初期手札${r.hand}・場は${r.boardMax}体まで</p>
      </div>
    </div>
    <div class="panel">
      <h2 style="margin-top:0">あなたのデッキ</h2>
      ${w.ready[me] ? `<p class="msg ok">「${esc(w.decks.mine)}」で準備完了しました。${w.ready[op] ? '' : '相手を待っています…'}</p>` : `
      <label class="f">使うデッキ<select id="lb-deck">${deckOptions(sel)}</select></label>
      <div id="lb-check"></div>
      <button class="btn primary block" id="lb-ready" style="margin-top:8px">このデッキで準備完了</button>`}
    </div>
  </div>`;
  $('#lb-copy', v)?.addEventListener('click', () => copyText(link));
  const check = () => {
    const d = deckById($('#lb-deck', v).value);
    const res = validateDeck(d.list, getCard, r);
    $('#lb-check', v).innerHTML = (res.ok ? '' : `<div class="msg err">この部屋のルールでは使えません<ul>${res.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul></div>`) + (w.mode === 'cpu' || manualList(d).length ? manualNotice(d) : '');
    $('#lb-ready', v).disabled = !res.ok;
  };
  if (!w.ready[me]) {
    $('#lb-deck', v).onchange = () => { LS.set('mt.lastDeck', $('#lb-deck', v).value); check(); };
    check();
    $('#lb-ready', v).onclick = async (e) => {
      const btn = e.currentTarget;
      const d = deckById($('#lb-deck', v).value);
      if (w.mode === 'cpu' && !pending && !(await confirmManual(d))) return;
      btn.disabled = true;
      const ids = normalizeList(d.list).map(([id]) => id);
      const defs = ids.map(getCard).filter(Boolean);
      const custom = defs.filter(x => !x.sample).map(x => x.id);
      await loadImages(custom);
      const images = Object.fromEntries(custom.map(id => [id, cachedImage(id)]).filter(([, im]) => im));
      const res = await fetch(`/api/match/${c.id}/deck`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: c.token, deck: { name: d.name, list: d.list }, defs, images }) }).then(x => x.json()).catch(() => ({ error: '通信できませんでした' }));
      if (!res.ok) { btn.disabled = false; return modal(`<h2>準備できませんでした</h2><p class="msg err">${esc(res.error)}</p>`); }
      LS.del('mt.pendingDeck.' + c.id);
    };
    // CPU戦は入口でデッキと手動効果の確認を済ませているので、そのまま確定する
    if (pending && w.mode === 'cpu' && !c.autoReady) { c.autoReady = true; $('#lb-deck', v).value = pending; check(); if (!$('#lb-ready', v).disabled) $('#lb-ready', v).click(); }
  }
}
export { describe };
