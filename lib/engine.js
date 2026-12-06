// 対戦エンジン（サーバー側で盤面と勝敗を管理する）。同じ状態と同じ操作なら必ず同じ結果になる。
import { sanitizeRules, normalizeList, validateDeck } from '../public/shared/deck.js';
import { CHOICE } from '../public/shared/effects.js';

export class GameError extends Error {}
const fail = (msg) => { throw new GameError(msg); };
export const other = (s) => (s === 'A' ? 'B' : 'A');
const PHASES = { draw: 'ドロー', resource: '資源のセット', main: 'メイン', end: '終了' };

// ---- 乱数（シード付き。山札のシャッフルなどに使う） ----
function rand(m) {
  m.rng = (m.rng + 0x6d2b79f5) >>> 0;
  let t = m.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
function shuffle(m, arr) {
  for (let i = arr.length - 1; i > 0; i--) { const j = Math.floor(rand(m) * (i + 1)); [arr[i], arr[j]] = [arr[j], arr[i]]; }
  return arr;
}
const newIid = (m) => { let id; do { id = 'c' + Math.floor(rand(m) * 2 ** 32).toString(36); } while (m.inst[id]); return id; };

export function createMatch({ id, mode = 'friend', rules, seed = Date.now(), cpuLevel = 'normal' }) {
  return {
    id, mode, cpuLevel, rules: sanitizeRules(rules), rng: seed >>> 0, created: Date.now(),
    seats: { A: null, B: null },
    cards: {}, inst: {}, revealed: [],
    status: 'lobby', winner: null, turn: 0, active: null, phase: null,
    p: {}, queue: [], pending: null, costMods: { A: [], B: [] },
    log: [], logN: 0, version: 1,
  };
}

// ---- ログ：{A}{B} は表示時に「あなた」や相手の名前に置き換える ----
function log(m, pub, priv) {
  m.log.push({ i: ++m.logN, t: m.turn, pub, priv: priv || null });
  if (m.log.length > 300) m.log.splice(0, m.log.length - 300);
}
const nm = (m, iid) => `《${m.cards[m.inst[iid]?.c]?.name ?? '?'}》`;
const reveal = (m, iid) => { const c = m.inst[iid]?.c; if (c && !m.revealed.includes(c)) m.revealed.push(c); };

// ---- 席とデッキ ----
export function submitDeck(m, seat, deck, defs) {
  if (m.status !== 'lobby') fail('対戦はすでに始まっています');
  const known = (id) => m.cards[id] || defs[id];
  const v = validateDeck(deck.list, known, m.rules);
  if (!v.ok) fail('このデッキはこの対戦のルールで使えません：' + v.errors.join(' / '));
  for (const [id] of normalizeList(deck.list)) if (!m.cards[id]) m.cards[id] = defs[id];
  m.seats[seat].deck = { name: String(deck.name || 'デッキ').slice(0, 40), list: normalizeList(deck.list) };
  m.seats[seat].ready = true;
  log(m, `{${seat}}のデッキが確定しました`);
  if (m.seats.A?.ready && m.seats.B?.ready) start(m);
}

function start(m) {
  for (const s of ['A', 'B']) {
    const deck = [];
    for (const [id, c] of m.seats[s].deck.list) for (let i = 0; i < c; i++) { const iid = newIid(m); m.inst[iid] = { c: id, o: s }; deck.push(iid); }
    shuffle(m, deck);
    m.p[s] = { life: m.rules.life, deck, hand: [], res: [], board: [], grave: [], resSet: false, ts: 0 };
  }
  m.status = 'playing';
  m.turn = 1;
  m.active = rand(m) < 0.5 ? 'A' : 'B';
  log(m, `対戦開始。先攻は{${m.active}}です`);
  for (const s of ['A', 'B']) draw(m, s, m.rules.hand, true);
  beginTurn(m, m.active);
  pump(m);
}

// ---- 状態の参照 ----
export function findUnit(m, iid) {
  for (const s of ['A', 'B']) { const i = m.p[s]?.board.findIndex(u => u.i === iid) ?? -1; if (i >= 0) return { s, i, u: m.p[s].board[i] }; }
  return null;
}
export function stats(m, u) {
  const c = m.cards[m.inst[u.i].c];
  let a = c.atk, h = c.hp;
  for (const x of u.mods) if (x.until === 0 || x.until >= m.turn) { a += x.a; h += x.h; }
  return { atk: Math.max(0, a), maxhp: h, hp: h - u.dmg };
}
export function costOf(m, s, iid) {
  const c = m.cards[m.inst[iid].c];
  let n = c.cost;
  for (const x of m.costMods[s]) if (x.until === 0 || x.until >= m.turn) n += x.n;
  return Math.max(0, n);
}
const freeRes = (m, s) => m.p[s].res.filter(r => !r.used).length;

// ---- 基本処理 ----
function draw(m, s, n, quiet = false, manual = false) {
  const p = m.p[s];
  const got = [];
  for (let i = 0; i < n; i++) {
    if (!p.deck.length) { p.life -= 2; log(m, `{${s}}の山札が尽きているため、引く代わりに2ダメージを受けました`); continue; }
    const iid = p.deck.shift(); p.hand.push(iid); got.push(iid);
  }
  if (!got.length || quiet) return;
  const pre = manual ? '［手動］' : '';
  log(m, `${pre}{${s}}がカードを${got.length}枚引きました`, { [s]: `${pre}{${s}}が${got.map(i => nm(m, i)).join('')}を引きました` });
}
function damagePlayer(m, s, n, src, manual) {
  m.p[s].life -= n;
  log(m, `${manual ? '［手動］' : ''}{${s}}に${n}ダメージ${src ? `（${src}）` : ''}　ライフ${m.p[s].life}`);
}
function healPlayer(m, s, n, src, manual) {
  m.p[s].life += n;
  log(m, `${manual ? '［手動］' : ''}{${s}}のライフが${n}回復${src ? `（${src}）` : ''}　ライフ${m.p[s].life}`);
}
function damageUnit(m, iid, n, src, manual) {
  const f = findUnit(m, iid); if (!f) return;
  f.u.dmg += n;
  log(m, `${manual ? '［手動］' : ''}{${f.s}}の${nm(m, iid)}に${n}ダメージ${src ? `（${src}）` : ''}`);
}
function healUnit(m, iid, n, src, manual) {
  const f = findUnit(m, iid); if (!f) return;
  f.u.dmg = Math.max(0, f.u.dmg - n);
  log(m, `${manual ? '［手動］' : ''}{${f.s}}の${nm(m, iid)}を${n}回復${src ? `（${src}）` : ''}`);
}
function buffUnit(m, iid, a, h, dur, src, manual) {
  const f = findUnit(m, iid); if (!f) return;
  f.u.mods.push({ a, h, until: dur === 'eot' ? m.turn : 0 });
  const t = [a ? `ATK${a > 0 ? '+' : ''}${a}` : '', h ? `HP${h > 0 ? '+' : ''}${h}` : ''].filter(Boolean).join('・');
  log(m, `${manual ? '［手動］' : ''}{${f.s}}の${nm(m, iid)}に${t}${dur === 'eot' ? '（ターン終了時まで）' : ''}${src ? `（${src}）` : ''}`);
}
const ZONE = { hand: '手札', grave: '捨て札', deckTop: '山札の上', deckBottom: '山札の下', resource: '資源' };
function placeCard(m, s, iid, to) {
  const p = m.p[s];
  m.inst[iid].o = s;
  if (to === 'hand') p.hand.push(iid);
  else if (to === 'grave') { p.grave.push(iid); reveal(m, iid); }
  else if (to === 'deckTop') p.deck.unshift(iid);
  else if (to === 'deckBottom') p.deck.push(iid);
  else if (to === 'resource') p.res.push({ i: iid, used: true });
}
function moveUnit(m, iid, to, { kill = false, src, manual } = {}) {
  const f = findUnit(m, iid); if (!f) return;
  m.p[f.s].board.splice(f.i, 1);
  const owner = m.inst[iid].o;
  placeCard(m, owner, iid, to);
  const pre = manual ? '［手動］' : '';
  log(m, kill ? `${pre}{${f.s}}の${nm(m, iid)}が破壊されました${src ? `（${src}）` : ''}` : `${pre}{${f.s}}の${nm(m, iid)}を${ZONE[to]}へ移動しました${src ? `（${src}）` : ''}`);
  if (kill) queueTrigger(m, owner, iid, 'destroyed', true);
}
function checkDeaths(m) {
  for (const s of ['A', 'B']) {
    for (const u of [...(m.p[s]?.board || [])]) {
      if (stats(m, u).hp <= 0) moveUnit(m, u.i, 'grave', { kill: true });
    }
  }
}
function checkWin(m) {
  if (m.status !== 'playing') return;
  const da = m.p.A.life <= 0, db = m.p.B.life <= 0;
  if (!da && !db) return;
  m.status = 'over';
  m.winner = da && db ? null : da ? 'B' : 'A';
  m.pending = null; m.queue = [];
  log(m, m.winner ? `{${m.winner}}の勝ちです` : '引き分けです');
}

// ---- ターンとフェイズ ----
function beginTurn(m, s) {
  const p = m.p[s];
  p.ts++; p.resSet = false;
  for (const r of p.res) r.used = false;
  for (const u of p.board) { u.sick = false; u.atked = false; }
  m.phase = 'draw';
  log(m, `ターン${m.turn}：{${s}}のターン`);
  if (m.turn > 1) draw(m, s, 1);
  for (const u of p.board) queueTrigger(m, s, u.i, 'turnStart');
  m.queue.push({ k: 'phase', ph: 'resource' });
}

function queueTrigger(m, s, iid, trg, front = false) {
  const card = m.cards[m.inst[iid].c];
  const jobs = [];
  card.effects.forEach((e, idx) => { if (e.trg === trg) jobs.push({ k: 'eff', s, cid: card.id, src: iid, e: idx }); });
  if (front) m.queue.unshift(...jobs); else m.queue.push(...jobs);
}

/** たまった処理を順番に進める。選択や手動処理が必要になったら止まる。 */
export function pump(m) {
  let guard = 0;
  while (m.status === 'playing' && !m.pending && m.queue.length && guard++ < 500) {
    const job = m.queue.shift();
    runJob(m, job);
    checkDeaths(m);
    checkWin(m);
  }
}

function runJob(m, job) {
  if (job.k === 'phase') { m.phase = job.ph; return; }
  if (job.k === 'pass') {
    m.turn++; m.active = other(m.active);
    beginTurn(m, m.active);
    return;
  }
  if (job.k === 'combat') return combat(m, job);
  if (job.k === 'eff') {
    const card = m.cards[job.cid], e = card.effects[job.e];
    if (e.mode === 'manual') {
      m.pending = { kind: 'manual', s: job.s, cid: job.cid, text: e.raw || card.text, ret: m.phase };
      log(m, `{${job.s}}の《${card.name}》の効果は手動処理です：${e.raw || card.text}`);
      return;
    }
    const cands = candidates(m, job.s, e, job.src);
    if (CHOICE.has(e.tgt)) {
      if (!cands.length) { log(m, `《${card.name}》の効果は対象がいないため不発でした`); return; }
      m.pending = { kind: 'target', s: job.s, job, cands, cid: job.cid, text: e.raw || card.text };
      return;
    }
    if (!cands.length) { log(m, `《${card.name}》の効果は対象がいないため不発でした`); return; }
    applyEffect(m, job, cands);
  }
}

function candidates(m, s, e, src) {
  const o = other(s);
  const units = (x) => m.p[x].board.map(u => 'U:' + u.i);
  switch (e.tgt) {
    case 'oppPlayer': return ['P:' + o];
    case 'selfPlayer': return ['P:' + s];
    case 'oppUnit': case 'allOpp': return units(o);
    case 'ownUnit': case 'allOwn': return units(s);
    case 'anyUnit': return [...units(s), ...units(o)];
    case 'self': return src && findUnit(m, src) ? ['U:' + src] : [];
    case 'ownGrave': return m.p[s].grave.map(i => 'G:' + i);
    default: return [];
  }
}

function applyEffect(m, job, keys) {
  const card = m.cards[job.cid], e = card.effects[job.e], src = `《${card.name}》`;
  for (const key of keys) {
    const [k, id] = key.split(':');
    switch (e.act) {
      case 'damage': k === 'P' ? damagePlayer(m, id, e.n, src) : damageUnit(m, id, e.n, src); break;
      case 'heal': k === 'P' ? healPlayer(m, id, e.n, src) : healUnit(m, id, e.n, src); break;
      case 'draw': if (k === 'P') draw(m, id, e.n); break;
      case 'destroy': if (k === 'U') moveUnit(m, id, 'grave', { kill: true, src }); break;
      case 'bounce': if (k === 'U') moveUnit(m, id, 'hand', { src }); break;
      case 'buff': if (k === 'U') buffUnit(m, id, e.a, e.h, e.dur, src); break;
      case 'cost': if (k === 'P') { m.costMods[id].push({ n: e.n, until: e.dur === 'eot' ? m.turn : 0 }); log(m, `{${id}}のカードのコストが${e.n > 0 ? '+' : ''}${e.n}${e.dur === 'eot' ? '（このターン）' : ''}（${src}）`); } break;
      case 'graveToHand': if (k === 'G') {
        const p = m.p[job.s], at = p.grave.indexOf(id);
        if (at >= 0) { p.grave.splice(at, 1); p.hand.push(id); log(m, `{${job.s}}が捨て札の${nm(m, id)}を手札に加えました（${src}）`); }
      } break;
    }
  }
}

function combat(m, job) {
  const a = findUnit(m, job.att);
  if (!a || a.s !== job.s) { log(m, '攻撃した虫が場にいないため、攻撃は中止されました'); return; }
  const atk = stats(m, a.u).atk;
  const [k, id] = job.tgt.split(':');
  if (k === 'P') { damagePlayer(m, id, atk, `${nm(m, job.att)}の攻撃`); return; }
  const d = findUnit(m, id);
  if (!d) { log(m, '攻撃対象がいなくなったため、攻撃は不発でした'); return; }
  const back = stats(m, d.u).atk;
  damageUnit(m, id, atk, `${nm(m, job.att)}の攻撃`);
  damageUnit(m, job.att, back, `${nm(m, id)}の反撃`);
}

// ---- 操作 ----
const isUnitKey = (k) => /^U:c[0-9a-z]+$/.test(k);

/** seat の操作 a を適用する。だめなら GameError。 */
export function act(m, seat, a) {
  if (a.type === 'concede') {
    if (m.status !== 'playing') fail('対戦中ではありません');
    m.p[seat].life = 0; log(m, `{${seat}}が降参しました`); checkWin(m); m.version++; return;
  }
  if (m.status !== 'playing') fail(m.status === 'over' ? '対戦は終了しています' : '対戦はまだ始まっていません');
  const pd = m.pending;
  if (pd) {
    if (pd.s !== seat) fail('相手の処理を待っています');
    if (pd.kind === 'target') {
      if (a.type === 'choose') {
        if (!pd.cands.includes(a.key)) fail('その対象は選べません');
        m.pending = null; applyEffect(m, pd.job, [a.key]);
      } else if (a.type === 'skip') {
        m.pending = null; log(m, `{${seat}}が《${m.cards[pd.cid].name}》の効果を使いませんでした`);
      } else fail('先に効果の対象を選んでください');
    } else if (pd.kind === 'manual') {
      manualOp(m, seat, a);
    }
  } else {
    if (m.active !== seat) fail('相手のターンです');
    if (m.queue.length) fail('処理中です');
    switch (a.type) {
      case 'setResource': {
        if (m.phase !== 'resource') fail('今は資源のセットはできません');
        const p = m.p[seat], at = p.hand.indexOf(a.iid);
        if (at < 0) fail('そのカードは手札にありません');
        p.hand.splice(at, 1); p.res.push({ i: a.iid, used: false }); p.resSet = true;
        log(m, `{${seat}}が手札1枚を資源にセットしました`, { [seat]: `{${seat}}が${nm(m, a.iid)}を資源にセットしました` });
        m.phase = 'main';
        break;
      }
      case 'skipResource':
        if (m.phase !== 'resource') fail('今は資源のセットの段階ではありません');
        m.phase = 'main'; log(m, `{${seat}}は資源をセットしませんでした`);
        break;
      case 'play': {
        if (m.phase !== 'main') fail('カードはメインフェイズに出せます');
        const p = m.p[seat], at = p.hand.indexOf(a.iid);
        if (at < 0) fail('そのカードは手札にありません');
        const card = m.cards[m.inst[a.iid].c], cost = costOf(m, seat, a.iid);
        if (freeRes(m, seat) < cost) fail(`資源が足りません（必要${cost}・残り${freeRes(m, seat)}）`);
        if (card.kind === 'unit' && p.board.length >= m.rules.boardMax) fail(`場の虫は${m.rules.boardMax}体までです`);
        let paid = 0;
        for (const r of p.res) if (!r.used && paid < cost) { r.used = true; paid++; }
        p.hand.splice(at, 1);
        reveal(m, a.iid);
        if (card.kind === 'unit') {
          p.board.push({ i: a.iid, dmg: 0, mods: [], sick: true, atked: false });
          log(m, `{${seat}}が《${card.name}》を出しました（コスト${cost}）`);
          queueTrigger(m, seat, a.iid, 'play');
        } else {
          p.grave.push(a.iid);
          log(m, `{${seat}}が《${card.name}》を使いました（コスト${cost}）`);
          queueTrigger(m, seat, a.iid, 'cast');
        }
        break;
      }
      case 'attack': {
        if (m.phase !== 'main') fail('攻撃はメインフェイズにできます');
        const f = findUnit(m, a.iid);
        if (!f || f.s !== seat) fail('その虫は場にいません');
        if (f.u.sick) fail('出したばかりの虫は、次の自分のターンから攻撃できます');
        if (f.u.atked) fail('この虫はこのターンすでに攻撃しました');
        const o = other(seat);
        if (a.tgt !== 'P:' + o && !(isUnitKey(a.tgt) && findUnit(m, a.tgt.slice(2))?.s === o)) fail('その相手は攻撃できません');
        f.u.atked = true;
        log(m, `{${seat}}の${nm(m, a.iid)}が${a.tgt.startsWith('P') ? `{${o}}` : `{${o}}の${nm(m, a.tgt.slice(2))}`}に攻撃`);
        queueTrigger(m, seat, a.iid, 'attack');
        m.queue.push({ k: 'combat', s: seat, att: a.iid, tgt: a.tgt });
        break;
      }
      case 'endTurn':
        if (m.phase !== 'main' && m.phase !== 'resource') fail('今はターンを終了できません');
        m.phase = 'end';
        log(m, `{${seat}}がターンを終了しました`);
        for (const u of m.p[seat].board) queueTrigger(m, seat, u.i, 'turnEnd');
        m.queue.push({ k: 'pass' });
        break;
      default: fail('この操作は今はできません');
    }
  }
  pump(m);
  m.version++;
}

// ---- 手動処理（処理完了まで通常の進行は止まる） ----
function manualOp(m, seat, a) {
  const o = other(seat);
  const unitKey = (k) => { if (!isUnitKey(k) || !findUnit(m, k.slice(2))) fail('場の虫を選んでください'); return k.slice(2); };
  const playerKey = (k) => (k === 'P:A' || k === 'P:B' ? k.slice(2) : null);
  const amount = (v, lo = 1, hi = 20) => { const n = Math.trunc(Number(v)); if (!(n >= lo && n <= hi)) fail(`数値は${lo}〜${hi}で指定してください`); return n; };
  switch (a.type) {
    case 'mDamage': case 'mHeal': {
      const n = amount(a.n), ps = playerKey(a.key);
      if (ps) a.type === 'mDamage' ? damagePlayer(m, ps, n, null, true) : healPlayer(m, ps, n, null, true);
      else { const id = unitKey(a.key); a.type === 'mDamage' ? damageUnit(m, id, n, null, true) : healUnit(m, id, n, null, true); }
      break;
    }
    case 'mDraw': {
      const s = a.who === 'opp' ? o : seat;
      draw(m, s, amount(a.n, 1, 10), false, true);
      break;
    }
    case 'mBuff': {
      const id = unitKey(a.key), av = amount(a.a ?? 0, -20, 20), hv = amount(a.h ?? 0, -20, 20);
      if (!av && !hv) fail('ATKかHPの補正値を入れてください');
      buffUnit(m, id, av, hv, a.dur === 'perm' ? 'perm' : 'eot', null, true);
      break;
    }
    case 'mMove': {
      const to = a.to;
      if (!ZONE[to]) fail('移動先を選んでください');
      const src = String(a.src || '');
      const p = m.p[seat];
      if (src.startsWith('U:')) {
        const id = unitKey(src);
        if (to === 'resource') fail('場の虫は資源に移動できません');
        moveUnit(m, id, to, { manual: true, kill: to === 'grave' && a.kill === true });
      } else if (src.startsWith('H:')) {
        const id = src.slice(2), at = p.hand.indexOf(id);
        if (at < 0) fail('そのカードは自分の手札にありません');
        if (to === 'hand') fail('同じ場所には移動できません');
        p.hand.splice(at, 1); placeCard(m, seat, id, to);
        if (to === 'grave') log(m, `［手動］{${seat}}が手札の${nm(m, id)}を捨て札へ移動しました`);
        else log(m, `［手動］{${seat}}が手札のカード1枚を${ZONE[to]}へ移動しました`, { [seat]: `［手動］{${seat}}が手札の${nm(m, id)}を${ZONE[to]}へ移動しました` });
      } else if (src.startsWith('G:')) {
        const id = src.slice(2), at = p.grave.indexOf(id);
        if (at < 0) fail('そのカードは自分の捨て札にありません');
        if (to === 'grave') fail('同じ場所には移動できません');
        p.grave.splice(at, 1); placeCard(m, seat, id, to);
        log(m, `［手動］{${seat}}が捨て札の${nm(m, id)}を${ZONE[to]}へ移動しました`);
      } else if (src === 'D') {
        if (!p.deck.length) fail('山札がありません');
        if (to === 'deckTop') fail('同じ場所には移動できません');
        const id = p.deck.shift(); placeCard(m, seat, id, to);
        if (to === 'grave') log(m, `［手動］{${seat}}が山札の上の${nm(m, id)}を捨て札へ移動しました`);
        else log(m, `［手動］{${seat}}が山札の上のカード1枚を${ZONE[to]}へ移動しました`, { [seat]: `［手動］{${seat}}が山札の上の${nm(m, id)}を${ZONE[to]}へ移動しました` });
      } else if (src === 'OH') {
        const q = m.p[o];
        if (!q.hand.length) fail('相手の手札がありません');
        if (to === 'hand') fail('同じ場所には移動できません');
        const at = Math.floor(rand(m) * q.hand.length), id = q.hand.splice(at, 1)[0];
        placeCard(m, o, id, to);
        if (to === 'grave') log(m, `［手動］{${seat}}が{${o}}の手札からランダムに1枚を捨て札へ：${nm(m, id)}`);
        else log(m, `［手動］{${seat}}が{${o}}の手札からランダムに1枚を${ZONE[to]}へ移動しました`, { [o]: `［手動］{${seat}}があなたの手札の${nm(m, id)}を${ZONE[to]}へ移動しました` });
      } else fail('移動するカードを選んでください');
      break;
    }
    case 'mDone': {
      const pd = m.pending;
      m.pending = null;
      log(m, `［手動］{${seat}}が《${m.cards[pd.cid].name}》の処理を完了しました`);
      break;
    }
    default: fail('手動処理中です。処理を終えたら「処理完了」を押してください');
  }
  checkDeaths(m); checkWin(m);
}

// ---- 席ごとの見え方（非公開情報はここで落とす） ----
export function viewFor(m, seat) {
  const o = other(seat);
  const sub = (t) => t.replace(/\{([AB])\}/g, (_, s) => (s === seat ? 'あなた' : (m.seats[s]?.name || '相手')));
  const cardIds = new Set();
  const unitView = (u) => { const c = m.inst[u.i].c; cardIds.add(c); const st = stats(m, u); return { i: u.i, c, atk: st.atk, hp: st.hp, maxhp: st.maxhp, sick: u.sick, atked: u.atked, mods: u.mods.filter(x => x.until === 0 || x.until >= m.turn).length }; };
  const pubCard = (i) => { const c = m.inst[i].c; cardIds.add(c); return { i, c }; };
  const base = {
    id: m.id, mode: m.mode, me: seat, status: m.status, rules: m.rules, version: m.version,
    names: { A: m.seats.A?.name || '', B: m.seats.B?.name || '' },
    ready: { A: !!m.seats.A?.ready, B: !!m.seats.B?.ready },
    joined: { A: !!m.seats.A, B: !!m.seats.B },
    online: { A: !!m.seats.A?.online, B: !!m.seats.B?.online },
    decks: { mine: m.seats[seat]?.deck?.name || null },
    log: m.log.slice(-80).map(e => ({ i: e.i, t: e.t, text: sub(e.priv?.[seat] ?? e.pub) })),
  };
  if (m.status === 'lobby') return base;
  const P = m.p[seat], Q = m.p[o];
  const you = {
    life: P.life, deck: P.deck.length,
    hand: P.hand.map(i => { const c = m.inst[i].c; cardIds.add(c); return { i, c, cost: costOf(m, seat, i) }; }),
    res: P.res.map(r => { cardIds.add(m.inst[r.i].c); return { i: r.i, c: m.inst[r.i].c, used: r.used }; }),
    board: P.board.map(unitView), grave: P.grave.map(pubCard),
  };
  const opp = {
    life: Q.life, deck: Q.deck.length, hand: Q.hand.length,
    res: Q.res.map(r => ({ used: r.used })), // 裏向き：カードの中身は送らない
    board: Q.board.map(unitView), grave: Q.grave.map(pubCard),
  };
  let pending = null;
  if (m.pending) {
    const pd = m.pending;
    cardIds.add(pd.cid);
    pending = { kind: pd.kind, mine: pd.s === seat, by: pd.s, cid: pd.cid, text: pd.text };
    if (pd.s === seat && pd.kind === 'target') pending.cands = pd.cands;
  }
  // 今できる操作
  const legal = { play: [], attackers: [], targets: [] };
  const myTurn = m.status === 'playing' && m.active === seat && !m.pending && !m.queue.length;
  if (myTurn && m.phase === 'main') {
    const free = freeRes(m, seat);
    for (const h of you.hand) {
      const c = m.cards[h.c];
      if (h.cost <= free && (c.kind !== 'unit' || P.board.length < m.rules.boardMax)) legal.play.push(h.i);
    }
    for (const u of P.board) if (!u.sick && !u.atked) legal.attackers.push(u.i);
    legal.targets = ['P:' + o, ...Q.board.map(u => 'U:' + u.i)];
  }
  const cards = {};
  for (const id of cardIds) { const c = m.cards[id]; if (c) cards[id] = { ...c, hasImage: !!m.images?.[id] }; }
  return {
    ...base, turn: m.turn, active: m.active, phase: m.phase, phaseName: PHASES[m.phase] || '', winner: m.winner,
    you, opp, pending, legal, myTurn, freeRes: freeRes(m, seat), cards,
  };
}

/** そのカードの画像をこの席に見せてよいか */
export function canSeeCard(m, seat, cid) {
  if (m.revealed.includes(cid)) return true;
  return !!m.seats[seat]?.deck?.list.some(([id]) => id === cid);
}
