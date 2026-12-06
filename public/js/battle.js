// 対戦画面（iPhone縦画面基準）。盤面はサーバーから届くビューをそのまま描く。
import { $, esc, modal, toast, artOf, loadImages, effBadge } from './util.js';
import { describe } from '../shared/effects.js';

const PH = [['draw', 'ドロー'], ['resource', '資源のセット'], ['main', 'メイン'], ['end', '終了']];
const ZONES = { hand: '手札', grave: '捨て札', deckTop: '山札の上', deckBottom: '山札の下', resource: '資源（裏向き）' };

export class Battle {
  constructor(conn, onLeave) {
    this.c = conn; this.onLeave = onLeave;
    this.el = $('#battle'); this.el.hidden = false;
    document.body.style.overflow = 'hidden';
    this.ui = { attacker: null, busy: false, mp: null, offline: false };
    this.el.onclick = (e) => this.onTap(e);
    this.loaded = new Set();
  }
  destroy() { this.el.hidden = true; this.el.innerHTML = ''; this.el.onclick = null; document.body.style.overflow = ''; }
  setOffline(b) { if (this.ui.offline !== b) { this.ui.offline = b; if (this.v) this.render(this.v); } }

  card(id) { return this.v.cards[id] || { id, name: '?', kind: 'unit', cost: 0, atk: 0, hp: 0, text: '', effects: [] }; }
  name(s) { return s === this.v.me ? 'あなた' : (this.v.names[s] || '相手'); }
  get opp() { return this.v.me === 'A' ? 'B' : 'A'; }

  async act(a) {
    if (this.ui.busy) return { ok: false };
    this.ui.busy = true; this.el.classList.add('busy');
    const r = await this.c.act(a);
    this.ui.busy = false; this.el.classList.remove('busy');
    return r;
  }

  render(v) {
    this.v = v;
    // 未読込の自作カード画像（自分の端末に保存されたもの）
    const need = Object.keys(v.cards).filter(id => !/^TS-/.test(id) && !this.loaded.has(id));
    if (need.length) { need.forEach(id => this.loaded.add(id)); loadImages(need).then(() => this.render(this.v)); }
    const pd = v.pending;
    if (!(pd?.kind === 'manual' && pd.mine)) this.ui.mp = null;
    else if (!this.ui.mp) this.ui.mp = { tool: 'damage', key: null, n: 1, who: 'me', src: '', to: 'grave', a: 0, h: 0, dur: 'eot', picking: false, min: false, kill: true };
    if (!v.myTurn || v.phase !== 'main' || !v.legal.attackers.includes(this.ui.attacker)) this.ui.attacker = null;

    const pickKeys = this.pickKeys();
    const me = v.you, op = v.opp;
    const unit = (u) => this.unitHTML(u, pickKeys);
    const lifeCls = (s) => (pickKeys.has('P:' + s) ? 'life pick' : 'life');
    this.el.innerHTML = `
    <div class="bt-scroll">
      ${this.ui.offline ? '<div class="banner">接続が切れました。自動でつなぎ直しています…</div>' : ''}
      <div class="pbar">
        <span class="who">${esc(this.name(this.opp))}</span>
        <button class="${lifeCls(this.opp)}" data-k="P:${this.opp}" aria-label="相手のライフ">ライフ ${op.life}</button>
        <span class="stat">手札 <span class="hand-back">${'<i></i>'.repeat(Math.min(op.hand, 10))}</span> ${op.hand}</span>
        <span class="stat">山札 ${op.deck}</span>
        <span class="stat">資源 <span class="dots">${op.res.map(r => (r.used ? '○' : '●')).join('') || '-'}</span></span>
        <button class="linkish" data-grave="opp">捨て札 ${op.grave.length}</button>
        ${v.mode === 'friend' && !v.online[this.opp] ? '<span class="online">（切断中）</span>' : ''}
      </div>
      <div class="zone ${op.board.length ? '' : 'empty'}" data-empty="相手の場">${op.board.map(unit).join('')}</div>
      <div class="mid">
        <div class="turninfo">ターン${v.turn}・${v.status === 'over' ? '対戦終了' : `${esc(this.name(v.active))}の番`}</div>
        <div class="phases">${PH.map(([k, l]) => `<span class="${v.phase === k && v.status === 'playing' ? 'on' : ''}">${l}</span>`).join('')}</div>
        ${this.bannerHTML()}
      </div>
      <div class="zone ${me.board.length ? '' : 'empty'}" data-empty="あなたの場">${me.board.map(unit).join('')}</div>
      <div class="pbar">
        <span class="who">あなた</span>
        <button class="${lifeCls(v.me)}" data-k="P:${v.me}" aria-label="自分のライフ">ライフ ${me.life}</button>
        <span class="stat">山札 ${me.deck}</span>
        <span class="stat">資源 ${v.freeRes}/${me.res.length}</span>
        <button class="linkish" data-grave="me">捨て札 ${me.grave.length}</button>
        <button class="linkish" data-res="1">資源を見る</button>
      </div>
    </div>
    <div class="handwrap" ${this.ui.mp && !this.ui.mp.min && !this.ui.mp.picking ? 'hidden' : ''}>
      <div class="handlabel"><span>手札 ${me.hand.length}枚（横にスワイプ）</span><span>${v.myTurn && v.phase === 'main' ? '光っているカードは出せます' : ''}</span></div>
      <div class="hand" id="hand">${me.hand.map(h => this.handHTML(h, pickKeys)).join('') || '<span class="sub" style="color:var(--mat-sub);padding:20px">手札はありません</span>'}</div>
    </div>
    ${this.ui.mp && !this.ui.mp.min && !this.ui.mp.picking ? this.mpHTML() : ''}
    <div class="bar">${this.barHTML()}</div>`;
    if (this.keepHandScroll != null) { $('#hand', this.el).scrollLeft = this.keepHandScroll; }
  }

  pickKeys() {
    const v = this.v, s = new Set();
    if (v.pending?.mine && v.pending.kind === 'target') v.pending.cands.forEach(k => s.add(k));
    else if (this.ui.mp?.picking) {
      v.you.board.forEach(u => s.add('U:' + u.i)); v.opp.board.forEach(u => s.add('U:' + u.i));
      if (this.ui.mp.tool === 'damage' || this.ui.mp.tool === 'heal') { s.add('P:A'); s.add('P:B'); }
    } else if (this.ui.attacker) v.legal.targets.forEach(k => s.add(k));
    return s;
  }

  unitHTML(u, pick) {
    const c = this.card(u.c), v = this.v, mine = v.you.board.includes(u);
    const cls = ['bc'];
    if (pick.has('U:' + u.i)) cls.push('pick');
    else if (this.ui.attacker === u.i) cls.push('sel');
    else if (mine && v.legal.attackers.includes(u.i) && !pick.size) cls.push('can');
    if (u.sick) cls.push('sick');
    if (u.atked) cls.push('done');
    const fx = c.effects.map(e => `<i class="${e.mode === 'manual' ? '' : e.mode === 'select' ? 's' : 'a'}">${e.mode === 'manual' ? '手' : e.mode === 'select' ? '選' : '自'}</i>`).slice(0, 3).join('');
    return `<button class="${cls.join(' ')}" data-k="U:${esc(u.i)}" aria-label="${esc(c.name)} ATK${u.atk} HP${u.hp}">
      <img src="${esc(artOf(c, this.c.imgUrl))}" alt=""><span class="nm">${esc(c.name)}</span><span class="fx">${fx}</span>
      <span class="st"><span class="a ${u.mods ? 'up' : ''}">${u.atk}</span><span class="h ${u.hp < u.maxhp ? 'hurt' : ''}">${u.hp}</span></span></button>`;
  }
  handHTML(h, pick) {
    const c = this.card(h.c), v = this.v;
    const can = v.myTurn && ((v.phase === 'main' && v.legal.play.includes(h.i)) || v.phase === 'resource');
    const cls = ['bc', can && !pick.size ? 'can' : '', v.myTurn && v.phase === 'main' && !can ? 'cant' : ''].join(' ');
    return `<button class="${cls}" data-k="H:${esc(h.i)}" aria-label="${esc(c.name)} コスト${h.cost}">
      <img src="${esc(artOf(c, this.c.imgUrl))}" alt=""><span class="nm">${esc(c.name)}</span><span class="cost">${h.cost}</span>
      <span class="st">${c.kind === 'unit' ? `<span class="a">${c.atk}</span><span class="h">${c.hp}</span>` : '<span>術</span>'}</span></button>`;
  }

  bannerHTML() {
    const v = this.v, pd = v.pending;
    if (v.status === 'over') {
      const t = v.winner == null ? '引き分け' : v.winner === v.me ? 'あなたの勝ち！' : `${esc(this.name(v.winner))}の勝ち`;
      return `<div class="banner over"><b>${t}</b>対戦は終了しました。ログで流れを振り返れます。</div>`;
    }
    if (pd) {
      const c = this.card(pd.cid);
      if (pd.kind === 'manual') {
        return `<div class="banner manual" data-testid="manual-banner"><b>手動処理中：《${esc(c.name)}》</b>「${esc(pd.text)}」<br>${pd.mine ? '<strong>あなたの操作待ち</strong>です。下のボタンで処理し、終わったら「処理完了」を押してください。' : `<strong>${esc(this.name(pd.by))}の操作待ち</strong>です。処理が終わるまでお待ちください。`}
          ${pd.mine && (this.ui.mp?.min || this.ui.mp?.picking) ? `<div class="row"><button class="btn small primary" data-mp="open">${this.ui.mp.picking ? '選ぶのをやめる' : '手動処理パネルを開く'}</button></div>` : ''}</div>`;
      }
      if (pd.mine) {
        const grave = pd.cands.some(k => k.startsWith('G:'));
        return `<div class="banner"><b>《${esc(c.name)}》の対象を選ぶ</b>「${esc(pd.text)}」<br>${grave ? '捨て札から選んでください。' : '光っているカード（またはライフ）をタップしてください。'}
          ${grave ? '<div class="row"><button class="btn small primary" data-grave-pick="1">捨て札から選ぶ</button></div>' : ''}</div>`;
      }
      return `<div class="banner"><b>${esc(this.name(pd.by))}が《${esc(c.name)}》の対象を選んでいます</b>お待ちください。</div>`;
    }
    if (this.ui.mp?.picking) return '<div class="banner">対象にする虫（またはライフ）をタップしてください。</div>';
    if (this.ui.attacker) return `<div class="banner"><b>《${esc(this.card(this.v.you.board.find(u => u.i === this.ui.attacker)?.c).name)}》で攻撃</b>攻撃先（相手の虫か、相手のライフ）をタップしてください。</div>`;
    return '';
  }

  barHTML() {
    const v = this.v, pd = v.pending;
    const tail = `<button class="btn sec small" data-log="1">ログ</button><button class="btn sec small" data-menu="1" aria-label="メニュー">…</button>`;
    if (v.status === 'over') return `<button class="btn primary main" data-leave="1">入口に戻る</button>${tail}`;
    if (pd?.kind === 'manual' && pd.mine) return `<span class="hint">手動処理中</span>${tail}`;
    if (pd?.mine && pd.kind === 'target') return `<span class="hint">対象を選んでください</span><button class="btn sec" data-skip="1">効果を使わない</button>${tail}`;
    if (pd) return `<span class="hint">${esc(this.name(pd.by))}の操作待ち</span>${tail}`;
    if (!v.myTurn) return `<span class="hint">${esc(this.name(v.active))}のターンです</span>${tail}`;
    if (v.phase === 'resource') return `<span class="hint">資源にする手札をタップ</span><button class="btn primary" data-skipres="1">セットしない</button>${tail}`;
    if (this.ui.attacker) return `<span class="hint">攻撃先をタップ</span><button class="btn sec" data-cancel="1">攻撃をやめる</button>${tail}`;
    return `<span class="hint">カードをタップして出す・攻撃</span><button class="btn primary" data-end="1">ターン終了</button>${tail}`;
  }

  // ---- 手動処理パネル ----
  mpHTML() {
    const m = this.ui.mp, v = this.v, c = this.card(v.pending.cid);
    const num = (k, lo, hi) => `<span class="num"><button data-mpn="${k}" data-d="-1" aria-label="減らす">−</button><output>${m[k]}</output><button data-mpn="${k}" data-d="1" aria-label="増やす">＋</button></span>`;
    const tgtName = (key) => {
      if (!key) return '（まだ選んでいません）';
      if (key.startsWith('P:')) return `${key === 'P:' + v.me ? 'あなた' : esc(this.name(this.opp))}のライフ`;
      const id = key.slice(2), u = [...v.you.board, ...v.opp.board].find(x => x.i === id);
      if (!u) return '（場にいません）';
      return `${v.you.board.includes(u) ? 'あなた' : esc(this.name(this.opp))}の《${esc(this.card(u.c).name)}》（ATK${u.atk}・HP${u.hp}）`;
    };
    const tools = [['damage', 'ダメージ'], ['heal', '回復'], ['draw', '追加ドロー'], ['move', 'カード移動'], ['buff', '数値補正']];
    let body = '', preview = '', ready = false;
    const pickRow = (players) => `<div class="fieldrow"><span>対象</span><b>${tgtName(m.key)}</b></div>
      <div class="fieldrow"><span></span><button class="btn small" data-mp="pick">盤面から選ぶ</button>${players ? `<button class="btn small" data-mpkey="P:${this.opp}">相手のライフ</button><button class="btn small" data-mpkey="P:${v.me}">自分のライフ</button>` : ''}</div>`;
    if (m.tool === 'damage' || m.tool === 'heal') {
      body = pickRow(true) + `<div class="fieldrow"><span>数値</span>${num('n')}</div>`;
      ready = !!m.key; preview = ready ? `${tgtName(m.key)}${m.tool === 'damage' ? `に${m.n}ダメージ` : `を${m.n}回復`}` : '';
    } else if (m.tool === 'draw') {
      body = `<div class="fieldrow"><span>誰が</span><select data-mpf="who"><option value="me" ${m.who === 'me' ? 'selected' : ''}>あなた</option><option value="opp" ${m.who === 'opp' ? 'selected' : ''}>${esc(this.name(this.opp))}</option></select></div><div class="fieldrow"><span>枚数</span>${num('n')}</div>`;
      ready = true; preview = `${m.who === 'me' ? 'あなた' : esc(this.name(this.opp))}がカードを${m.n}枚引く`;
    } else if (m.tool === 'move') {
      const opts = [['', '選んでください'], ['U', '場の虫（盤面から選ぶ）'], ...v.you.hand.map(h => ['H:' + h.i, `自分の手札：《${this.card(h.c).name}》`]), ...v.you.grave.map(g => ['G:' + g.i, `自分の捨て札：《${this.card(g.c).name}》`]), ['D', '自分の山札の上から1枚'], ['OH', `${this.name(this.opp)}の手札からランダムに1枚`]];
      const srcSel = m.src.startsWith('U:') ? 'U' : m.src;
      const dests = Object.entries(ZONES).filter(([k]) => !(m.src.startsWith('U:') && k === 'resource') && !(m.src.startsWith('H:') && k === 'hand') && !(m.src.startsWith('G:') && k === 'grave') && !(m.src === 'D' && k === 'deckTop') && !(m.src === 'OH' && k === 'hand'));
      if (!dests.some(([k]) => k === m.to)) m.to = dests[0]?.[0] || 'grave';
      body = `<div class="fieldrow"><span>どれを</span><select data-mpf="src">${opts.map(([k, l]) => `<option value="${esc(k)}" ${k === srcSel ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
        ${srcSel === 'U' ? `<div class="fieldrow"><span>虫</span><b>${tgtName(m.src.startsWith('U:') ? m.src : null)}</b></div><div class="fieldrow"><span></span><button class="btn small" data-mp="pick">盤面から選ぶ</button></div>` : ''}
        <div class="fieldrow"><span>どこへ</span><select data-mpf="to">${dests.map(([k, l]) => `<option value="${k}" ${k === m.to ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
        ${m.src.startsWith('U:') && m.to === 'grave' ? `<label class="fieldrow"><input type="checkbox" data-mpf="kill" ${m.kill ? 'checked' : ''}> 破壊として扱う（破壊時の効果も発動）</label>` : ''}`;
      ready = !!m.src && m.src !== 'U';
      const srcLabel = m.src.startsWith('U:') ? tgtName(m.src) : (opts.find(o => o[0] === m.src)?.[1] || '');
      preview = ready ? `${esc(srcLabel)} → ${ZONES[m.to]}${m.src.startsWith('U:') && m.to === 'grave' && m.kill ? '（破壊）' : ''}` : '';
    } else if (m.tool === 'buff') {
      body = pickRow(false) + `<div class="fieldrow"><span>ATK</span>${num('a')}</div><div class="fieldrow"><span>HP</span>${num('h')}</div>
        <div class="fieldrow"><span>期間</span><select data-mpf="dur"><option value="eot" ${m.dur === 'eot' ? 'selected' : ''}>ターン終了時まで</option><option value="perm" ${m.dur === 'perm' ? 'selected' : ''}>永続</option></select></div>`;
      ready = !!m.key && (m.a || m.h);
      preview = ready ? `${tgtName(m.key)}に ${m.a ? `ATK${m.a > 0 ? '+' : ''}${m.a}` : ''} ${m.h ? `HP${m.h > 0 ? '+' : ''}${m.h}` : ''}（${m.dur === 'eot' ? 'ターン終了時まで' : '永続'}）` : '';
    }
    return `<section class="mp" aria-label="手動処理パネル" data-testid="manual-panel">
      <div class="row" style="justify-content:space-between"><h3>手動処理：《${esc(c.name)}》</h3><button class="btn small" data-mp="min">盤面を見る</button></div>
      <div class="eftxt">${esc(v.pending.text)}</div>
      <div class="tools" role="toolbar">${tools.map(([k, l]) => `<button data-tool="${k}" aria-pressed="${m.tool === k}">${l}</button>`).join('')}</div>
      ${body}
      <div class="preview">${preview ? `確認：${preview}` : '対象と内容を選ぶと、ここに確認が出ます'}</div>
      <div class="row"><button class="btn primary" data-mp="apply" ${ready ? '' : 'disabled'}>この内容で実行</button><span class="grow"></span><button class="btn leaf" data-mp="done">処理完了（対戦に戻る）</button></div>
      <p class="tag" style="color:#6a5a48">複数の操作が必要なら、続けて実行してから「処理完了」を押します。操作はすべて両者のログに残ります。</p>
    </section>`;
  }

  async mpApply() {
    const m = this.ui.mp;
    let a;
    if (m.tool === 'damage') a = { type: 'mDamage', key: m.key, n: m.n };
    else if (m.tool === 'heal') a = { type: 'mHeal', key: m.key, n: m.n };
    else if (m.tool === 'draw') a = { type: 'mDraw', who: m.who, n: m.n };
    else if (m.tool === 'move') a = { type: 'mMove', src: m.src, to: m.to, kill: m.src.startsWith('U:') && m.to === 'grave' && m.kill };
    else if (m.tool === 'buff') a = { type: 'mBuff', key: m.key, a: m.a, h: m.h, dur: m.dur };
    const r = await this.act(a);
    if (r.ok) { toast('実行しました（ログに記録）'); m.key = null; if (m.tool === 'move') m.src = ''; }
  }

  // ---- タップ ----
  async onTap(e) {
    const t = e.target;
    const hand = $('#hand', this.el); this.keepHandScroll = hand ? hand.scrollLeft : null;
    const v = this.v; if (!v) return;
    const b = (sel) => t.closest(sel);
    if (b('[data-log]')) return this.showLog();
    if (b('[data-menu]')) return this.showMenu();
    if (b('[data-leave]')) return this.onLeave();
    if (b('[data-grave]')) return this.showGrave(b('[data-grave]').dataset.grave);
    if (b('[data-res]')) return this.showRes();
    if (this.ui.busy) return;
    const mp = this.ui.mp;
    if (mp) {
      const x = b('[data-tool]'); if (x) { mp.tool = x.dataset.tool; mp.key = null; mp.n = 1; return this.render(v); }
      const n = b('[data-mpn]'); if (n) { const k = n.dataset.mpn, lim = k === 'n' ? [1, 20] : [-20, 20]; mp[k] = Math.min(lim[1], Math.max(lim[0], mp[k] + Number(n.dataset.d))); return this.render(v); }
      const k = b('[data-mpkey]'); if (k) { mp.key = k.dataset.mpkey; return this.render(v); }
      const f = b('[data-mp]');
      if (f) {
        const w = f.dataset.mp;
        if (w === 'pick') { mp.picking = true; return this.render(v); }
        if (w === 'min') { mp.min = true; return this.render(v); }
        if (w === 'open') { mp.min = false; mp.picking = false; return this.render(v); }
        if (w === 'apply') return this.mpApply();
        if (w === 'done') { const r = await this.act({ type: 'mDone' }); if (r.ok) toast('手動処理を完了しました'); return; }
      }
      if (mp.picking) {
        const key = b('[data-k]')?.dataset.k;
        if (key && (key.startsWith('U:') || ((mp.tool === 'damage' || mp.tool === 'heal') && key.startsWith('P:')))) {
          if (mp.tool === 'move') mp.src = key; else mp.key = key;
          mp.picking = false; return this.render(v);
        }
        return;
      }
    }
    if (b('[data-skip]')) return this.act({ type: 'skip' });
    if (b('[data-skipres]')) return this.act({ type: 'skipResource' });
    if (b('[data-end]')) return this.act({ type: 'endTurn' });
    if (b('[data-cancel]')) { this.ui.attacker = null; return this.render(v); }
    if (b('[data-grave-pick]')) return this.pickFromGrave();
    const kEl = b('[data-k]'); if (!kEl) return;
    const key = kEl.dataset.k;
    if (v.pending?.mine && v.pending.kind === 'target') {
      if (v.pending.cands.includes(key)) return this.act({ type: 'choose', key });
      if (key.startsWith('P:')) return;
      return this.showDetail(key);
    }
    if (this.ui.attacker) {
      if (v.legal.targets.includes(key)) { const att = this.ui.attacker; this.ui.attacker = null; return this.act({ type: 'attack', iid: att, tgt: key }); }
      if (key === 'U:' + this.ui.attacker) { this.ui.attacker = null; return this.render(v); }
    }
    if (key.startsWith('P:')) return;
    return this.showDetail(key);
  }

  // ---- カード詳細（タップで拡大） ----
  async showDetail(key) {
    const v = this.v, id = key.slice(2);
    let card, extra = '', unit = null, inHand = null;
    if (key.startsWith('H:')) { inHand = v.you.hand.find(h => h.i === id); card = this.card(inHand?.c); extra = `コスト ${inHand.cost}${inHand.cost !== card.cost ? `（元は${card.cost}）` : ''}`; }
    else { unit = [...v.you.board, ...v.opp.board].find(u => u.i === id); if (!unit) return; card = this.card(unit.c); extra = `ATK ${unit.atk} ／ HP ${unit.hp}（最大${unit.maxhp}）${unit.sick ? '・出したばかり' : ''}${unit.atked ? '・攻撃済み' : ''}`; }
    const mine = unit && v.you.board.includes(unit);
    const btns = [{ label: '閉じる', value: null }];
    let note = '';
    if (inHand && v.myTurn && !v.pending) {
      if (v.phase === 'resource') btns.push({ label: '資源にセット（裏向き）', value: 'res', kind: 'primary' });
      if (v.phase === 'main') {
        if (v.legal.play.includes(id)) btns.push({ label: `出す（資源${inHand.cost}）`, value: 'play', kind: 'primary' });
        else note = inHand.cost > v.freeRes ? `資源が足りません（必要${inHand.cost}・残り${v.freeRes}）` : '今は出せません';
      }
    }
    if (mine && v.legal.attackers.includes(id)) btns.push({ label: '攻撃する', value: 'attack', kind: 'primary' });
    else if (mine && v.myTurn && v.phase === 'main' && !v.pending) note = unit.sick ? '出したばかりの虫は次の自分のターンから攻撃できます' : unit.atked ? 'このターンはもう攻撃しました' : '';
    const r = await modal(`<div class="detail"><img src="${esc(artOf(card, this.c.imgUrl))}" alt="${esc(card.name)}">
      <div><h2>${esc(card.name)}</h2>
      <p class="sub">${card.kind === 'unit' ? `虫・コスト${card.cost}・ATK${card.atk}・HP${card.hp}` : `術・コスト${card.cost}`}${card.set ? `・${esc(card.set)}` : ''}${card.rarity ? `・${esc(card.rarity)}` : ''}</p>
      ${extra ? `<p><b>${esc(extra)}</b></p>` : ''}
      ${card.text ? `<div class="txt">${esc(card.text)}</div>` : '<p class="sub">効果なし</p>'}
      ${card.effects.length ? `<ul>${card.effects.map(e => `<li>${effBadge(e)} ${esc(describe(e))}</li>`).join('')}</ul>` : ''}
      ${note ? `<p class="msg warn">${esc(note)}</p>` : ''}</div></div>`, btns);
    if (r === 'play') this.act({ type: 'play', iid: id });
    else if (r === 'res') this.act({ type: 'setResource', iid: id });
    else if (r === 'attack') { this.ui.attacker = id; this.render(this.v); }
  }

  async pickFromGrave() {
    const v = this.v, cands = v.pending.cands;
    const items = cands.map(k => { const g = v.you.grave.find(x => 'G:' + x.i === k); return g && { k, c: this.card(g.c) }; }).filter(Boolean);
    const r = await modal(`<h2>捨て札から選ぶ</h2><div class="list">${items.map(x => `<label class="lrow"><img src="${esc(artOf(x.c, this.c.imgUrl))}" alt=""><span><span class="nm">${esc(x.c.name)}</span><br><span class="meta">コスト${x.c.cost}</span></span><input type="radio" name="gp" value="${esc(x.k)}"></label>`).join('')}</div>`,
      [{ label: 'やめる', value: null }, { label: 'これにする', kind: 'primary', value: (root) => root.querySelector('[name=gp]:checked')?.value || null }]);
    if (r) this.act({ type: 'choose', key: r });
  }
  showGrave(side) {
    const z = side === 'me' ? this.v.you.grave : this.v.opp.grave;
    modal(`<h2>${side === 'me' ? 'あなた' : esc(this.name(this.opp))}の捨て札（${z.length}枚）</h2>${z.length ? `<div class="list">${[...z].reverse().map(g => { const c = this.card(g.c); return `<div class="lrow"><img src="${esc(artOf(c, this.c.imgUrl))}" alt=""><span><span class="nm">${esc(c.name)}</span><br><span class="txt">${esc(c.text)}</span></span><span></span></div>`; }).join('')}</div>` : '<p class="sub">まだありません</p>'}`);
  }
  showRes() {
    const r = this.v.you.res;
    modal(`<h2>あなたの資源（裏向き・相手には見えません）</h2>${r.length ? `<ul class="decklist">${r.map(x => `<li><span>《${esc(this.card(x.c).name)}》</span><span>${x.used ? '使用済み' : '使える'}</span></li>`).join('')}</ul>` : '<p class="sub">まだありません</p>'}`);
  }
  showLog() {
    modal(`<h2>対戦ログ</h2><ul class="loglist">${[...this.v.log].reverse().map(l => `<li><small>T${l.t}</small>${esc(l.text)}</li>`).join('')}</ul>`);
  }
  async showMenu() {
    const r = await modal(`<h2>メニュー</h2><p class="sub">対戦ID：${esc(this.v.id)}。同じブラウザでこのページを開き直すと、同じ席に戻れます。</p>`,
      [{ label: '閉じる', value: null }, { label: '入口に戻る（対戦は続きます）', value: 'leave' }, ...(this.v.status === 'playing' ? [{ label: '降参する', value: 'concede', kind: 'primary' }] : [])]);
    if (r === 'leave') this.onLeave();
    if (r === 'concede') {
      const ok = await modal('<h2>本当に降参しますか？</h2>', [{ label: 'やめる', value: false }, { label: '降参する', value: true, kind: 'primary' }]);
      if (ok) this.act({ type: 'concede' });
    }
  }
}

// select・チェックボックスの変更（手動処理パネル）
document.addEventListener('change', (e) => {
  const el = e.target.closest('#battle [data-mpf]');
  if (!el) return;
  const b = window.__battle; if (!b?.ui.mp) return;
  const k = el.dataset.mpf;
  if (k === 'kill') b.ui.mp.kill = el.checked;
  else if (k === 'src') { b.ui.mp.src = el.value === 'U' ? 'U' : el.value; if (el.value === 'U') b.ui.mp.picking = true; }
  else b.ui.mp[k] = el.value;
  b.render(b.v);
});
const _render = Battle.prototype.render;
Battle.prototype.render = function (v) { window.__battle = this; return _render.call(this, v); };
