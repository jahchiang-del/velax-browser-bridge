#!/usr/bin/env node
/**
 * 配对流程端到端自测（不需要真浏览器：用 ws 客户端扮演扩展）
 *   node test-pair.js [port]
 * 前置：BRIDGE_HOME 指向临时目录，且桥已启动。
 */
const WebSocket = require('ws');

const PORT = Number(process.argv[2] || 8799);
const BASE = `http://127.0.0.1:${PORT}`;
let fails = 0;

const ok = (cond, name, extra) => {
  console.log(`${cond ? '  PASS' : '  FAIL'}  ${name}${extra ? '  ' + extra : ''}`);
  if (!cond) fails += 1;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function state() {
  return fetch(BASE + '/api/state').then((r) => r.json());
}

function connect(query, opts) {
  const ws = new WebSocket(`ws://127.0.0.1:${PORT}/agent?${query}`, opts);
  const box = { ws, closed: null, messages: [] };
  ws.on('message', (raw) => {
    let m;
    try { m = JSON.parse(raw.toString()); } catch { return; }
    box.messages.push(m);
    // 扮演扩展：收到指令就回执
    if (m.id != null) ws.send(JSON.stringify({ id: m.id, ok: true, result: { echo: m.cmd, params: m.params } }));
  });
  ws.on('close', (code, reason) => { box.closed = { code, reason: String(reason) }; });
  ws.on('error', () => {});
  return box;
}

const wait = (fn, ms = 3000) =>
  new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => {
      const v = fn();
      if (v) return resolve(v);
      if (Date.now() - t0 > ms) return resolve(null);
      setTimeout(tick, 50);
    };
    tick();
  });

(async () => {
  console.log(`\n== 配对自测 @ ${BASE} ==\n`);

  const s0 = await state();
  ok(s0.ok === true, '/api/state 可用');
  ok(/^\d{6}$/.test(s0.pairing.code), '启动即生成 6 位配对码', s0.pairing.code);
  ok(s0.online === false, '初始状态未连接');

  // 0) 网页来源必须被挡（防止任意站点从浏览器里接管 127.0.0.1）
  const web = connect('pair=' + s0.pairing.code, { headers: { origin: 'https://evil.example' } });
  const webClose = await wait(() => web.closed);
  ok(webClose && webClose.code === 4006, '网页来源的 WS 被拒（4006）', JSON.stringify(webClose));
  const webHttp = await fetch(BASE + '/api/state', { headers: { origin: 'https://evil.example' } });
  ok(webHttp.status === 403, '网页来源的 HTTP 被拒（403）', 'status=' + webHttp.status);
  const s0b = await state();
  ok(s0b.pairing.attemptsLeft === s0.pairing.attemptsLeft, '被拒来源不消耗配对尝试次数');

  // 1) 错误配对码必须被拒
  const bad = connect('pair=000000');  const badClose = await wait(() => bad.closed);
  ok(badClose && badClose.code === 4002, '错误配对码被拒（4002）', JSON.stringify(badClose));
  const s1 = await state();
  ok(s1.pairing.attemptsLeft === s0.pairing.attemptsLeft - 1, '错误次数被计数', `剩 ${s1.pairing.attemptsLeft} 次`);

  // 2) 正确配对码换取令牌
  const good = connect('pair=' + s0.pairing.code);
  const pairedMsg = await wait(() => good.messages.find((m) => m.type === 'paired'));
  ok(pairedMsg && typeof pairedMsg.token === 'string' && pairedMsg.token.length >= 30, '正确配对码换到设备令牌', pairedMsg && pairedMsg.token.slice(0, 6) + '…');
  ok(pairedMsg && pairedMsg.device && /·/.test(pairedMsg.device.name || ''), '回传设备名', pairedMsg && pairedMsg.device.name);

  const s2 = await state();
  ok(s2.online === true, '桥认为扩展在线');
  ok(s2.devices.length === 1, '设备库写入 1 台');
  ok(!s2.pairing.code, '配对码用后立即作废');

  // 3) /cmd 回路
  const r1 = await fetch(BASE + '/cmd', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cmd: 'diag', params: { a: 1 } })
  }).then((r) => r.json());
  ok(r1.ok === true && r1.result.echo === 'diag', '/cmd 指令走通扩展回路', JSON.stringify(r1.result));

  // 4) 用令牌重连（模拟浏览器重启）
  good.ws.close();
  await wait(() => (good.closed ? true : null));
  const re = connect('token=' + pairedMsg.token);
  await wait(() => (re.ws.readyState === 1 ? true : null));
  const s3 = await state();
  ok(s3.online === true, '旧令牌可重连');

  // 5) 无效令牌必须被拒
  const badTok = connect('token=deadbeefdeadbeefdeadbeefdeadbeef');
  const bt = await wait(() => badTok.closed);
  ok(bt && bt.code === 4001, '无效令牌被拒（4001）', JSON.stringify(bt));

  // 6) 撤销
  const rev = await fetch(BASE + '/api/revoke', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ id: pairedMsg.device.id })
  }).then((r) => r.json());
  ok(rev.ok === true, '控制台撤销设备');
  const revoked = await wait(() => re.closed);
  ok(revoked && revoked.code === 4005, '被撤销的连接收到 4005');
  await sleep(120);
  const r2 = await fetch(BASE + '/cmd', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cmd: 'tabs.list' })
  });
  ok(r2.status === 503, '撤销后 /cmd 拒绝执行（503）');

  // 7) 重新生成配对码
  const g = await fetch(BASE + '/api/code', { method: 'POST' }).then((r) => r.json());
  ok(g.ok === true && /^\d{6}$/.test(g.pairing.code), '控制台可重新生成配对码', g.pairing.code);
  ok(g.pairing.code !== s0.pairing.code, '新码与旧码不同');

  console.log(`\n${fails ? `✗ ${fails} 项失败` : '✓ 全部通过'}\n`);
  process.exit(fails ? 1 : 0);
})().catch((e) => {
  console.error('测试异常：', e);
  process.exit(2);
});
