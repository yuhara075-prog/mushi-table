// CPU：自分の席から見える情報（viewFor の結果）だけで次の操作を決める。
// 相手の手札・山札の中身はビューに入っていないので、判断に使いようがない。

const card = (v, id) => v.cards[id] || { name: '?', cost: 0, atk: 0, hp: 1, kind: 'unit', effects: [] };

function pickTarget(v, level, rnd) {
  const pd = v.pending, c = card(v, pd.cid);
  const eff = c.effects.find(e => e.mode === 'select') || {};
  const units = (side) => v[side].board;
  const byKey = new Map();
  for (const u of v.you.board) byKey.set('U:' + u.i, { side: 'you', u });
  for (const u of v.opp.board) byKey.set('U:' + u.i, { side: 'opp', u });
  const cands = pd.cands;
  if (level === 'easy') return cands[Math.floor(rnd() * cands.length)];
  const score = (k) => {
    if (k.startsWith('G:')) { const gi = v.you.grave.find(g => 'G:' + g.i === k); return gi ? card(v, gi.c).cost * 2 + (card(v, gi.c).kind === 'unit' ? 1 : 0) : 0; }
    const t = byKey.get(k); if (!t) return 0;
    const val = t.u.atk * 2 + t.u.hp;
    const good = eff.act === 'buff' ? (eff.a + eff.h >= 0) : eff.act === 'heal';
    if (good) return t.side === 'you' ? val + 10 : -val;
    if (eff.act === 'damage') return t.side === 'opp' ? (t.u.hp <= eff.n ? 50 + val : val) : -val;
    return t.side === 'opp' ? val : -val; // 破壊・手札戻し・弱体化は相手へ
  };
  return [...cands].sort((a, b) => score(b) - score(a))[0];
}

/** 次の操作を返す。何もしない場合は null */
export function decide(v, level = 'normal', rnd = Math.random) {
  if (v.status !== 'playing') return null;
  if (v.pending) {
    if (!v.pending.mine) return null;
    if (v.pending.kind === 'target') return { type: 'choose', key: pickTarget(v, level, rnd) };
    return { type: 'mDone' }; // CPU用デッキに手動効果は入れていない。万一あれば処理せず完了
  }
  if (!v.myTurn) return null;
  if (v.phase === 'resource') {
    const hand = v.you.hand;
    if (!hand.length) return { type: 'skipResource' };
    if (level === 'easy') return { type: 'setResource', iid: hand[Math.floor(rnd() * hand.length)].i };
    const resN = v.you.res.length;
    // 重いカードから資源へ。ただし資源が少ないうちは、出せない重いカードを優先して置く
    const sorted = [...hand].sort((a, b) => card(v, b.c).cost - card(v, a.c).cost);
    const heavy = sorted.find(h => card(v, h.c).cost > resN + 2);
    return { type: 'setResource', iid: (heavy || sorted[sorted.length - 1]).i };
  }
  if (v.phase !== 'main') return null;
  // カードを出す
  const playable = v.legal.play.map(i => v.you.hand.find(h => h.i === i)).filter(Boolean).filter(h => worthPlaying(v, card(v, h.c)));
  if (playable.length) {
    if (level === 'easy') { if (rnd() < 0.75) return { type: 'play', iid: playable[Math.floor(rnd() * playable.length)].i }; }
    else return { type: 'play', iid: [...playable].sort((a, b) => card(v, b.c).cost - card(v, a.c).cost)[0].i };
  }
  // 攻撃
  for (const ai of v.legal.attackers) {
    const u = v.you.board.find(x => x.i === ai); if (!u || u.atk <= 0) continue;
    const opp = v.opp.board;
    if (level === 'easy') {
      const ts = v.legal.targets;
      return { type: 'attack', iid: ai, tgt: ts[Math.floor(rnd() * ts.length)] };
    }
    const lethal = v.opp.life <= v.legal.attackers.reduce((s, i) => s + (v.you.board.find(x => x.i === i)?.atk || 0), 0);
    if (lethal) return { type: 'attack', iid: ai, tgt: 'P:' + (v.me === 'A' ? 'B' : 'A') };
    const kill = opp.filter(t => t.hp <= u.atk && t.atk < u.hp).sort((a, b) => b.atk - a.atk)[0];
    if (kill) return { type: 'attack', iid: ai, tgt: 'U:' + kill.i };
    const trade = opp.filter(t => t.hp <= u.atk && t.atk * 2 + t.hp > u.atk * 2 + u.hp).sort((a, b) => b.atk - a.atk)[0];
    if (trade) return { type: 'attack', iid: ai, tgt: 'U:' + trade.i };
    return { type: 'attack', iid: ai, tgt: 'P:' + (v.me === 'A' ? 'B' : 'A') };
  }
  return { type: 'endTurn' };
}

// 出しても効果がないカード（対象がいない術など）は出さない
function worthPlaying(v, c) {
  if (c.kind === 'unit') return true;
  return c.effects.every(e => {
    if (e.tgt === 'oppUnit' || e.tgt === 'allOpp') return v.opp.board.length > 0;
    if (e.tgt === 'ownUnit' || e.tgt === 'allOwn') return v.you.board.length > 0;
    if (e.tgt === 'ownGrave') return v.you.grave.length > 0;
    if (e.act === 'heal' && e.tgt === 'selfPlayer') return v.you.life < v.rules.life;
    return true;
  });
}
