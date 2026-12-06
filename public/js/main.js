import { $, $$, LS, rules, toast, nav } from './util.js';
import { DEFAULT_RULES, sanitizeRules } from '../shared/deck.js';
import { renderPlay, openMatch } from './play.js';
import { renderDecks } from './decks.js';
import { renderCards } from './cards.js';

const views = { play: renderPlay, decks: renderDecks, cards: renderCards, settings: renderSettings };
let current = 'play';

export function go(tab, opts) {
  current = tab;
  $$('.tabs button').forEach(b => b.setAttribute('aria-current', b.dataset.tab === tab ? 'page' : 'false'));
  if (location.pathname.startsWith('/m/')) history.pushState(null, '', '/');
  const v = $('#view');
  v.innerHTML = '';
  v.onclick = null;
  views[tab](v, opts);
  window.scrollTo(0, 0);
}

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-tab]');
  if (t) { e.preventDefault(); go(t.dataset.tab); }
  const n = e.target.closest('[data-nav]');
  if (n) { e.preventDefault(); go(n.dataset.nav); }
});
window.addEventListener('popstate', route);

function route() {
  const m = location.pathname.match(/^\/m\/([A-Za-z0-9]+)/);
  if (m) openMatch(m[1]);
  else go(current);
}

function renderSettings(v) {
  const r = rules();
  v.innerHTML = `
  <h1>設定</h1>
  <div class="panel">
    <h2 style="margin-top:0">対戦ルール</h2>
    <p class="sub">デッキ編集の検証と、あなたが作る対戦のルールに使います。相手の部屋に参加したときは、その部屋のルールで検証します。</p>
    <div class="filters" style="grid-template-columns:repeat(auto-fit,minmax(140px,1fr))">
      ${[['deckMin', 'デッキの最小枚数'], ['deckMax', 'デッキの最大枚数'], ['sameName', '同名カードの上限'], ['life', '初期ライフ'], ['hand', '初期手札'], ['boardMax', '場に出せる虫の数']]
        .map(([k, l]) => `<label class="f">${l}<input type="number" inputmode="numeric" id="r-${k}" value="${r[k]}"></label>`).join('')}
    </div>
    <div class="row"><button class="btn primary" id="r-save">保存</button><button class="btn" id="r-reset">初期値に戻す</button></div>
  </div>
  <div class="panel">
    <h2 style="margin-top:0">このツールについて</h2>
    <p class="sub">友達と遊ぶための非公式の対戦卓です。カード画像や効果文は、利用する権限のある素材をご自身で取り込んでください。同梱のカードは動作確認用のオリジナルのテストカードです。</p>
  </div>`;
  $('#r-save', v).onclick = () => {
    const nr = sanitizeRules(Object.fromEntries(Object.keys(DEFAULT_RULES).map(k => [k, $('#r-' + k, v).value])));
    LS.set('mt.rules', nr); toast('ルールを保存しました'); renderSettings(v);
  };
  $('#r-reset', v).onclick = () => { LS.set('mt.rules', DEFAULT_RULES); renderSettings(v); toast('初期値に戻しました'); };
}

nav.go = go;
route();
