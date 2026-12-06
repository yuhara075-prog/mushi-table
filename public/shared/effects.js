// 効果の定義・検証・日本語テキストからの整理案づくり（ブラウザとサーバーの両方で使う）

export const TRG = {
  play: '登場時', cast: '使用時', attack: '攻撃時', destroyed: '破壊時',
  turnStart: '自分のターン開始時', turnEnd: '自分のターン終了時',
};
export const TGT = {
  oppPlayer: '相手プレイヤー', selfPlayer: '自分（プレイヤー）',
  oppUnit: '相手の虫1体（選ぶ）', ownUnit: '自分の虫1体（選ぶ）', anyUnit: '虫1体（どちらでも・選ぶ）',
  allOpp: '相手の虫すべて', allOwn: '自分の虫すべて', self: 'このカード自身',
  ownGrave: '自分の捨て札1枚（選ぶ）', none: 'なし',
};
export const ACT = {
  damage: 'ダメージ', heal: '回復', draw: 'カードを引く', destroy: '破壊（捨て札へ）',
  bounce: '手札に戻す', graveToHand: '捨て札から手札へ', buff: '能力値の補正',
  cost: 'コストの補正', manual: '手動で処理',
};
export const DUR = { instant: 'その場で', eot: 'ターン終了時まで', perm: '永続' };
export const MODE = { auto: '自動', select: '対象を選んで処理', manual: '手動' };
export const FIELD = { trg: '発動条件', tgt: '対象', act: '処理', n: '数値', dur: '持続期間', mode: '処理方法' };

// 選択が必要な対象
export const CHOICE = new Set(['oppUnit', 'ownUnit', 'anyUnit', 'ownGrave']);
const UNIT_T = ['oppUnit', 'ownUnit', 'anyUnit', 'allOpp', 'allOwn', 'self'];
export const ACT_TGT = {
  damage: ['oppPlayer', 'selfPlayer', ...UNIT_T],
  heal: ['selfPlayer', 'oppPlayer', 'ownUnit', 'anyUnit', 'allOwn', 'self'],
  draw: ['selfPlayer', 'oppPlayer'],
  destroy: UNIT_T, bounce: UNIT_T, buff: UNIT_T,
  graveToHand: ['ownGrave'], cost: ['selfPlayer'],
  manual: ['none'],
};

const clampInt = (v, lo, hi, d = 0) => {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};
const str = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max);

/** 外から来た効果を安全な形にそろえる。処理方法は対象から決まる（手動は維持）。 */
export function sanitizeEffect(e = {}) {
  const act = ACT[e.act] ? e.act : 'manual';
  let tgt = TGT[e.tgt] ? e.tgt : (ACT_TGT[act][0]);
  if (!ACT_TGT[act].includes(tgt)) tgt = ACT_TGT[act][0];
  const out = {
    raw: str(e.raw, 300),
    trg: TRG[e.trg] ? e.trg : 'play',
    tgt, act,
    n: clampInt(e.n, 0, 99),
    a: clampInt(e.a, -99, 99),
    h: clampInt(e.h, -99, 99),
    dur: DUR[e.dur] ? e.dur : 'instant',
    mode: 'auto',
  };
  if (act === 'cost') out.n = clampInt(e.n, -9, 9);
  if (act !== 'buff' && act !== 'cost') out.dur = 'instant';
  if (act === 'manual' || e.mode === 'manual') out.mode = 'manual';
  else out.mode = CHOICE.has(tgt) ? 'select' : 'auto';
  return out;
}

/** 確定を止める問題点（要確認とは別の、明らかな矛盾） */
export function problems(e) {
  const p = [];
  if (e.mode === 'manual') return p;
  if (!ACT_TGT[e.act]?.includes(e.tgt)) p.push(`「${ACT[e.act]}」の対象に「${TGT[e.tgt]}」は使えません`);
  if (['damage', 'heal', 'draw'].includes(e.act) && !(e.n > 0)) p.push('数値を1以上にしてください');
  if (e.act === 'buff' && !e.a && !e.h) p.push('ATKかHPの補正値を入れてください');
  if (e.act === 'cost' && !e.n) p.push('コストの補正値を入れてください');
  if ((e.act === 'buff' || e.act === 'cost') && e.dur === 'instant') p.push('持続期間を選んでください');
  return p;
}

/** 効果を短い日本語で */
export function describe(e) {
  if (e.mode === 'manual' || e.act === 'manual') return `${TRG[e.trg]}：手動で処理（${e.raw || '効果文を参照'}）`;
  const t = TGT[e.tgt].replace(/（選ぶ）|（どちらでも・選ぶ）/, '');
  let body = '';
  switch (e.act) {
    case 'damage': body = `${t}に${e.n}ダメージ`; break;
    case 'heal': body = `${t}を${e.n}回復`; break;
    case 'draw': body = `${t === '自分（プレイヤー）' ? '自分' : '相手'}がカードを${e.n}枚引く`; break;
    case 'destroy': body = `${t}を破壊`; break;
    case 'bounce': body = `${t}を手札に戻す`; break;
    case 'graveToHand': body = `${t}を手札に戻す`; break;
    case 'buff': body = `${t}を${[e.a ? `ATK${e.a > 0 ? '+' : ''}${e.a}` : '', e.h ? `HP${e.h > 0 ? '+' : ''}${e.h}` : ''].filter(Boolean).join('・')}`; break;
    case 'cost': body = `自分のカードのコスト${e.n > 0 ? '+' : ''}${e.n}`; break;
  }
  const d = e.dur !== 'instant' ? `（${DUR[e.dur]}）` : '';
  return `${TRG[e.trg]}：${body}${d}${e.mode === 'select' ? '［対象を選ぶ］' : ''}`;
}

// ---------- テキストから整理案 ----------

export function normalizeText(s) {
  return String(s || '')
    .replace(/[\u2460-\u2473]/g, c => String(c.charCodeAt(0) - 0x245f))
    .replace(/[\u2776-\u277f]/g, c => String(c.charCodeAt(0) - 0x2775))
    .replace(/[０-９Ａ-Ｚａ-ｚ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/＋/g, '+').replace(/[－−‐–]/g, '-').replace(/：/g, ':').replace(/　/g, ' ')
    .replace(/\r/g, '');
}
/** OCR結果の掃除：日本語の文字間に入る空白を詰める */
export function cleanOcr(t) {
  return normalizeText(t)
    .replace(/([^\x00-\x7f])[ \t]+(?=[^\x00-\x7f])/g, '$1')
    .replace(/([^\x00-\x7f])[ \t]+(?=[0-9+\-])/g, '$1')
    .replace(/([0-9])[ \t]+(?=[^\x00-\x7f])/g, '$1')
    .replace(/[ \t]*:[ \t]*/g, ':')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n')
    // 文の途中で切れた行（助詞や読点で終わる行、数字で始まる行）をつなぐ
    .replace(/([にをはがのとでて、,])\n(?=\S)/g, '$1').replace(/\n(?=[0-9]+\s*(点|枚|ダメージ))/g, '')
    .trim();
}

const STRONG = /コイン|サイコロ|ランダム|見て|見る|公開|コントロール|かわりに|代わりに|好きな数|ごとに|枚数分|同じ数|選んで捨て/;
const WEAK = /もし|場合|できる|以下|以上|でなければ|のみ/;

function tgtOf(b) {
  if (/相手の虫(すべて|全て|全体|全員)|すべての相手の虫/.test(b)) return ['allOpp'];
  if (/自分の虫(すべて|全て|全体|全員)|すべての自分の虫/.test(b)) return ['allOwn'];
  if (/相手の虫\s*1\s*体|相手の虫を\s*1\s*体/.test(b)) return ['oppUnit'];
  if (/自分の(別の)?虫\s*1\s*体/.test(b)) return ['ownUnit'];
  if (/虫\s*1\s*体/.test(b)) return ['anyUnit'];
  if (/この(カード|虫)/.test(b)) return ['self'];
  if (/捨て札|墓地/.test(b)) return ['ownGrave'];
  if (/相手(プレイヤー|のライフ)/.test(b)) return ['oppPlayer'];
  if (/相手(に|は|を)/.test(b)) return ['oppPlayer', '「相手」がプレイヤーか虫か書かれていません'];
  if (/自分(のライフ|プレイヤー)|あなた/.test(b)) return ['selfPlayer'];
  return null;
}

function actOf(c) {
  let m;
  if ((m = c.match(/(\d+)\s*(点の)?ダメージ/))) return { act: 'damage', n: +m[1] };
  if (/ダメージ/.test(c)) return { act: 'damage', n: 0, miss: 'n' };
  if ((m = c.match(/(\d+)\s*(点)?回復/))) return { act: 'heal', n: +m[1] };
  if ((m = c.match(/(\d+)\s*枚\s*(を)?\s*(引|ドロー)/))) return { act: 'draw', n: +m[1] };
  if (/(引く|ドロー)/.test(c) && /カード/.test(c)) return { act: 'draw', n: 0, miss: 'n' };
  if (/(捨て札|墓地)/.test(c) && /手札に(戻|加え)/.test(c)) return { act: 'graveToHand' };
  if (/手札に戻/.test(c)) return { act: 'bounce' };
  if (/破壊(する|し)/.test(c)) return { act: 'destroy' };
  const sign = (v) => +v.replace(/\s/g, '');
  const a = c.match(/(ATK|攻撃力)\s*を?\s*([+-]\s*\d+)/), h = c.match(/(HP|体力)\s*を?\s*([+-]\s*\d+)/);
  const a2 = c.match(/(ATK|攻撃力)を\s*(\d+)\s*(上げ|増や|下げ|減ら)/), h2 = c.match(/(HP|体力)を\s*(\d+)\s*(上げ|増や|下げ|減ら)/);
  if (a || h || a2 || h2) {
    const av = a ? sign(a[2]) : a2 ? (/(下げ|減ら)/.test(a2[3]) ? -a2[2] : +a2[2]) : 0;
    const hv = h ? sign(h[2]) : h2 ? (/(下げ|減ら)/.test(h2[3]) ? -h2[2] : +h2[2]) : 0;
    return { act: 'buff', a: av, h: hv };
  }
  if (/コスト/.test(c)) {
    const cm = c.match(/コスト\s*([+-]\s*\d+)/) || c.match(/コストを?\s*(\d+)\s*(下げ|減ら|少なく|軽減|上げ|増や)/);
    if (cm) return { act: 'cost', n: cm[2] ? (/(下げ|減ら|少なく|軽減)/.test(cm[2]) ? -cm[1] : +cm[1]) : sign(cm[1]) };
  }
  return null;
}

function parseSentence(s, kind, prevTrg) {
  const noUntil = s.replace(/ターン終了時まで/g, '');
  let trg = null;
  if (/登場時|召喚時|場に出(た|る)(時|とき)/.test(noUntil)) trg = 'play';
  else if (/攻撃(時|する(時|とき)|した(時|とき))/.test(noUntil)) trg = 'attack';
  else if (/破壊(時|され(た|る)(時|とき))/.test(noUntil)) trg = 'destroyed';
  else if (/ターン(の)?(開始時|はじめ|始め)/.test(noUntil)) trg = 'turnStart';
  else if (/ターン(の)?(終了時|終わり)/.test(noUntil)) trg = 'turnEnd';
  else if (/使用時|使った(時|とき)/.test(noUntil)) trg = 'cast';
  const baseCheck = [], baseNotes = {};
  const trgInText = !!trg;
  if (!trg) {
    if (kind === 'spell') trg = 'cast';
    else if (prevTrg) { trg = prevTrg; baseCheck.push('trg'); baseNotes.trg = '発動条件が書かれていないため、直前の効果と同じにしました'; }
    else { trg = 'play'; baseCheck.push('trg'); baseNotes.trg = '発動条件が見つからないため「登場時」にしました'; }
  }
  const colon = s.indexOf(':');
  const body = colon >= 0 ? s.slice(colon + 1) : trgInText ? s.replace(/^.*?(時|とき)(?!まで)[、,]?/, '') : s;
  const clauses = body.split(/[、,]/).map(x => x.trim()).filter(Boolean);
  const found = [];
  let carryTgt = null;
  for (const c of clauses) {
    const t = tgtOf(c);
    if (t) carryTgt = t;
    const a = actOf(c);
    if (a) found.push({ ...a, t: t || carryTgt });
  }
  const strong = s.match(STRONG), weak = s.match(WEAK);
  if (!found.length) {
    return [{
      raw: s.replace(/:/g, '：'), trg, tgt: 'none', act: 'manual', n: 0, a: 0, h: 0, dur: 'instant', mode: 'manual',
      check: [...baseCheck, 'act'],
      notes: { ...baseNotes, act: strong ? `自動では扱えない要素（「${strong[0]}」）を含むため手動にしました` : '処理を読み取れなかったため手動にしました。読み取りミスがないか原文を確認してください' },
    }];
  }
  return found.map((f) => {
    const check = [...baseCheck], notes = { ...baseNotes };
    let tgt = f.t?.[0];
    if (f.t?.[1]) { check.push('tgt'); notes.tgt = f.t[1]; }
    if (f.act === 'draw' && !tgt) tgt = 'selfPlayer';
    if (f.act === 'cost') tgt = 'selfPlayer';
    if (f.act === 'graveToHand') tgt = 'ownGrave';
    if (!tgt || !ACT_TGT[f.act].includes(tgt)) {
      check.push('tgt'); notes.tgt = notes.tgt || '対象が読み取れませんでした';
      tgt = ACT_TGT[f.act][f.act === 'damage' || f.act === 'destroy' || f.act === 'bounce' ? 2 : 0];
    }
    let dur = 'instant';
    if (f.act === 'buff' || f.act === 'cost') {
      if (/ターン終了時まで|このターン/.test(s)) dur = 'eot';
      else if (/永続|ずっと|恒久|ゲーム中/.test(s)) dur = 'perm';
      else { dur = 'perm'; check.push('dur'); notes.dur = '持続期間が書かれていないため「永続」にしました'; }
    }
    if (f.miss === 'n') { check.push('n'); notes.n = '数値が読み取れませんでした'; }
    if ((f.n || 0) > 20 || Math.abs(f.a || 0) > 20 || Math.abs(f.h || 0) > 20) { check.push('n'); notes.n = '数値が大きすぎます（読み取りミスの可能性）'; }
    let mode = CHOICE.has(tgt) ? 'select' : 'auto';
    if (strong) { mode = 'manual'; check.push('mode'); notes.mode = `自動では扱えない要素（「${strong[0]}」）を含むため手動にしました`; }
    else if (weak) { check.push('mode'); notes.mode = `条件付きの可能性があります（「${weak[0]}」）。自動で処理してよいか確認してください`; }
    if (found.length > 1) { check.push('act'); notes.act = '1つの文に複数の処理があります。分け方が正しいか確認してください'; }
    return { raw: s.replace(/:/g, '：'), trg, tgt, act: f.act, n: f.n || 0, a: f.a || 0, h: f.h || 0, dur, mode, check: [...new Set(check)], notes };
  });
}

/** 効果文 → 整理案の配列。各案に check（要確認の項目）と notes（理由）がつく */
export function parseEffectText(text, kind = 'unit') {
  const src = normalizeText(text).replace(/[（(][^）)]*永続[^）)]*[）)]/g, m => m.replace(/[（()）]/g, ' '));
  const sentences = src.split(/[。\n]+/).map(s => s.trim()).filter(Boolean);
  const out = [];
  let prev = null;
  for (const s of sentences) {
    // 「コインを投げる。表なら〜」のように前の文の結果を受ける文は、前の手動効果にまとめる
    const last = out[out.length - 1];
    if (last && last.mode === 'manual' && /^(表|裏|そう|その|成功|失敗|当たり|外れ).{0,8}(なら|たら|場合|とき)/.test(s)) {
      last.raw += '。' + s.replace(/:/g, '：');
      continue;
    }
    const r = parseSentence(s, kind, prev);
    out.push(...r);
    prev = r[r.length - 1].trg;
  }
  return out;
}

// ---------- カード定義 ----------
export const ID_RE = /^[A-Z]{1,4}-[A-Z0-9]{3,10}$/;
export function sanitizeCard(d = {}) {
  const kind = d.kind === 'spell' ? 'spell' : 'unit';
  return {
    id: ID_RE.test(String(d.id)) ? String(d.id) : '',
    name: str(d.name, 40).trim() || '名前なし',
    kind,
    cost: clampInt(d.cost, 0, 20),
    atk: kind === 'unit' ? clampInt(d.atk, 0, 99) : 0,
    hp: kind === 'unit' ? clampInt(d.hp, 1, 99, 1) : 0,
    text: String(d.text ?? '').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, ' ').slice(0, 400),
    set: str(d.set, 30),
    rarity: str(d.rarity, 10),
    effects: (Array.isArray(d.effects) ? d.effects : []).slice(0, 6).map(sanitizeEffect),
  };
}
export const hasManual = (card) => (card.effects || []).some(e => e.mode === 'manual');
