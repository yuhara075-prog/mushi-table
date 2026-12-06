// 動作確認用のオリジナルのテストカードとサンプルデッキ（実在の製品のカードではありません）
import { sanitizeCard } from './effects.js';

const E = (trg, tgt, act, o = {}) => ({ trg, tgt, act, n: o.n || 0, a: o.a || 0, h: o.h || 0, dur: o.dur || 'instant', mode: o.mode, raw: o.raw || '' });
const U = (id, name, cost, atk, hp, text, effects, set = 'テスト弾1', rarity = 'C') =>
  sanitizeCard({ id, name, kind: 'unit', cost, atk, hp, text, effects, set, rarity });
const S = (id, name, cost, text, effects, set = 'テスト弾1', rarity = 'C') =>
  sanitizeCard({ id, name, kind: 'spell', cost, text, effects, set, rarity });

export const SAMPLE_CARDS = [
  U('TS-001', 'テントウムシ', 1, 1, 2, '', []),
  U('TS-002', 'アリの斥候', 1, 1, 1, '登場時：カードを1枚引く。', [E('play', 'selfPlayer', 'draw', { n: 1 })]),
  U('TS-003', 'ダンゴムシ', 2, 1, 4, '', []),
  U('TS-004', 'カマキリ', 3, 3, 2, '攻撃時：このカードはターン終了時までATK+1。', [E('attack', 'self', 'buff', { a: 1, dur: 'eot' })], 'テスト弾1', 'R'),
  U('TS-005', 'ミツバチ', 2, 2, 1, '登場時：相手プレイヤーに1ダメージを与える。', [E('play', 'oppPlayer', 'damage', { n: 1 })]),
  U('TS-006', 'クワガタ', 4, 4, 3, '', []),
  U('TS-007', 'カブトムシ', 5, 5, 5, '', [], 'テスト弾1', 'R'),
  U('TS-008', 'スズメバチ', 4, 3, 2, '登場時：相手の虫1体に2ダメージを与える。', [E('play', 'oppUnit', 'damage', { n: 2 })], 'テスト弾1', 'R'),
  U('TS-009', 'ホタル', 2, 1, 2, '破壊時：カードを1枚引く。', [E('destroyed', 'selfPlayer', 'draw', { n: 1 })]),
  U('TS-010', 'トンボ', 3, 2, 2, '登場時：相手の虫1体を手札に戻す。', [E('play', 'oppUnit', 'bounce')], 'テスト弾1', 'R'),
  U('TS-011', 'ジョロウグモ', 4, 2, 4, '登場時：相手の虫1体はターン終了時までATK-2。', [E('play', 'oppUnit', 'buff', { a: -2, dur: 'eot' })]),
  U('TS-012', 'セミ', 3, 3, 3, '自分のターン終了時：自分のライフを1回復する。', [E('turnEnd', 'selfPlayer', 'heal', { n: 1 })]),
  U('TS-013', 'オオムラサキ', 6, 4, 5, '登場時：自分の虫すべてはターン終了時までATK+1。', [E('play', 'allOwn', 'buff', { a: 1, dur: 'eot' })], 'テスト弾1', 'SR'),
  U('TS-014', 'ゲンゴロウ', 2, 2, 2, '破壊時：相手プレイヤーに1ダメージを与える。', [E('destroyed', 'oppPlayer', 'damage', { n: 1 })]),
  U('TS-015', 'ハキリアリ', 3, 2, 3, '登場時：自分の捨て札のカード1枚を手札に戻す。', [E('play', 'ownGrave', 'graveToHand')], 'テスト弾1', 'R'),
  U('TS-016', 'ナナフシ', 2, 1, 3, '登場時：コインを投げる。表なら相手の虫1体を破壊する。',
    [E('play', 'none', 'manual', { raw: '登場時：コインを投げる。表なら相手の虫1体を破壊する。' })], 'テスト弾2', 'R'),
  U('TS-017', '女王アリ', 5, 3, 4, '自分のターン開始時：カードを1枚引く。', [E('turnStart', 'selfPlayer', 'draw', { n: 1 })], 'テスト弾2', 'SR'),
  U('TS-018', 'オトシブミ', 3, 2, 3, '登場時：カードを1枚引く。相手の手札を見て、1枚選んで捨て札にする。',
    [E('play', 'selfPlayer', 'draw', { n: 1 }), E('play', 'none', 'manual', { raw: '相手の手札を見て、1枚選んで捨て札にする。' })], 'テスト弾2', 'SR'),
  S('TS-101', '朝露', 1, 'カードを2枚引く。', [E('cast', 'selfPlayer', 'draw', { n: 2 })]),
  S('TS-102', '毒針', 2, '相手の虫1体に3ダメージを与える。', [E('cast', 'oppUnit', 'damage', { n: 3 })]),
  S('TS-103', 'つむじ風', 3, '相手の虫すべてに1ダメージを与える。', [E('cast', 'allOpp', 'damage', { n: 1 })], 'テスト弾1', 'R'),
  S('TS-104', '樹液', 1, '自分の虫1体はターン終了時までATK+2。', [E('cast', 'ownUnit', 'buff', { a: 2, dur: 'eot' })]),
  S('TS-105', '脱皮', 2, '自分の虫1体のHPを+2する（永続）。', [E('cast', 'ownUnit', 'buff', { h: 2, dur: 'perm' })]),
  S('TS-106', '落ち葉隠れ', 1, 'このターン、自分のカードのコストを1下げる。', [E('cast', 'selfPlayer', 'cost', { n: -1, dur: 'eot' })], 'テスト弾2', 'R'),
  S('TS-107', '月夜の羽音', 3, '相手は手札を1枚選んで捨て札にする。',
    [E('cast', 'none', 'manual', { raw: '相手は手札を1枚選んで捨て札にする。' })], 'テスト弾2', 'R'),
  S('TS-108', '雨宿り', 1, '自分のライフを3回復する。', [E('cast', 'selfPlayer', 'heal', { n: 3 })]),
];

const twice = (...ids) => ids.map(id => [id, 2]);
export const SAMPLE_DECKS = [
  { id: 'sample-basic', name: 'サンプル：はじめての庭（自動のみ）', list: twice('TS-001', 'TS-002', 'TS-003', 'TS-004', 'TS-005', 'TS-008', 'TS-009', 'TS-101', 'TS-102', 'TS-104') },
  { id: 'sample-manual', name: 'サンプル：手動効果あり', list: twice('TS-001', 'TS-002', 'TS-003', 'TS-004', 'TS-005', 'TS-016', 'TS-018', 'TS-101', 'TS-102', 'TS-107') },
];
export const CPU_DECKS = {
  easy: { name: 'CPU：草むら', list: twice('TS-001', 'TS-002', 'TS-003', 'TS-005', 'TS-006', 'TS-009', 'TS-012', 'TS-014', 'TS-101', 'TS-108') },
  normal: { name: 'CPU：雑木林', list: twice('TS-002', 'TS-004', 'TS-005', 'TS-008', 'TS-010', 'TS-011', 'TS-013', 'TS-015', 'TS-102', 'TS-103') },
};
export const SAMPLE_MAP = Object.fromEntries(SAMPLE_CARDS.map(c => [c.id, c]));
