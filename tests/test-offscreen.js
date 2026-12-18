#!/usr/bin/env node
/**
 * 用假 chrome API 跑 offscreen.js，验证配对握手：无令牌→unpaired；有配对码→连入→收到令牌→落库。
 * 不启动桥，纯本地逻辑测试。
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const WebSocket = require(path.join(__dirname, '..', 'server', 'node_modules', 'ws'));

const CODE = fs.readFileSync(path.join(__dirname, '..', 'extension', 'offscreen.js'), 'utf8');

let fails = 0;
const ok = (c, n, x) => { console.log(`${c ? '  PASS' : '  FAIL'}  ${n}${x ? '  ' + x : ''}`); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const store = { bridgeUrl: 'ws://127.0.0.1:8899/agent', bridgeToken: '', bridgePairCode: '' };
const seen = [];
const listeners = [];

const chrome = {
  runtime: {
    sendMessage: async (msg) => {
      if (msg.type === 'getConfig') {
        return { ok: true, config: { url: store.bridgeUrl, token: store.bridgeToken, pairCode: store.bridgePairCode } };
      }
      seen.push(msg);
      if (msg.type === 'status') return { ok: true };
      return { ok: true };
    },
    onMessage: { addListener: (fn) => listeners.push(fn) }
  }
};

const ctx = { chrome, WebSocket: WebSocket, console, setTimeout, clearTimeout, setInterval, Date, JSON, encodeURIComponent };
vm.createContext(ctx);
vm.runInContext(CODE, ctx, { filename: 'offscreen.js' });

(async () => {
  console.log('\n== offscreen 握手自测 ==\n');
  await sleep(200);
  const s1 = seen.filter((m) => m.type === 'status').pop();
  ok(s1 && s1.status.state === 'unpaired', '无令牌无配对码 → unpaired', s1 && s1.status.state);

  store.bridgePairCode = '123456';
  listeners.forEach((fn) => fn({ type: 'reconnect' }, null, () => {}));
  await sleep(400);
  const s2 = seen.filter((m) => m.type === 'status').pop();
  ok(s2 && ['connecting', 'error', 'offline'].includes(s2.status.state), '有配对码 → 发起连接', s2 && s2.status.state);

  // 桥不在跑，应该进入 offline 并重试，而不是崩
  await sleep(500);
  const states = seen.filter((m) => m.type === 'status').map((m) => m.status.state);
  ok(states.includes('error') || states.includes('offline'), '桥未启动时进入 error/offline', states.join('>'));

  // 假桥：验证 URL 里带的是 pair= 还是 token=
  const urls = [];
  const wss = new WebSocket.Server({ port: 8899, path: '/agent' });
  wss.on('connection', (ws, req) => {
    urls.push(req.url);
    if (req.url.includes('pair=')) {
      ws.send(JSON.stringify({ type: 'paired', token: 'tok_' + 'x'.repeat(30), device: { id: 'ab12', name: 'Edge · Windows' } }));
      ws.on('message', (raw) => {
        const m = JSON.parse(raw.toString());
        if (m.id != null) ws.send(JSON.stringify({ id: m.id, ok: true, result: { echo: m.cmd } }));
      });
    }
  });
  await sleep(200);
  listeners.forEach((fn) => fn({ type: 'reconnect' }, null, () => {}));
  await sleep(900);

  ok(urls.some((u) => u.includes('pair=123456')), '首次用配对码连入', urls[0] || '(无)');
  const paired = seen.find((m) => m.type === 'paired');
  ok(paired && paired.token.startsWith('tok_'), '收到令牌并上报给 sw 落库', paired && paired.token.slice(0, 8) + '…');
  ok(paired && paired.device && paired.device.name === 'Edge · Windows', '设备信息一并上报');

  // 模拟 sw 把令牌写回 storage，再重连应改用 token=
  store.bridgeToken = paired.token;
  store.bridgePairCode = '';
  listeners.forEach((fn) => fn({ type: 'reconnect' }, null, () => {}));
  await sleep(700);
  ok(urls.some((u) => u.includes('token=tok_')), '拿到令牌后改用 token= 连入', urls[urls.length - 1]);

  const online = seen.filter((m) => m.type === 'status' && m.status.state === 'online').length;
  ok(online >= 2, '两次连接都进入 online', `online=${online}`);

  wss.close();
  console.log(`\n${fails ? `✗ ${fails} 项失败` : '✓ 全部通过'}\n`);
  process.exit(fails ? 1 : 0);
})();
