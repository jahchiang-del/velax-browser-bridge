#!/usr/bin/env node
/**
 * 真浏览器端到端：把扩展加载进 Edge（独立 profile），用 CDP 往扩展 SW 里写入配对码，
 * 验证「配对 → 桥认为在线 → /cmd 打到真实标签页」。
 *
 *   node test-cdp-e2e.js <pairCode> [cdpPort] [bridgePort]
 */
const path = require('path');
const WebSocket = require(path.join(__dirname, '..', 'server', 'node_modules', 'ws'));

const CODE = process.argv[2];
const CDP = Number(process.argv[3] || 9222);
const BRIDGE = Number(process.argv[4] || 8787);
const BASE = `http://127.0.0.1:${BRIDGE}`;

let fails = 0;
const ok = (c, n, x) => { console.log(`${c ? '  PASS' : '  FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function targets() {
  const r = await fetch(`http://127.0.0.1:${CDP}/json/list`);
  return r.json();
}

function cdpEval(wsUrl, expression) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { perMessageDeflate: false });
    let id = 0;
    const send = (method, params) => ws.send(JSON.stringify({ id: ++id, method, params }));
    ws.on('open', () => {
      send('Runtime.enable');
      send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    });
    ws.on('message', (raw) => {
      const m = JSON.parse(raw.toString());
      if (m.id === 2 || (m.result && m.result.result)) {
        const res = m.result && m.result.result;
        ws.close();
        res && res.subtype === 'error' ? reject(new Error(res.description)) : resolve(res && res.value);
      }
    });
    ws.on('error', reject);
    setTimeout(() => { try { ws.close(); } catch {} reject(new Error('CDP 超时')); }, 15000);
  });
}

(async () => {
  console.log('\n== 真浏览器端到端（Edge + 扩展 + 本地桥）==\n');
  if (!CODE) { console.error('用法: node test-cdp-e2e.js <6位码>'); process.exit(2); }

  // 1) 找到扩展的 service worker（用 background_page 标题 "bridge" 定位它的扩展 ID）
  let sw = null;
  for (let i = 0; i < 20 && !sw; i++) {
    const list = await targets();
    const bg = list.find((t) => /^bridge$/i.test(t.title || '') && /^chrome-extension:\/\//.test(t.url));
    const extId = bg && bg.url.split('/')[2];
    sw = list.find((t) => t.type === 'service_worker' && /\/sw\.js$/.test(t.url) && (!extId || t.url.includes(extId)))
      || list.find((t) => t.type === 'service_worker' && /\/sw\.js$/.test(t.url) && /velax/i.test(t.url));
    if (!sw) await sleep(500);
  }
  ok(!!sw, '扩展已加载（发现 service worker）', sw && sw.url.replace(/\/[^/]+$/, '/sw.js'));
  if (!sw) { console.log(`\n✗ 扩展没加载起来\n`); process.exit(1); }

  // 2) 从 SW 里写入配对码并触发重连（等价于用户在弹窗里输入）
  const expr = `(async () => {
    await chrome.storage.local.set({ bridgeUrl: 'ws://127.0.0.1:${BRIDGE}/agent', bridgePairCode: '${CODE}' });
    await chrome.runtime.sendMessage({ type: 'reconnect' }).catch(() => null);
    return 'ok';
  })()`;
  const r1 = await cdpEval(sw.webSocketDebuggerUrl, expr);
  ok(r1 === 'ok', '已把配对码写进扩展并触发连接', String(r1));

  // 3) 等桥认为在线
  let online = false, devs = 0;
  for (let i = 0; i < 20; i++) {
    const s = await fetch(BASE + '/api/state').then((r) => r.json());
    online = !!s.online; devs = (s.devices || []).length;
    if (online) break;
    await sleep(500);
  }
  ok(online, '6 位码配对成功，桥认为扩展在线');
  ok(devs >= 1, '设备库写入授权设备', devs + ' 台');

  // 4) 令牌是否已落到扩展 storage
  const tok = await cdpEval(sw.webSocketDebuggerUrl,
    `chrome.storage.local.get(['bridgeToken']).then(o => (o.bridgeToken || '').slice(0, 8) + '|' + (o.bridgeToken || '').length)`);
  ok(/\|3\d/.test(String(tok)) || String(tok).length > 10, '扩展已保存设备令牌', String(tok));

  // 5) 真实指令：列标签页
  const r = await fetch(BASE + '/cmd', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cmd: 'tabs.list', params: {} })
  }).then((x) => x.json());
  ok(r.ok === true && Array.isArray(r.result) && r.result.length >= 1, '/cmd tabs.list 收到真实标签页',
    r.ok ? `${r.result.length} 个标签页 · 首个：${(r.result[0].url || '').slice(0, 48)}` : r.error);

  // 6) 打开一个新页面并读它的 DOM 文本
  await fetch(BASE + '/cmd', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cmd: 'tabs.new', params: { url: BASE + '/', active: true } })
  }).then((x) => x.json());
  await sleep(900);
  const t = await fetch(BASE + '/cmd', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cmd: 'page.text', params: { selector: 'h1' } })
  }).then((x) => x.json());
  ok(t.ok && t.result && /配对控制台/.test(t.result.text || ''), 'page.text 读到注入后的页面内容', (t.result && t.result.text) || t.error);

  console.log(`\n${fails ? `✗ ${fails} 项失败` : '✓ 全部通过'}\n`);
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error('异常：', e.message); process.exit(2); });
