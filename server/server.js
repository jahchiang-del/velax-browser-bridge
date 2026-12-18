#!/usr/bin/env node
/**
 * Velax Browser Bridge — 本地桥 v0.2.0
 *
 * 授权模型：6 位配对码 → 换一张长期设备令牌。
 *
 *   1. 启动后终端打印配对码，浏览器打开 http://127.0.0.1:8787/ 也能看到（大字号、倒计时）
 *   2. 扩展弹窗输入这 6 位数字 → 扩展用 ?pair=123456 连入
 *   3. 桥校验通过，签发 32 字节设备令牌 → 扩展存本地，之后一律用 ?token=… 连入
 *   4. 配对码一次性、10 分钟过期、错 5 次即作废；撤销在控制台点一下
 *
 *   调用方 → POST http://127.0.0.1:8787/cmd {"cmd":"page.text","params":{"selector":"h1"}}
 *          → GET  http://127.0.0.1:8787/health
 *
 * 只监听回环地址。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.BRIDGE_PORT || 8787);
const HOST = '127.0.0.1';
const CMD_TIMEOUT = Number(process.env.BRIDGE_TIMEOUT || 60000);
const CODE_TTL_MS = Number(process.env.BRIDGE_CODE_TTL || 10 * 60 * 1000);
const MAX_ATTEMPTS = Number(process.env.BRIDGE_MAX_ATTEMPTS || 5);
const LOCK_MS = 60 * 1000;
const MASTER_TOKEN = process.env.BRIDGE_TOKEN || '';

const HOME = process.env.BRIDGE_HOME || path.join(os.homedir(), '.velax-bridge');
const DB_FILE = path.join(HOME, 'devices.json');
const CONSOLE_FILE = path.join(__dirname, 'console.html');

/* ---------------- 配对码提示窗 ---------------- */

let pairWinOpenedAt = 0;

/** 弹出一个无地址栏的小窗口，把配对码直接显示给用户（不依赖控制台页面） */
function openPairWindow(force) {
  const now = Date.now();
  if (!force && now - pairWinOpenedAt < 15000) return;
  pairWinOpenedAt = now;
  const cands = [
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  const exe = cands.find((p) => { try { return fs.existsSync(p); } catch { return false; } });
  if (!exe) return;
  // 用独立的临时 profile 启动，才能保证 --window-size 生效（复用现有实例时尺寸会被忽略）
  const pairProfile = path.join(require('os').tmpdir(), 'velax-pair-window');
  try {
    spawn(exe, [
      `--app=http://${HOST}:${PORT}/pair`,
      '--window-size=340,300',
      '--window-position=120,120',
      `--user-data-dir=${pairProfile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-extensions',
      '--disable-sync'
    ], {
      detached: true,
      stdio: 'ignore'
    }).unref();
  } catch { /* 弹窗失败不影响配对流程 */ }
}

const PAIR_PAGE = `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>Velax 配对码</title>
<style>
  html,body{margin:0;height:100%;overflow:hidden;background:#0b1020;color:#e6edf7;
    font-family:"Segoe UI","Microsoft YaHei",system-ui,sans-serif;user-select:none}
  .wrap{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;padding:8px;box-sizing:border-box}
  .brand{font-size:12px;letter-spacing:.16em;color:#8b9ab4;text-transform:uppercase;font-weight:700}
  .code{font-family:Consolas,ui-monospace,monospace;font-size:78px;font-weight:700;letter-spacing:.03em;line-height:1;
    color:#8ab4ff;text-shadow:0 0 28px rgba(88,140,255,.45)}
  .ttl{font-size:17px;color:#b6c2d6;font-weight:600}
  .hint{font-size:14px;line-height:1.5;color:#93a3bd;text-align:center;max-width:290px}
  .hint b{color:#e2eaf7;font-weight:700}
  .cp{margin-top:3px;background:#1b2537;color:#dbe6f7;border:1px solid #2f3f5c;border-radius:8px;
    padding:8px 18px;font-size:15px;font-weight:700;cursor:pointer}
  .cp:hover{background:#22304a}
  .ok{font-size:34px;font-weight:700;color:#5bd39a}
  .hidden{display:none}
</style></head><body><div class="wrap">
  <div class="brand">Velax Browser Bridge</div>
  <div class="code" id="code">--- --</div>
  <div class="ttl" id="ttl">—</div>
  <button class="cp" id="cp">复制这 5 位码</button>
  <div class="hint" id="hint">再点右上角 <b>Velax 图标</b> → <b>「填入」</b> → <b>「配对并激活」</b></div>
  <div class="ok hidden" id="ok">✓ 配对成功</div>
</div>
<script>
  const $ = (id) => document.getElementById(id);
  const pad = (n) => String(n).padStart(2, '0');
  const split = (c) => String(c).slice(0, 3) + ' ' + String(c).slice(3);
  let done = false, cur = '';
  $('cp').addEventListener('click', async () => {
    if (!cur) return;
    try {
      await navigator.clipboard.writeText(cur);
      $('cp').textContent = '已复制 ✓';
      setTimeout(() => { $('cp').textContent = '复制这 5 位码'; }, 1600);
    } catch (e) {
      $('cp').textContent = '请手动抄写';
    }
  });
  async function tick() {
    try {
      const s = await (await fetch('/api/state', { cache: 'no-store' })).json();
      const p = s.pairing || {};
      const ms = Number(p.expiresIn || 0) * 1000;
      if (p.code && ms > 0) {
        cur = String(p.code);
        $('code').classList.remove('hidden');
        $('ttl').classList.remove('hidden');
        $('hint').classList.remove('hidden');
        $('cp').classList.remove('hidden');
        $('ok').classList.add('hidden');
        $('code').textContent = split(cur);
        $('ttl').textContent = pad(Math.floor(ms / 60000)) + ':' + pad(Math.floor((ms % 60000) / 1000)) + ' 后失效';
        return;
      }
      if (s.devices && s.devices.length) {
        if (!done) {
          done = true;
          cur = '';
          $('code').classList.add('hidden');
          $('ttl').classList.add('hidden');
          $('hint').classList.add('hidden');
          $('cp').classList.add('hidden');
          $('ok').classList.remove('hidden');
          setTimeout(() => { try { window.close(); } catch (e) {} }, 1600);
        }
        return;
      }
      cur = '';
      $('cp').classList.add('hidden');
      $('code').textContent = '--- --';
      $('ttl').textContent = '配对码已失效，需要新码就在对话里跟 AI 说一声';
    } catch (e) {
      $('ttl').textContent = '本地桥未响应';
    }
  }
  tick();
  setInterval(tick, 1000);
</script></body></html>`;

/* ---------------- 设备库 ---------------- */

let devices = loadDevices();

function loadDevices() {
  try {
    const j = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
    if (Array.isArray(j.devices)) return j.devices.filter((d) => d && d.id && d.hash);
  } catch { /* 首次运行 */ }
  return [];
}

let saveTimer = null;
function saveDevices() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.mkdirSync(HOME, { recursive: true });
      fs.writeFileSync(DB_FILE, JSON.stringify({ version: 1, devices }, null, 2), { mode: 0o600 });
    } catch (e) {
      console.log('[警告] 无法写入设备库：' + e.message);
    }
  }, 50);
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

function safeEqual(a, b) {
  const ba = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function nameFromUA(ua) {
  let browser = 'Browser';
  if (/Edg\//.test(ua)) browser = 'Edge';
  else if (/Chrome\//.test(ua)) browser = 'Chrome';
  else if (/Firefox\//.test(ua)) browser = 'Firefox';
  let osn = 'Unknown';
  if (/Windows NT/.test(ua)) osn = 'Windows';
  else if (/Mac OS X/.test(ua)) osn = 'macOS';
  else if (/Linux/.test(ua)) osn = 'Linux';
  return `${browser} · ${osn}`;
}

/* ---------------- 配对码 ---------------- */

const pairing = { code: '', expires: 0, attempts: 0, lockedUntil: 0 };

function rollCode(reason) {
  pairing.code = String(crypto.randomInt(10000, 100000));
  pairing.expires = Date.now() + CODE_TTL_MS;
  pairing.attempts = 0;
  if (reason) console.log('[配对] ' + reason);
  console.log('');
  console.log('  配对码：' + pairing.code.split('').join(' '));
  console.log('  有效期：10 分钟 · 只能用一次');
  console.log('  在扩展弹窗里输入这 5 位数字即可激活。');
  console.log('');
  return pairing.code;
}

function pairingView() {
  const now = Date.now();
  return {
    code: pairing.code,
    expiresIn: Math.max(0, Math.round((pairing.expires - now) / 1000)),
    attemptsLeft: Math.max(0, MAX_ATTEMPTS - pairing.attempts),
    lockedUntil: pairing.lockedUntil > now ? pairing.lockedUntil : 0
  };
}

/** 返回 { ok, reason, message } */
function verifyCode(input) {
  const now = Date.now();
  if (now < pairing.lockedUntil) {
    return { ok: false, reason: 'locked', message: `尝试次数过多，${Math.ceil((pairing.lockedUntil - now) / 1000)} 秒后再试` };
  }
  if (!pairing.code || now > pairing.expires) {
    rollCode('配对码已过期，已生成新的');
    return { ok: false, reason: 'expired', message: '配对码已过期，请在控制台查看新的配对码' };
  }
  if (!/^\d{5}$/.test(String(input || ''))) {
    return { ok: false, reason: 'malformed', message: '配对码必须是 5 位数字' };
  }
  if (!safeEqual(input, pairing.code)) {
    pairing.attempts += 1;
    if (pairing.attempts >= MAX_ATTEMPTS) {
      pairing.lockedUntil = now + LOCK_MS;
      pairing.code = '';
      pairing.expires = 0;
      console.log('[配对] 连续错误达到上限，配对码作废，60 秒后重新生成');
      setTimeout(() => { if (!pairing.code) rollCode('已生成新的配对码'); }, LOCK_MS);
      return { ok: false, reason: 'locked', message: '错误次数过多，配对码已作废，60 秒后重新生成' };
    }
    return { ok: false, reason: 'wrong', message: `配对码不正确，还可以试 ${MAX_ATTEMPTS - pairing.attempts} 次` };
  }
  return { ok: true };
}

/* ---------------- 设备令牌 ---------------- */

function issueDevice(ua) {
  const token = crypto.randomBytes(24).toString('base64url'); // 32 chars
  const dev = {
    id: crypto.randomBytes(4).toString('hex'),
    hash: sha256(token),
    name: nameFromUA(ua),
    ua: String(ua).slice(0, 220),
    pairedAt: Date.now(),
    lastSeen: Date.now()
  };
  devices.push(dev);
  saveDevices();
  pairing.code = '';
  pairing.expires = 0;
  pairing.attempts = 0;
  console.log(`[配对成功] ${dev.name} · 设备 ${dev.id}`);
  return { token, dev };
}

function findDeviceByToken(token) {
  const h = sha256(token);
  return devices.find((d) => safeEqual(d.hash, h)) || null;
}

/* ---------------- WebSocket（扩展侧） ---------------- */

let agent = null;
const agentDevice = { id: null };
const pending = new Map();
let seq = 0;
const connections = new Map(); // deviceId -> ws

const server = http.createServer(handleHttp);
const wss = new WebSocketServer({ server, path: '/agent' });

/**
 * 来源守卫：浏览器里的网页可以主动连 ws://127.0.0.1，必须挡掉。
 * 只放行扩展自身（chrome-extension://）、本机控制台，以及没有 Origin 的非浏览器客户端。
 */
function originAllowed(origin) {
  if (!origin) return true;
  if (/^chrome-extension:\/\//i.test(origin)) return true;
  if (/^moz-extension:\/\//i.test(origin)) return true;
  if (new RegExp(`^https?://(127\\.0\\.0\\.1|localhost|\\[::1\\]):${PORT}$`, 'i').test(origin)) return true;
  return false;
}

wss.on('connection', (ws, req) => {
  if (!originAllowed(req.headers.origin)) {
    ws.close(4006, 'origin not allowed');
    console.log(`[拒绝] 来源不被允许：${req.headers.origin}`);
    return;
  }
  const url = new URL(req.url, `http://${HOST}:${PORT}`);
  const ua = req.headers['user-agent'] || '';
  const token = url.searchParams.get('token');
  const code = url.searchParams.get('pair');

  let device = null;

  if (token) {
    if (MASTER_TOKEN && safeEqual(token, MASTER_TOKEN)) {
      device = { id: 'master', name: 'Master token' };
    } else {
      device = findDeviceByToken(token);
    }
    if (!device) {
      ws.close(4001, 'bad token');
      console.log('[拒绝] 令牌无效的连入');
      return;
    }
  } else if (code) {
    const v = verifyCode(code);
    if (!v.ok) {
      ws.close(v.reason === 'expired' ? 4003 : v.reason === 'locked' ? 4004 : 4002, v.reason);
      console.log('[拒绝] 配对失败：' + v.message);
      return;
    }
    const issued = issueDevice(ua);
    device = issued.dev;
    ws.send(JSON.stringify({ type: 'paired', token: issued.token, device: { id: device.id, name: device.name } }));
  } else {
    ws.close(4001, 'missing credential');
    return;
  }

  agent = ws;
  agentDevice.id = device.id;
  connections.set(device.id, ws);
  device.lastSeen = Date.now();
  saveDevices();
  console.log(`[在线] ${device.name}（设备 ${device.id}）已连入`);

  ws.on('message', (raw) => {
    let msg;
    try { msg = JSON.parse(raw.toString()); } catch { return; }
    if (msg.type === 'hello') {
      console.log(`[握手] ${msg.name} v${msg.version}`);
      return;
    }
    if (msg.type === 'ping') { try { ws.send(JSON.stringify({ type: 'pong' })); } catch {} return; }
    if (msg.id != null) {
      const p = pending.get(msg.id);
      if (p) {
        pending.delete(msg.id);
        clearTimeout(p.timer);
        msg.ok ? p.resolve(msg.result) : p.reject(new Error(msg.error || '执行失败'));
      }
    }
  });

  ws.on('close', () => {
    if (agent === ws) {
      agent = null;
      agentDevice.id = null;
      console.log('[离线] 扩展断开');
    }
    if (connections.get(device.id) === ws) connections.delete(device.id);
    for (const [, p] of pending) {
      clearTimeout(p.timer);
      p.reject(new Error('扩展已断开'));
    }
    pending.clear();
  });
});

/* ---------------- HTTP ---------------- */

function readBody(req) {
  return new Promise((resolve) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
      if (raw.length > 5 * 1024 * 1024) req.destroy();
    });
    req.on('end', () => resolve(raw));
  });
}

async function handleHttp(req, res) {
  const send = (code, obj) => {
    const body = typeof obj === 'string' ? obj : JSON.stringify(obj);
    res.writeHead(code, {
      'content-type': typeof obj === 'string' ? 'text/html; charset=utf-8' : 'application/json; charset=utf-8',
      'content-length': Buffer.byteLength(body),
      'cache-control': 'no-store',
      // 扩展弹窗要读 /api/state 显示配对码倒计时
      'access-control-allow-origin': req.headers.origin || '*',
      'access-control-allow-methods': 'GET,POST,OPTIONS',
      'access-control-allow-headers': 'content-type'
    });
    res.end(body);
  };

  // 同上：网页里的 fetch 打不到这里的任何接口
  if (req.method !== 'OPTIONS' && !originAllowed(req.headers.origin)) {
    return send(403, { ok: false, error: 'origin not allowed' });
  }

  const url = req.url.split('?')[0];

  if (req.method === 'OPTIONS') return send(204, '');

  if (req.method === 'GET' && (url === '/' || url === '/index.html')) {
    let html = '';
    try { html = fs.readFileSync(CONSOLE_FILE, 'utf8'); } catch { html = '<h1>console.html 缺失</h1>'; }
    return send(200, html);
  }

  if (req.method === 'GET' && url === '/pair') {
    return send(200, PAIR_PAGE);
  }

  if (req.method === 'GET' && url === '/api/state') {
    return send(200, {
      ok: true,
      online: !!agent,
      current: agentDevice.id,
      pairing: pairingView(),
      devices: devices.map((d) => ({ id: d.id, name: d.name, pairedAt: d.pairedAt, lastSeen: d.lastSeen })),
      port: PORT
    });
  }

  if (req.method === 'POST' && url === '/api/code') {
    const now = Date.now();
    if (now < pairing.lockedUntil) {
      return send(429, { ok: false, error: '刚有过多错误尝试，请稍后再生成', retryAfter: Math.ceil((pairing.lockedUntil - now) / 1000) });
    }
    rollCode('控制台请求重新生成');
    openPairWindow(true);
    return send(200, { ok: true, pairing: pairingView() });
  }

  if (req.method === 'POST' && url === '/api/revoke') {
    const raw = await readBody(req);
    let body = {};
    try { body = JSON.parse(raw || '{}'); } catch { return send(400, { ok: false, error: 'JSON 解析失败' }); }
    if (!body.id) return send(400, { ok: false, error: '缺少 id' });
    const before = devices.length;
    devices = devices.filter((d) => d.id !== body.id);
    if (devices.length === before) return send(404, { ok: false, error: '没有这个设备' });
    const ws = connections.get(body.id);
    if (ws) { try { ws.close(4005, 'revoked'); } catch {} connections.delete(body.id); }
    saveDevices();
    console.log(`[撤销] 设备 ${body.id} 的授权已删除`);
    return send(200, { ok: true, removed: body.id });
  }

  if (req.method === 'GET' && url.startsWith('/health')) {
    return send(200, { ok: true, online: !!agent, pending: pending.size, port: PORT, devices: devices.length });
  }

  if (req.method === 'POST' && url.startsWith('/cmd')) {
    const raw = await readBody(req);
    let body;
    try { body = JSON.parse(raw || '{}'); } catch { return send(400, { ok: false, error: 'JSON 解析失败' }); }
    if (!body.cmd) return send(400, { ok: false, error: '缺少 cmd' });
    if (!agent) {
      // 扩展的 service worker 会睡：先等它自己连回来，别急着打扰用户
      const deadline = Date.now() + 8000;
      while (!agent && Date.now() < deadline) await new Promise((r) => setTimeout(r, 200));
    }
    if (!agent) {
      // 真的没连上：这一刻把配对码弹给用户看
      const now = Date.now();
      if (!pairing.code || now > pairing.expires) rollCode('接到指令，生成配对码');
      openPairWindow();
      return send(503, {
        ok: false,
        error: '扩展未连接：已弹出配对码。请点浏览器右上角 Velax 图标，把 5 位码填进弹窗并点「配对并激活」',
        pairing: pairingView()
      });
    }
    try {
      const result = await call(body.cmd, body.params || {}, body.timeout || CMD_TIMEOUT);
      return send(200, { ok: true, result });
    } catch (e) {
      return send(200, { ok: false, error: String((e && e.message) || e) });
    }
  }

  send(404, { ok: false, error: 'not found' });
}

function call(cmd, params, timeout) {
  if (!agent) return Promise.reject(new Error('扩展未连接'));
  const id = `c${++seq}`;
  const payload = JSON.stringify({ id, cmd, params });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error(`超时 ${timeout}ms：${cmd}`));
    }, timeout);
    pending.set(id, { resolve, reject, timer });
    try {
      agent.send(payload);
    } catch (e) {
      pending.delete(id);
      clearTimeout(timer);
      reject(e);
    }
  });
}

/* ---------------- 启动 ---------------- */

server.listen(PORT, HOST, () => {
  console.log('Velax Browser Bridge 已启动');
  console.log(`  配对控制台：http://${HOST}:${PORT}/`);
  console.log(`  调用接口：  POST http://${HOST}:${PORT}/cmd`);
  console.log(`  健康检查：  GET  http://${HOST}:${PORT}/health`);
  console.log(`  设备库：    ${DB_FILE}`);
  if (MASTER_TOKEN) console.log('  （已启用 BRIDGE_TOKEN 固定令牌，可跳过配对）');
  if (devices.length) console.log(`  已授权设备：${devices.length} 台`);
  rollCode();
  console.log('等待扩展输入配对码…（未连接时不自动弹窗，收到指令或点“重新连接”时才弹）');
});


