# カード登録（貼り付け・OCR）→ デッキ → デッキコード（別セッションで復元）→ CPU戦（決着まで）のE2E確認
# 使い方: サーバーを起動してから  python3 scripts/e2e_cards_cpu.py [URL]
import asyncio, sys, json, os
from playwright.async_api import async_playwright

URL = sys.argv[1] if len(sys.argv) > 1 else 'http://localhost:8787'
SHOTS = os.environ.get('SHOTS', '/tmp/shots')
CHROME = os.environ.get('CHROME', '/usr/bin/google-chrome')
HERE = os.path.dirname(os.path.abspath(__file__))
IPHONE = dict(viewport={'width': 390, 'height': 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
os.makedirs(SHOTS, exist_ok=True)
def log(*a): print(*a, flush=True)
async def ls(pg, k): return await pg.evaluate(f"JSON.parse(localStorage.getItem('{k}') || 'null')")

async def ok_all(pg):
    while await pg.locator('[data-ok]').count():
        await pg.locator('[data-ok]').first.click(); await pg.wait_for_timeout(80)

async def paste_card(pg):
    await pg.click('[data-tab=cards]'); await pg.click('#c-new')
    await pg.fill('#e-paste', '登場時：相手に3ダメージを与える。'); await pg.click('#e-parse')
    await pg.fill('#e-name', '検証バチ'); await pg.fill('#e-cost', '1'); await pg.fill('#e-atk', '1'); await pg.fill('#e-hp', '1'); await pg.fill('#e-set', '検証弾')
    note = await pg.locator('.chkline').first.inner_text()
    log('   貼り付けの整理案（要確認）:', note.replace('\n', ' '))
    assert await pg.locator('#e-save').is_disabled(), '要確認があるのに確定できてしまう'
    await pg.screenshot(path=f'{SHOTS}/card-paste-proposal.png', full_page=True)
    # 人が修正：ダメージ 3 → 4、対象「相手プレイヤー」はこのままでOK
    await pg.fill('[data-ef="0"] [data-k=n]', '4'); await pg.dispatch_event('[data-ef="0"] [data-k=n]', 'change')
    await ok_all(pg)
    await pg.click('#e-save'); await pg.wait_for_timeout(200)
    c = [x for x in await ls(pg, 'mt.cards') if x['name'] == '検証バチ'][0]
    log('   確定した設定:', json.dumps(c['effects'][0], ensure_ascii=False))
    assert c['effects'][0]['n'] == 4 and c['effects'][0]['tgt'] == 'oppPlayer'
    return c['id']

async def ocr_card(pg):
    await pg.click('[data-tab=cards]'); await pg.click('#c-new'); await pg.click('[data-method=ocr]')
    await pg.check('#e-rights'); await pg.set_input_files('#e-file', os.path.join(HERE, 'fixtures/test-card-ocr.png'))
    await pg.click('#e-ocr')
    await pg.wait_for_selector('[data-ef]', timeout=120000)
    text = await pg.input_value('#e-text')
    log('   OCRで読み取った原文:', text.replace('\n', ' / '))
    await pg.screenshot(path=f'{SHOTS}/card-ocr-proposal.png', full_page=True)
    assert '2ダメージ' in text
    # 人が修正：名前・数値を入れ、効果ではない行（名前・ATKの行）を削除し、ダメージを 2 → 3 に直す
    await pg.fill('#e-name', 'オサムシ'); await pg.fill('#e-cost', '2'); await pg.fill('#e-atk', '2'); await pg.fill('#e-hp', '2'); await pg.fill('#e-set', '検証弾')
    for _ in range(5):
        rows = pg.locator('[data-ef]')
        n = await rows.count(); removed = False
        for i in range(n):
            if await rows.nth(i).locator('[data-k=act]').input_value() == 'manual':
                await rows.nth(i).locator('[data-del]').click(); removed = True; break
        if not removed: break
    assert await pg.locator('[data-ef]').count() == 1
    await pg.fill('[data-ef="0"] [data-k=n]', '3'); await pg.dispatch_event('[data-ef="0"] [data-k=n]', 'change')
    await ok_all(pg)
    await pg.click('#e-save'); await pg.wait_for_timeout(200)
    c = [x for x in await ls(pg, 'mt.cards') if x['name'] == 'オサムシ'][0]
    log('   確定した設定:', json.dumps(c['effects'][0], ensure_ascii=False))
    assert c['effects'][0]['n'] == 3 and c['effects'][0]['tgt'] == 'oppUnit' and c['effects'][0]['mode'] == 'select'
    img = await pg.evaluate("""() => new Promise(r => { const q = indexedDB.open('mushi-table', 1); q.onsuccess = () => { const g = q.result.transaction('img').objectStore('img').get(%s); g.onsuccess = () => r(!!g.result); }; })""" % json.dumps(c['id']))
    assert img, 'カード画像が保存されていない'
    return c['id']

async def build_deck(pg, ids):
    await pg.click('[data-tab=decks]'); await pg.click('#d-new')
    for cid, n in ids:
        for _ in range(n): await pg.click(f'#d-pool [data-inc="{cid}"]')
    await pg.fill('#d-name', '検証デッキ'); await pg.click('#d-save'); await pg.wait_for_timeout(200)
    await pg.click('#d-code'); code = await pg.input_value('[data-testid=deck-code]')
    await pg.locator('.modal .acts button', has_text='閉じる').click()
    return code

async def wait_update(pg, ver):
    try: await pg.wait_for_function('(v) => window.__battle && window.__battle.v.version !== v && !document.querySelector(".modal-back")', arg=ver, timeout=4000)
    except Exception: pass

async def step(pg, prefer, flags):
    v = await pg.evaluate('window.__battle && window.__battle.v')
    if not v or v['status'] != 'playing': return False
    r = await _step(pg, prefer, flags, v)
    if r: await wait_update(pg, v['version'])
    return r

async def _step(pg, prefer, flags, v):
    pd = v.get('pending')
    if pd and pd['mine']:
        if pd['kind'] == 'target':
            k = pd['cands'][0]
            if k.startswith('G:'): await pg.click('[data-grave-pick]'); await pg.locator('.modal [name=gp]').first.check(); await pg.locator('.modal .acts button', has_text='これにする').click()
            elif k.startswith('P:'): await pg.click(f'.life[data-k="{k}"]')
            else:
                if not flags.get('pick_shot'): await pg.screenshot(path=f'{SHOTS}/cpu-target-pick.png'); flags['pick_shot'] = 1
                await pg.click(f'.bc.pick[data-k="{k}"]')
            return True
        await pg.click('[data-mp=done]'); return True
    if pd or not v['myTurn']: return False
    hand = v['you']['hand']; cards = v['cards']
    if v['phase'] == 'resource':
        if not hand: await pg.click('[data-skipres]'); return True
        h = sorted(hand, key=lambda h: (cards[h['c']]['id'] in prefer, -h['cost']))[0]
        await pg.click(f'[data-k="H:{h["i"]}"]'); await pg.locator('.modal .acts button', has_text='資源にセット').click(); return True
    play = v['legal']['play']
    if play:
        pid = lambda i: cards[next(h['c'] for h in hand if h['i'] == i)]['id']
        pri = [i for i in play if pid(i) in prefer and (pid(i) != prefer[1] or v['opp']['board'])]
        iid = (pri or play)[0]
        await pg.click(f'[data-k="H:{iid}"]'); await pg.locator('.modal .acts button', has_text='出す').click(); return True
    if v['legal']['attackers']:
        a = v['legal']['attackers'][0]; opp = 'B' if v['me'] == 'A' else 'A'
        await pg.click(f'.bc.can[data-k="U:{a}"]'); await pg.locator('.modal .acts button', has_text='攻撃する').click()
        weak = [u for u in v['opp']['board'] if u['hp'] <= next(x for x in v['you']['board'] if x['i'] == a)['atk']]
        if weak: await pg.click(f'.bc.pick[data-k="U:{weak[0]["i"]}"]')
        else: await pg.click(f'.life.pick[data-k="P:{opp}"]')
        return True
    await pg.click('[data-end]'); return True

async def main():
    async with async_playwright() as p:
        br = await p.chromium.launch(executable_path=CHROME, args=['--no-sandbox'])
        X = await br.new_context(**IPHONE)
        await X.add_init_script("if(!localStorage.getItem('mt.name')) localStorage.setItem('mt.name', JSON.stringify('ユウ'))")
        px = await X.new_page(); errs = []
        px.on('pageerror', lambda e: errs.append(str(e)))
        await px.goto(URL)
        log('4a) テキスト貼り付けで登録')
        bachi = await paste_card(px)
        log('4b) OCRで登録')
        osamushi = await ocr_card(px)
        ids = [(bachi, 3), (osamushi, 3)] + [(f'TS-00{i}', 2) for i in (1, 2, 3, 5, 6)] + [('TS-101', 2), ('TS-102', 2)]
        code = await build_deck(px, ids)
        log('3) デッキコード:', code[:48] + '…')
        await px.click('[data-tab=cards]'); await px.click('#c-exp'); await px.click('#x-make')
        defs = await px.input_value('#x-out'); await px.locator('.modal .acts button', has_text='閉じる').click()
        listX = (await ls(px, 'mt.draft'))['list']

        # 別のブラウザセッション（保存領域を共有しない新しいプロファイル）で復元
        Y = await br.new_context(**IPHONE); py = await Y.new_page()
        py.on('pageerror', lambda e: errs.append('Y: ' + str(e)))
        await py.goto(URL); await py.click('[data-tab=decks]'); await py.click('#d-restore')
        await py.fill('#rs-code', code); await py.click('#rs-check')
        prev = await py.locator('#rs-prev').inner_text()
        assert '未登録カード' in prev
        log('   別セッション：自作カードが未登録と表示 →', [l for l in prev.split('\n') if '未登録' in l][:2])
        await py.screenshot(path=f'{SHOTS}/restore-missing.png', full_page=True)
        await py.click('#rs-imp'); await py.locator('#i-text').last.fill(defs); await py.locator('#i-check').last.click()
        solved = await py.locator('#i-prev').last.inner_text(); log('   定義インポート:', solved.split('\n')[-1])
        await py.locator('.modal .acts button', has_text='インポートする').click(); await py.wait_for_timeout(200)
        prev2 = await py.locator('#rs-prev').inner_text()
        assert '未登録' not in prev2 and '今のルールで対戦に使えます' in prev2, prev2
        await py.screenshot(path=f'{SHOTS}/restore-ok.png', full_page=True)
        await py.locator('.modal .acts button', has_text='編集画面に読み込む').click(); await py.wait_for_timeout(200)
        listY = (await ls(py, 'mt.draft'))['list']
        assert listX == listY, (listX, listY)
        log('   復元した構築が一致:', len(listY), '種類', sum(n for _, n in listY), '枚')
        # 上書き防止の確認：同じ名前で保存しようとすると確認が出る
        await py.click('#d-save'); await py.wait_for_timeout(100)
        await py.fill('#d-name', '検証デッキ'); await py.click('#d-save')
        t = await py.locator('.modal h2').last.inner_text(); log('   同名保存時の確認:', t)
        await py.locator('.modal .acts button', has_text='やめる').last.click()

        # CPU戦（ふつう）を決着まで。自作カードの確定内容が対戦に反映されるか
        log('5) CPU戦（ふつう）')
        await px.click('[data-tab=play]')
        deck_id = [d for d in await ls(px, 'mt.decks') if d['name'] == '検証デッキ'][0]['id']
        await px.select_option('#cpu-deck', deck_id); await px.click('#mk-cpu')
        await px.wait_for_selector('#battle:not([hidden]) .bar', timeout=10000)
        flags = {}; seen = {}
        for i in range(1500):
            v = await px.evaluate('window.__battle.v')
            for l in v['log']: seen[l['i']] = l['text']
            if v['status'] == 'over': break
            if not await step(px, [bachi, osamushi], flags): await px.wait_for_timeout(100)
        v = await px.evaluate('window.__battle.v')
        for l in v['log']: seen[l['i']] = l['text']
        logs = list(seen.values())
        hit4 = [t for t in logs if '4ダメージ（《検証バチ》）' in t]; hit3 = [t for t in logs if '3ダメージ（《オサムシ》）' in t]
        log('   決着:', v['status'], '勝者', v['winner'], 'ターン', v['turn'])
        log('   検証バチの効果:', hit4[:1], ' オサムシの効果:', hit3[:1])
        await px.screenshot(path=f'{SHOTS}/cpu-over.png')
        assert v['status'] == 'over'
        assert hit4, '検証バチの効果（4ダメージ）がログにない'
        log('ページのエラー:', errs or 'なし')
        await br.close()
asyncio.run(main())
