# 友達戦のE2E確認（2つのブラウザセッション・iPhone幅）
#   1) 2セッションで友達戦を開始し、片方を再読み込みしても同じ席に戻れる
#   2) カードを選択して攻撃し、未対応効果を手動処理して対戦を再開できる
# 使い方: サーバーを起動してから  python3 scripts/e2e_friend.py [URL]
import asyncio, sys, json, os
from playwright.async_api import async_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8787'
SHOTS = os.environ.get('SHOTS', '/tmp/shots')
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
IPHONE = dict(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True,
              user_agent='Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1')
os.makedirs(SHOTS, exist_ok=True)

def log(*a): print(*a, flush=True)
async def view(pg): return await pg.evaluate('window.__battle && window.__battle.v')

async def click_text(pg, text):
    btn = pg.locator('.modal .acts button', has_text=text).first
    await btn.wait_for(timeout=4000); await btn.click()

async def wait_update(pg, ver):
    try: await pg.wait_for_function('(v) => window.__battle && window.__battle.v.version !== v && !document.querySelector(".modal-back")', arg=ver, timeout=4000)
    except Exception: pass

async def step(pg, who, prefer_manual, flags):
    """自分の番・自分の処理待ちなら、画面のボタンを押して1つ進める。進めたら True"""
    v = await view(pg)
    if not v or v['status'] != 'playing': return False
    r = await _step(pg, who, prefer_manual, flags, v)
    if r: await wait_update(pg, v['version'])
    return r

async def _step(pg, who, prefer_manual, flags, v):
    pd = v.get('pending')
    if pd and pd['mine']:
        if pd['kind'] == 'target':
            if any(k.startswith('G:') for k in pd['cands']):
                await pg.click('[data-grave-pick]'); await pg.locator('.modal [name=gp]').first.check(); await click_text(pg, 'これにする')
            else:
                k = pd['cands'][0]
                if k.startswith('P:'): await pg.click(f'.life[data-k="{k}"]')
                else: await pg.click(f'.bc.pick[data-k="{k}"]')
            return True
        # 手動処理：ダメージを相手ライフに1、追加ドロー1、の2操作をしてから処理完了
        flags['manual_seen'] = flags.get('manual_seen', 0) + 1
        await pg.locator('[data-testid=manual-panel]').wait_for()
        peer = flags.get('peers', {}).get(who)
        if peer and not flags.get('wait_text'):
            await peer.wait_for_selector('[data-testid=manual-banner]')
            flags['wait_text'] = (await peer.locator('[data-testid=manual-banner]').inner_text()).replace('\n', ' ')
            await peer.screenshot(path=f'{SHOTS}/friend-peer-waiting.png')
        await pg.screenshot(path=f'{SHOTS}/friend-{who}-manual-panel.png')
        opp = 'B' if v['me'] == 'A' else 'A'
        await pg.click('[data-tool=damage]'); await pg.click(f'[data-mpkey="P:{opp}"]')
        await pg.click('[data-mpn=n][data-d="1"]')  # 2ダメージ
        prev = await pg.locator('.mp .preview').inner_text(); log(f'   [{who}] 手動処理の確認表示:', prev)
        await pg.click('[data-mp=apply]'); await pg.wait_for_timeout(250)
        await pg.click('[data-tool=draw]'); await pg.click('[data-mp=apply]'); await pg.wait_for_timeout(250)
        await pg.click('[data-mp=done]'); await pg.wait_for_timeout(300)
        flags['manual_done'] = flags.get('manual_done', 0) + 1
        return True
    if pd or not v['myTurn']: return False
    if v['phase'] == 'resource':
        hand = v['you']['hand']
        if not hand: await pg.click('[data-skipres]'); return True
        # 手動効果のカードは手元に残し、最も重いカードを資源へ
        cards = v['cards']
        cand = sorted(hand, key=lambda h: (cards[h['c']]['id'] in ('TS-016', 'TS-018', 'TS-107'), -h['cost']))
        await pg.click(f'[data-k="H:{cand[0]["i"]}"]'); await click_text(pg, '資源にセット'); return True
    if v['phase'] == 'main':
        play = v['legal']['play']
        if play:
            manual = [i for i in play if v['cards'][next(h['c'] for h in v['you']['hand'] if h['i'] == i)]['id'] in ('TS-016', 'TS-018', 'TS-107')]
            iid = (manual or play)[0] if prefer_manual else play[0]
            await pg.click(f'[data-k="H:{iid}"]'); await click_text(pg, '出す'); return True
        if v['legal']['attackers']:
            a = v['legal']['attackers'][0]
            await pg.click(f'.bc.can[data-k="U:{a}"]'); await click_text(pg, '攻撃する')
            await pg.wait_for_timeout(150)
            if not flags.get('attack_shot'):
                await pg.screenshot(path=f'{SHOTS}/friend-{who}-attack-select.png'); flags['attack_shot'] = 1
            opp = 'B' if v['me'] == 'A' else 'A'
            tgt = v['opp']['board'][0]['i'] if v['opp']['board'] else None
            if tgt: await pg.click(f'.bc.pick[data-k="U:{tgt}"]')
            else: await pg.click(f'.life.pick[data-k="P:{opp}"]')
            flags['attacks'] = flags.get('attacks', 0) + 1
            return True
        await pg.click('[data-end]'); return True
    return False

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        A = await br.new_context(**IPHONE); B = await br.new_context(**IPHONE)
        await A.add_init_script("localStorage.setItem('mt.name', JSON.stringify('ユウ'))")
        await B.add_init_script("localStorage.setItem('mt.name', JSON.stringify('ともだち'))")
        pa = await A.new_page(); pb = await B.new_page()
        errs = []
        for n, pg in (('A', pa), ('B', pb)):
            pg.on('pageerror', lambda e, n=n: errs.append(f'{n}: {e}'))
        await pa.goto(URL); await pa.click('#mk-friend')
        link = (await pa.locator('#lb-link').inner_text()).strip()
        log('招待リンク:', link)
        await pb.goto(link); await pb.wait_for_selector('#lb-deck')
        await pa.select_option('#lb-deck', 'sample-manual'); await pa.click('#lb-ready')
        await pb.select_option('#lb-deck', 'sample-basic'); await pb.click('#lb-ready')
        await pa.wait_for_selector('#battle:not([hidden]) .bar'); await pb.wait_for_selector('#battle:not([hidden]) .bar')
        va, vb = await view(pa), await view(pb)
        log('1) 対戦開始: Aの席=', va['me'], ' Bの席=', vb['me'], ' 先攻=', va['active'])
        await pa.screenshot(path=f'{SHOTS}/friend-A-start.png'); await pb.screenshot(path=f'{SHOTS}/friend-B-start.png')
        # 再読み込みして同じ席に戻れるか
        await pb.reload(); await pb.wait_for_selector('#battle:not([hidden]) .bar')
        vb2 = await view(pb)
        assert vb2['me'] == vb['me'] and vb2['you']['hand'] == vb['you']['hand'], '再読み込み後に席が変わった'
        log('   再読み込み後も同じ席:', vb2['me'], '（手札も同じ', len(vb2['you']['hand']), '枚）')
        assert isinstance(vb2['opp']['hand'], int) and all(set(r) == {'used'} for r in vb2['opp']['res']), '相手の非公開情報が送られている'
        # 二重タップ：同じ操作IDを2回送っても1回だけ
        flags = {'peers': {'A': pb, 'B': pa}}
        manual_wait_seen = False
        for i in range(400):
            moved = await step(pa, 'A', True, flags) or await step(pb, 'B', False, flags)
            vA = await view(pa); vB = await view(pb)
            if flags.get('wait_text') and not manual_wait_seen:
                log('   相手側の表示:', flags['wait_text'][:140])
                assert 'ユウの操作待ち' in flags['wait_text']; manual_wait_seen = True
            if vA['status'] == 'over': break
            if flags.get('manual_done') and flags.get('attacks', 0) >= 2 and vA['turn'] >= (flags.setdefault('resume_turn', vA['turn'] + 2)):
                break
            if not moved: await pa.wait_for_timeout(120)
        vA = await view(pa)
        log('2) 攻撃回数:', flags.get('attacks', 0), ' 手動処理:', flags.get('manual_done', 0), '回  ターン', vA['turn'], vA['status'])
        assert flags.get('attacks', 0) >= 1 and flags.get('manual_done', 0) >= 1 and manual_wait_seen
        logB = [l['text'] for l in (await view(pb))['log']]
        man = [t for t in logB if '［手動］' in t]
        log('   相手側ログの手動操作:', man[:4])
        assert man, '手動操作が相手のログにない'
        await pa.screenshot(path=f'{SHOTS}/friend-A-resumed.png'); await pb.screenshot(path=f'{SHOTS}/friend-B-resumed.png')
        # 二重送信の確認（同じ操作IDを2回）
        r = await pa.evaluate("""async () => { const c = window.__battle.c; const aid = 'dup-' + Date.now(); const body = (v) => JSON.stringify({ token: c.token, aid, v, a: { type: 'endTurn' } });
            const v = window.__battle.v.version; const r1 = await fetch(`/api/match/${c.id}/act`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body(v) }).then(r => r.json());
            const r2 = await fetch(`/api/match/${c.id}/act`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body(v) }).then(r => r.json());
            return [r1, r2]; }""")
        log('   同じ操作IDの2回送信:', json.dumps(r, ensure_ascii=False)[:200])
        assert r[1].get('duplicate'), '二重送信が弾かれていない'
        log('ページのエラー:', errs or 'なし')
        await br.close()
asyncio.run(main())
