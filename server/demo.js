#!/usr/bin/env node
/**
 * 命令行调用示例：
 *   node demo.js health
 *   node demo.js tabs.list
 *   node demo.js nav.go '{"url":"https://velax.space"}'
 *   node demo.js page.text '{"selector":"h1"}'
 *   node demo.js page.click '{"x":940,"y":120}'
 *   node demo.js page.type '{"selector":"#q","text":"豆包","submit":true}'
 *   node demo.js shot.tab
 *   node demo.js keys.press '{"combo":"ctrl+l"}'
 */
const PORT = process.env.BRIDGE_PORT || 8787;
const BASE = `http://127.0.0.1:${PORT}`;

async function main() {
  const [cmd, paramsRaw] = process.argv.slice(2);
  if (!cmd || cmd === 'health') {
    const r = await fetch(`${BASE}/health`).then((x) => x.json());
    console.log(JSON.stringify(r, null, 2));
    return;
  }
  const params = paramsRaw ? JSON.parse(paramsRaw) : {};
  const res = await fetch(`${BASE}/cmd`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ cmd, params })
  }).then((x) => x.json());

  if (res.ok && res.result && res.result.dataUrl) {
    const b64 = res.result.dataUrl.split(',')[1];
    const out = `shot-${Date.now()}.png`;
    require('fs').writeFileSync(out, Buffer.from(b64, 'base64'));
    console.log(`截图已保存：${out}`);
    return;
  }
  console.log(JSON.stringify(res, null, 2));
}

main().catch((e) => {
  console.error('调用失败：', e.message);
  process.exit(1);
});
