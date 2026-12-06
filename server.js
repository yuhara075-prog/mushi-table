// 対戦卓サーバー：静的ファイル配信・対戦API・リアルタイム配信（SSE）・OCR
// 起動: npm start（PORT で番号を変更、既定 8787）
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createMatch, submitDeck, act, viewFor, canSeeCard, pump, GameError } from './lib/engine.js';
import { decide } from './lib/cpu.js';
import { sanitizeCard, cleanOcr } from './public/shared/effects.js';
import { sanitizeRules, normalizeList } from './public/shared/deck.js';
import { SAMPLE_MAP, CPU_DECKS } from './public/shared/sample-cards.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUB = path.join(ROOT, 'public');
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const PORT = Number(process.env.PORT || 8787);
fs.mkdirSync(DATA, { recursive: true });
const STORE = path.join(DATA, 'matches.json');

// ---- 対戦の保存（再起動しても続きから） ----
const matches = new Map();
try {
  for (const m of JSON.parse(fs.readFileSync(STORE, 'utf8'))) matches.set(m.id, m);
  console.log(`保存済みの対戦 ${matches.size} 件を読み込みました`);
} catch { /* 初回 */ }
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const cutoff = Date.now() - 3 * 24 * 3600e3;
    for (const [id, m] of matches) if (m.created < cutoff) matches.delete(id);
    const list = [...matches.values()].map(m => ({ ...m, seats: Object.fromEntries(Object.entries(m.seats).map(([k, s]) => [k, s && { ...s, online: false }])) }));
    fs.writeFile(STORE + '.tmp', JSON.stringify(list), (e) => { if (!e) fs.rename(STORE + '.tmp', STORE, () => {}); });
  }, 400);
}

// ---- リアルタイム配信 ----
const streams = new Map(); // matchId -> Set<{res, seat}>
function broadcast(m) {
  const set = streams.get(m.id);
  if (set) for (const c of set) c.res.write(`data: ${JSON.stringify(viewFor(m, c.seat))}\n\n`);
  save();
  scheduleCpu(m);
}
function setOnline(m) {
  const set = streams.get(m.id) || new Set();
  for (const s of ['A', 'B']) if (m.seats[s] && !m.seats[s].cpu) m.seats[s].online = [...set].some(c => c.seat === s);
}
setInterval(() => { for (const set of streams.values()) for (const c of set) c.res.write(': ping\n\n'); }, 20000);

// ---- CPU ----
const cpuTimers = new Map();
function scheduleCpu(m) {
  if (m.mode !== 'cpu' || m.status !== 'playing' || cpuTimers.has(m.id)) return;
  const v = viewFor(m, 'B');
  const a = decide(v, m.cpuLevel);
  if (!a) return;
  cpuTimers.set(m.id, setTimeout(() => {
    cpuTimers.delete(m.id);
    const v2 = viewFor(m, 'B');
    const a2 = decide(v2, m.cpuLevel);
    if (!a2) return;
    try { act(m, 'B', a2); }
    catch (e) {
      // 想定外で失敗したら、ターン終了か効果スキップで必ず先へ進める
      try { act(m, 'B', v2.pending ? { type: v2.pending.kind === 'target' ? 'skip' : 'mDone' } : { type: v2.phase === 'resource' ? 'skipResource' : 'endTurn' }); } catch { /* 進められない */ }
    }
    broadcast(m);
  }, Number(process.env.CPU_DELAY ?? 700)));
}

// ---- 補助 ----
const token = () => crypto.randomBytes(18).toString('base64url');
const newId = () => crypto.randomBytes(6).toString('base64url').replace(/[-_]/g, 'x');
function send(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function body(req, limit = 4e6) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (c) => { n += c.length; if (n > limit) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
const json = async (req) => { const b = await body(req); try { return JSON.parse(b.toString('utf8') || '{}'); } catch { return {}; } };
function seatOf(m, t) { for (const s of ['A', 'B']) if (t && m.seats[s]?.token === t) return s; return null; }
const cleanName = (n, d) => String(n || '').replace(/[\u0000-\u001f\u007f{}]/g, '').trim().slice(0, 16) || d;

// ---- OCR（日本語。初回だけ数秒かかる） ----
let ocrWorker = null;
async function ocr(buf) {
  if (!ocrWorker) {
    const { createWorker } = await import('tesseract.js');
    const langPath = path.join(ROOT, 'node_modules/@tesseract.js-data/jpn/4.0.0');
    ocrWorker = createWorker('jpn', 1, { langPath, cacheMethod: 'none', gzip: true });
  }
  const w = await ocrWorker;
  const { data } = await w.recognize(buf);
  return { raw: data.text, text: cleanOcr(data.text), confidence: Math.round(data.confidence) };
}

// ---- API ----
async function api(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean); // api, match, id, verb, ...
  if (req.method === 'POST' && url.pathname === '/api/ocr') {
    if (!/^image\/(png|jpeg|webp|gif|bmp)/.test(req.headers['content-type'] || '')) return send(res, 400, { error: '画像ファイル（PNG・JPEG・WebP）を送ってください' });
    const buf = await body(req, 8e6);
    try { return send(res, 200, await ocr(buf)); } catch (e) { console.error(e); return send(res, 500, { error: 'OCRに失敗しました：' + e.message }); }
  }
  if (req.method === 'POST' && url.pathname === '/api/match') {
    const b = await json(req);
    const mode = b.mode === 'cpu' ? 'cpu' : 'friend';
    const level = b.cpuLevel === 'easy' ? 'easy' : 'normal';
    const m = createMatch({ id: newId(), mode, rules: sanitizeRules(b.rules), seed: crypto.randomInt(2 ** 31), cpuLevel: level });
    m.images = {};
    m.aids = { A: [], B: [] };
    const t = token();
    m.seats.A = { token: t, name: cleanName(b.name, 'プレイヤー1'), ready: false, online: false };
    if (mode === 'cpu') {
      m.seats.B = { token: null, name: level === 'easy' ? 'CPU（やさしい）' : 'CPU（ふつう）', ready: false, cpu: true, online: true };
      const d = CPU_DECKS[level];
      for (const [id] of d.list) m.cards[id] = SAMPLE_MAP[id];
      m.seats.B.deck = { name: d.name, list: normalizeList(d.list) };
      m.seats.B.ready = true; // CPUのデッキは同梱の自動処理専用デッキ
    }
    matches.set(m.id, m); save();
    return send(res, 200, { id: m.id, seat: 'A', token: t });
  }
  if (parts[0] !== 'api' || parts[1] !== 'match' || !parts[2]) return send(res, 404, { error: 'not found' });
  const m = matches.get(parts[2]);
  if (!m) return send(res, 404, { error: 'この対戦は見つかりません（期限切れか、URLが違います）' });
  const verb = parts[3];

  if (verb === 'join' && req.method === 'POST') {
    const b = await json(req);
    let seat = seatOf(m, b.token);
    if (seat) { if (b.name) m.seats[seat].name = cleanName(b.name, m.seats[seat].name); return send(res, 200, { seat, token: b.token, rejoined: true }); }
    if (m.mode === 'friend' && !m.seats.B) {
      const t = token();
      m.seats.B = { token: t, name: cleanName(b.name, 'プレイヤー2'), ready: false, online: false };
      m.version++; broadcast(m);
      return send(res, 200, { seat: 'B', token: t });
    }
    return send(res, 403, { error: 'この対戦はすでに2人そろっています。この端末で参加した席がある場合は、同じブラウザで開いてください' });
  }
  if (verb === 'events' && req.method === 'GET') {
    const seat = seatOf(m, url.searchParams.get('t'));
    if (!seat) return send(res, 403, { error: '席の情報が見つかりません' });
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 1500\n\n');
    const c = { res, seat };
    if (!streams.has(m.id)) streams.set(m.id, new Set());
    streams.get(m.id).add(c);
    setOnline(m); broadcast(m);
    req.on('close', () => { streams.get(m.id)?.delete(c); setOnline(m); broadcast(m); });
    return;
  }
  if (verb === 'img' && req.method === 'GET') {
    const seat = seatOf(m, url.searchParams.get('t'));
    const cid = parts[4];
    const img = m.images?.[cid];
    if (!seat || !img || !canSeeCard(m, seat, cid)) return send(res, 404, { error: 'not found' });
    const mt = img.slice(5, img.indexOf(';'));
    res.writeHead(200, { 'content-type': mt, 'cache-control': 'private, max-age=3600' });
    return res.end(Buffer.from(img.slice(img.indexOf(',') + 1), 'base64'));
  }
  if (verb === 'deck' && req.method === 'POST') {
    const b = await json(req);
    const seat = seatOf(m, b.token);
    if (!seat) return send(res, 403, { error: '席の情報が見つかりません' });
    const list = normalizeList(b.deck?.list);
    const defs = {};
    for (const raw of Array.isArray(b.defs) ? b.defs.slice(0, 200) : []) {
      const c = sanitizeCard(raw);
      if (c.id && list.some(([id]) => id === c.id)) defs[c.id] = SAMPLE_MAP[c.id] || c;
    }
    for (const [id] of list) if (SAMPLE_MAP[id]) defs[id] = SAMPLE_MAP[id];
    try { submitDeck(m, seat, { name: String(b.deck?.name || ''), list }, defs); }
    catch (e) { return send(res, 400, { error: e.message }); }
    for (const [cid, img] of Object.entries(b.images || {})) {
      if (defs[cid] && !SAMPLE_MAP[cid] && typeof img === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(img) && img.length < 600e3) m.images[cid] = img;
    }
    m.version++; broadcast(m);
    return send(res, 200, { ok: true });
  }
  if (verb === 'act' && req.method === 'POST') {
    const b = await json(req);
    const seat = seatOf(m, b.token);
    if (!seat) return send(res, 403, { error: '席の情報が見つかりません' });
    const aid = String(b.aid || '').slice(0, 64);
    const seen = m.aids[seat].find(x => x.aid === aid);
    if (aid && seen) return send(res, 200, { ...seen.r, duplicate: true }); // 二重タップ・再送は1回だけ処理
    if (b.v != null && b.v !== m.version) return send(res, 409, { error: '画面の情報が古かったため、この操作は行いませんでした。最新の盤面を確認して、もう一度操作してください', version: m.version });
    let r;
    try { act(m, seat, b.a || {}); r = { ok: true, version: m.version }; }
    catch (e) {
      if (!(e instanceof GameError)) console.error(e);
      r = { ok: false, error: e instanceof GameError ? e.message : 'サーバーで問題が起きました' };
    }
    if (aid) { m.aids[seat].push({ aid, r }); if (m.aids[seat].length > 200) m.aids[seat].shift(); }
    broadcast(m);
    return send(res, r.ok ? 200 : 400, r);
  }
  return send(res, 404, { error: 'not found' });
}

// ---- 静的ファイル ----
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/' || p.startsWith('/m/')) p = '/index.html';
  const file = path.join(PUB, path.normalize(p));
  if (!file.startsWith(PUB)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }); return res.end('見つかりません'); }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) return await api(req, res, url);
    serveStatic(req, res, url);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, 500, { error: 'サーバーで問題が起きました' });
  }
});
// 再起動後、CPUの番で止まっている対戦を動かす
for (const m of matches.values()) { if (m.status === 'playing') pump(m); scheduleCpu(m); }
server.listen(PORT, '0.0.0.0', () => {
  console.log(`対戦卓を起動しました： http://localhost:${PORT}`);
  console.log('同じWi-Fiのスマホからは http://<このPCのIPアドレス>:' + PORT + ' で開けます');
});
