// エンジン単体テスト：node scripts/engine-test.js
import assert from 'node:assert/strict';
import { createMatch, submitDeck, act, viewFor } from '../lib/engine.js';
import { decide } from '../lib/cpu.js';
import { SAMPLE_MAP, SAMPLE_DECKS, CPU_DECKS, SAMPLE_CARDS } from '../public/shared/sample-cards.js';
import { parseEffectText, sanitizeEffect, problems } from '../public/shared/effects.js';
import { encodeDeck, decodeDeck, validateDeck, encodeDefs, decodeDefs } from '../public/shared/deck.js';

let pass = 0;
const ok = (name, fn) => { fn(); pass++; console.log('  ✓', name); };

function newGame(seed, deckA, deckB) {
  const m = createMatch({ id: 't', seed, mode: 'cpu' });
  m.seats.A = { name: 'A' }; m.seats.B = { name: 'B' };
  submitDeck(m, 'A', { name: 'a', list: deckA }, SAMPLE_MAP);
  submitDeck(m, 'B', { name: 'b', list: deckB }, SAMPLE_MAP);
  return m;
}
function playOut(m, la = 'normal', lb = 'normal', max = 3000) {
  let n = 0;
  while (m.status === 'playing' && n++ < max) {
    let moved = false;
    for (const s of ['A', 'B']) {
      const a = decide(viewFor(m, s), s === 'A' ? la : lb, mulberry(n * 7 + (s === 'A' ? 1 : 2)));
      if (a) { act(m, s, a); moved = true; break; }
    }
    if (!moved) throw new Error('進行が止まりました: ' + JSON.stringify({ phase: m.phase, pending: m.pending, q: m.queue }));
  }
  return n;
}
function mulberry(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

console.log('対戦エンジン');
ok('CPU（ふつう）同士が勝敗確定まで進む', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const m = newGame(seed, CPU_DECKS.normal.list, CPU_DECKS.easy.list);
    const steps = playOut(m, 'normal', 'easy');
    assert.equal(m.status, 'over', `seed ${seed} で終わらない (${steps})`);
  }
});
ok('同じシードと同じ操作なら同じ結果になる', () => {
  const a = newGame(42, CPU_DECKS.normal.list, CPU_DECKS.normal.list); playOut(a);
  const b = newGame(42, CPU_DECKS.normal.list, CPU_DECKS.normal.list); playOut(b);
  assert.deepEqual(a.log.map(x => x.pub), b.log.map(x => x.pub));
  assert.equal(a.winner, b.winner);
});
ok('相手のビューに手札・山札・資源の中身が入らない', () => {
  const m = newGame(7, SAMPLE_DECKS[0].list, SAMPLE_DECKS[0].list);
  for (let i = 0; i < 40 && m.status === 'playing'; i++) {
    const s = viewFor(m, 'A').myTurn || viewFor(m, 'A').pending?.mine ? 'A' : 'B';
    act(m, s, decide(viewFor(m, s), 'normal', mulberry(i)));
  }
  const vA = viewFor(m, 'A'), json = JSON.stringify(vA);
  for (const iid of [...m.p.B.hand, ...m.p.B.deck, ...m.p.B.res.map(r => r.i)]) assert.ok(!json.includes(iid), '相手の非公開カードIDが漏れている');
  assert.equal(typeof vA.opp.hand, 'number');
  assert.ok(vA.opp.res.every(r => Object.keys(r).join() === 'used'));
});
ok('手動効果で進行が止まり、処理完了で戻る', () => {
  const m = newGame(3, SAMPLE_DECKS[1].list, SAMPLE_DECKS[0].list);
  let guard = 0;
  // ナナフシ（手動）を出すまで進める
  while (m.status === 'playing' && guard++ < 400) {
    const s = m.pending ? m.pending.s : m.active;
    if (m.pending?.kind === 'manual' && s === 'A') break;
    const v = viewFor(m, s);
    if (s === 'A' && v.phase === 'main' && !v.pending) {
      const nanafushi = v.you.hand.find(h => h.c === 'TS-016' && v.legal.play.includes(h.i));
      if (nanafushi) { act(m, 'A', { type: 'play', iid: nanafushi.i }); break; }
    }
    act(m, s, decide(v, 'normal', mulberry(guard)));
  }
  assert.equal(m.pending?.kind, 'manual');
  const vB = viewFor(m, 'B');
  assert.equal(vB.pending.mine, false);
  assert.throws(() => act(m, 'B', { type: 'endTurn' }), /相手の処理を待っています/);
  assert.throws(() => act(m, 'A', { type: 'endTurn' }), /手動処理中/);
  act(m, 'A', { type: 'mDraw', who: 'me', n: 1 });
  act(m, 'A', { type: 'mDamage', key: 'P:B', n: 2 });
  const lifeB = m.p.B.life;
  act(m, 'A', { type: 'mDone' });
  assert.equal(m.pending, null);
  assert.equal(m.phase, 'main');
  assert.ok(viewFor(m, 'B').log.some(l => l.text.includes('［手動］')));
  assert.ok(lifeB <= 18);
});

console.log('効果文の整理');
ok('サンプルの効果文から、登録済みの効果と同じ整理案が出る', () => {
  for (const c of SAMPLE_CARDS) {
    if (!c.text) continue;
    const got = parseEffectText(c.text, c.kind).map(e => sanitizeEffect(e));
    const want = c.effects;
    assert.equal(got.length, want.length, c.name);
    got.forEach((g, i) => {
      if (want[i].mode === 'manual') { assert.equal(g.mode, 'manual', c.name); return; }
      for (const k of ['trg', 'tgt', 'act', 'n', 'a', 'h', 'dur', 'mode']) assert.equal(g[k], want[i][k], `${c.name} の ${k}`);
    });
  }
});
ok('曖昧な文は要確認になる', () => {
  const r = parseEffectText('相手に2ダメージを与える。', 'spell');
  assert.ok(r[0].check.includes('tgt'));
  const r2 = parseEffectText('登場時：自分の虫1体のATKを+2する。', 'unit');
  assert.ok(r2[0].check.includes('dur'));
  const r3 = parseEffectText('もし相手の場に虫がいるなら、カードを1枚引く。', 'spell');
  assert.ok(r3[0].check.includes('mode'));
  const r4 = parseEffectText('このカードはなにかすごい。', 'spell');
  assert.equal(r4[0].mode, 'manual');
  assert.ok(problems(sanitizeEffect({ act: 'damage', tgt: 'oppUnit', n: 0 })).length);
});

console.log('デッキコード');
ok('並び順に関係なく同じコードになり、復元できる', () => {
  const list = [['TS-002', 2], ['TS-001', 3], ['TS-101', 1]];
  const c1 = encodeDeck('テスト', list), c2 = encodeDeck('テスト', [...list].reverse());
  assert.equal(c1, c2);
  const d = decodeDeck(c1);
  assert.ok(d.ok); assert.equal(d.name, 'テスト'); assert.deepEqual(d.list, [['TS-001', 3], ['TS-002', 2], ['TS-101', 1]]);
});
ok('壊れたコード・別形式・枚数違反を理由つきで止める', () => {
  const c = encodeDeck('x', [['TS-001', 2]]);
  assert.match(decodeDeck(c.slice(0, -3) + 'zzz').error, /チェック値/);
  assert.match(decodeDeck('ABC.def.ghij').error, /MT1/);
  assert.match(decodeDeck(c.split('.').slice(0, 2).join('.')).error, /欠けて/);
  const v = validateDeck([['TS-001', 4], ['TS-999', 1]], id => SAMPLE_MAP[id], { deckMin: 20, deckMax: 20, sameName: 3 });
  assert.ok(v.errors.some(e => e.includes('同名')) && v.errors.some(e => e.includes('未登録')) && v.errors.some(e => e.includes('20枚')));
});
ok('カード定義コードの往復（画像なし）', () => {
  const def = { id: 'C-ABC123', name: '自作', kind: 'unit', cost: 2, atk: 2, hp: 2, text: 't', effects: [], image: 'data:...' };
  const d = decodeDefs(encodeDefs([def]));
  assert.ok(d.ok); assert.equal(d.defs[0].name, '自作'); assert.equal(d.defs[0].image, undefined);
});
console.log(`\n${pass} 件すべて成功`);
