#!/usr/bin/env node
/**
 * Velax Browser Bridge · MCP 服务器（零依赖）
 *
 * 任何支持 MCP 的 AI 客户端（Claude Desktop / Cursor / Cline / Continue / 自研 Agent）
 * 把本文件配成 stdio 服务器后，即可操作本机 Edge/Chrome 浏览器。
 *
 * 它本身不做浏览器操作，只把 MCP 工具调用转发到本机桥
 *   POST http://127.0.0.1:8787/cmd
 * 由浏览器扩展执行，再原样把结果返回。
 *
 * 环境变量：
 *   VELAX_BRIDGE_URL   默认 http://127.0.0.1:8787
 *   VELAX_BRIDGE_PORT  只给端口时用这个（默认 8787）
 */

const http = require('http');
const { URL } = require('url');

const BRIDGE = (() => {
  const raw = process.env.VELAX_BRIDGE_URL
    || (process.env.VELAX_BRIDGE_PORT ? `http://127.0.0.1:${process.env.VELAX_BRIDGE_PORT}` : 'http://127.0.0.1:8787');
  return raw.replace(/\/+$/, '');
})();

const SERVER_INFO = { name: 'velax-browser-bridge', version: '0.4.0' };
const PROTOCOL = '2024-11-05';

/* ---------------- 与本地桥通信 ---------------- */

function request(method, path, body, timeoutMs = 60000) {
  const u = new URL(BRIDGE + path);
  const payload = body === undefined ? null : JSON.stringify(body);
  const opts = {
    hostname: u.hostname,
    port: u.port,
    path: u.pathname,
    method,
    headers: payload ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) } : {}
  };
  return new Promise((resolve, reject) => {
    const req = http.request(opts, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (raw += c));
      res.on('end', () => {
        let json = null;
        try { json = raw ? JSON.parse(raw) : null; } catch { /* 非 JSON */ }
        resolve({ status: res.statusCode, json, raw });
      });
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('本地桥响应超时')));
    if (payload) req.write(payload);
    req.end();
  });
}

/** 执行一条桥指令；失败抛错 */
async function cmd(name, params = {}, timeout = 60000) {
  let res;
  try {
    res = await request('POST', '/cmd', { cmd: name, params, timeout }, timeout + 5000);
  } catch (e) {
    throw new Error(
      `连不上本地桥 ${BRIDGE}（${e.message}）。请确认 Velax Browser Bridge 服务已启动，浏览器里已装扩展并完成配对。`
    );
  }
  const j = res.json || {};
  if (res.status === 503) {
    // 桥没连到扩展：它已经自动弹了配对码小窗
    const p = j.pairing || {};
    const left = p.expiresIn ? Math.max(0, Math.round(p.expiresIn / 60)) : 10;
    throw new Error(
      `浏览器扩展未连接。已弹出 ${String(p.code || '').replace(/(\d{3})(\d{2})/, '$1 $2')}（${left} 分钟内有效）：`
      + '请让用户点浏览器右上角 Velax 图标，把这 5 位码填进去并点“配对并激活”，然后重试。'
    );
  }
  if (!j.ok) throw new Error(j.error || `桥返回 ${res.status}`);
  return j.result;
}

/* ---------------- 工具定义 ---------------- */

const T = (name, description, props = {}, required = []) => ({
  name,
  description,
  inputSchema: { type: 'object', properties: props, additionalProperties: false, ...(required.length ? { required } : {}) }
});

const tabParam = { type: 'number', description: '标签页 id；不填则用当前活动标签页' };

const TOOLS = [
  T('browser_status', '查看桥与扩展状态（是否已连接、已授权设备、当前配对码剩余时间）。任何操作报错时先调它。'),
  T('pair_request', '让浏览器弹出一个 5 位配对码小窗，并把码返回给你转告用户。用户还没配对时先调它。'),
  T('browser_list_tabs', '列出所有标签页：id、标题、URL、是否活动。'),
  T('browser_new_tab', '打开新标签页。', { url: { type: 'string', description: '要打开的地址，可省略（空白页）' }, active: { type: 'boolean', description: '是否切到前台，默认 true' } }),
  T('browser_close_tab', '关闭标签页。', { tabId: tabParam }),
  T('browser_activate_tab', '切换到指定标签页。', { tabId: tabParam }, ['tabId']),
  T('browser_navigate', '在标签页里打开地址（会替换当前页面）。', { url: { type: 'string' }, tabId: tabParam }, ['url']),
  T('browser_back', '后退。', { tabId: tabParam }),
  T('browser_forward', '前进。', { tabId: tabParam }),
  T('browser_reload', '刷新页面。', { tabId: tabParam, bypassCache: { type: 'boolean', description: '忽略缓存强刷' } }),
  T('browser_read_page', '读取页面内容。format=text 取可见文本（推荐），format=html 取 HTML。', { tabId: tabParam, format: { type: 'string', enum: ['text', 'html'], description: '默认 text' } }),
  T('browser_find', '在页面里查找文字，返回命中数量。', { text: { type: 'string' }, tabId: tabParam }, ['text']),
  T('browser_click', '点击元素（CSS 选择器）。', { selector: { type: 'string', description: 'CSS 选择器，如 #submit 或 a[href="/login"]' }, tabId: tabParam }, ['selector']),
  T('browser_type', '往输入框里输入文字（先聚焦再输入）。', {
    selector: { type: 'string', description: 'CSS 选择器' },
    text: { type: 'string', description: '要输入的文字' },
    submit: { type: 'boolean', description: '输完是否回车提交' },
    tabId: tabParam
  }, ['selector', 'text']),
  T('browser_scroll', '滚动页面。', { deltaY: { type: 'number', description: '向下滚动像素，负数向上，默认 800' }, to: { type: 'string', enum: ['top', 'bottom'], description: '直接到顶/到底' }, tabId: tabParam }),
  T('browser_wait_for', '等元素出现（选择器）。', { selector: { type: 'string' }, timeoutMs: { type: 'number', description: '最长等待毫秒，默认 10000' }, tabId: tabParam }, ['selector']),
  T('browser_screenshot', '对当前可见区域截图，返回 PNG 图片。', { tabId: tabParam }),
  T('browser_press_keys', '发送键盘组合键，如 Control+L、Control+T、Escape、Control+Shift+R。', { combo: { type: 'string' }, tabId: tabParam }, ['combo']),
  T('browser_select', '设置原生下拉框（<select>）的选中项。browser_type 对 select 会报 Illegal invocation，遇到下拉框一律用这个。', {
    selector: { type: 'string', description: 'select 元素的 CSS 选择器' },
    value: { type: 'string', description: '要选中的 option value（不是显示文字）' },
    tabId: tabParam
  }, ['selector', 'value']),
  T('browser_query', '深度查询元素（可穿透 shadow DOM），返回命中数量与前 60 个的标签/文字/中心坐标。click=true 时点击第 index 个——适合点不中坐标、元素在 Angular/Web Components 里的场景。', {
    selector: { type: 'string', description: 'CSS 选择器，在所有 shadow root 里逐层查找' },
    index: { type: 'number', description: '要点击第几个（从 0 开始），默认 0' },
    click: { type: 'boolean', description: '是否点击命中的元素' },
    tabId: tabParam
  }, ['selector']),
  T('browser_eval', '在页面里执行一段 JS 表达式并返回结果（字符串或 JSON）。用于常规指令覆盖不到的特殊交互；会被严格 CSP 的站点拦截（报 unsafe-eval）。', {
    expr: { type: 'string', description: '要执行的 JS 表达式，例如 document.title' },
    tabId: tabParam
  }, ['expr'])
];

/* ---------------- 工具实现 ---------------- */

const ok = (text) => ({ content: [{ type: 'text', text }] });
const okJson = (v) => ok(typeof v === 'string' ? v : JSON.stringify(v, null, 2));

async function callTool(name, a = {}) {
  switch (name) {
    case 'browser_status': {
      const res = await request('GET', '/api/state');
      const j = res.json || {};
      const p = j.pairing || {};
      return okJson({
        bridge: BRIDGE,
        已连接: !!j.online,
        当前设备: j.current || null,
        已授权设备数: (j.devices || []).length,
        配对码剩余秒: p.expiresIn || 0
      });
    }

    case 'pair_request': {
      const res = await request('POST', '/api/code', {});
      const p = (res.json && res.json.pairing) || {};
      const code = String(p.code || '');
      return ok(
        `配对码 ${code.replace(/(\d{3})(\d{2})/, '$1 $2')}（${Math.round((p.expiresIn || 600) / 60)} 分钟内有效）。`
        + '请转告用户：点浏览器右上角 Velax 图标，把这 5 位数填进去，点“配对并激活”。'
      );
    }

    case 'browser_list_tabs': {
      const r = await cmd('tabs.list');
      const tabs = (r && (r.tabs || r)) || [];
      return okJson(Array.isArray(tabs) ? tabs : r);
    }

    case 'browser_new_tab': {
      const r = await cmd('tabs.new', { url: a.url || 'about:blank', active: a.active !== false });
      return okJson(r);
    }

    case 'browser_close_tab':
      return okJson(await cmd('tabs.close', { tabId: a.tabId }));

    case 'browser_activate_tab':
      return okJson(await cmd('tabs.activate', { tabId: a.tabId }));

    case 'browser_navigate':
      return okJson(await cmd('nav.go', { url: a.url, tabId: a.tabId }));

    case 'browser_back':
      return okJson(await cmd('nav.back', { tabId: a.tabId }));

    case 'browser_forward':
      return okJson(await cmd('nav.forward', { tabId: a.tabId }));

    case 'browser_reload':
      return okJson(await cmd('nav.reload', { tabId: a.tabId, bypassCache: !!a.bypassCache }));

    case 'browser_read_page': {
      const r = await cmd(a.format === 'html' ? 'page.html' : 'page.text', { tabId: a.tabId }, 90000);
      const text = typeof r === 'string' ? r : (r.text || r.html || JSON.stringify(r));
      const cap = 60000;
      return ok(text.length > cap ? `${text.slice(0, cap)}\n…（已截断，共 ${text.length} 字符）` : text);
    }

    case 'browser_find':
      return okJson(await cmd('page.find', { text: a.text, tabId: a.tabId }));

    case 'browser_click':
      return okJson(await cmd('page.click', { selector: a.selector, tabId: a.tabId }));

    case 'browser_type':
      return okJson(await cmd('page.type', { selector: a.selector, text: a.text, submit: !!a.submit, tabId: a.tabId }));

    case 'browser_scroll':
      return okJson(await cmd('page.scroll', { deltaY: a.deltaY == null ? 800 : a.deltaY, to: a.to, tabId: a.tabId }));

    case 'browser_wait_for':
      return okJson(await cmd('page.waitFor', { selector: a.selector, timeout: a.timeoutMs || 10000, tabId: a.tabId }, (a.timeoutMs || 10000) + 5000));

    case 'browser_screenshot': {
      const r = await cmd('shot.tab', { tabId: a.tabId }, 90000);
      const dataUrl = (r && r.dataUrl) || '';
      const b64 = dataUrl.replace(/^data:image\/\w+;base64,/, '');
      if (!b64) return ok('截图失败：没有拿到图片数据');
      return { content: [{ type: 'image', data: b64, mimeType: 'image/png' }] };
    }

    case 'browser_press_keys':
      return okJson(await cmd('keys.press', { combo: a.combo, tabId: a.tabId }));

    case 'browser_select':
      return okJson(await cmd('page.select', { selector: a.selector, value: a.value, tabId: a.tabId }));

    case 'browser_query':
      return okJson(await cmd('page.deep', { selector: a.selector, index: a.index || 0, click: !!a.click, tabId: a.tabId }));

    case 'browser_eval':
      return okJson(await cmd('page.eval', { expr: a.expr, tabId: a.tabId }));

    default:
      throw new Error(`未知工具 ${name}`);
  }
}

/* ---------------- JSON-RPC over stdio ---------------- */

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function handle(msg) {
  const { id, method, params } = msg;
  const isRequest = id !== undefined && id !== null;

  try {
    if (method === 'initialize') {
      return send({
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: params && params.protocolVersion ? params.protocolVersion : PROTOCOL,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO
        }
      });
    }

    if (method === 'notifications/initialized' || method === 'initialized') return;

    if (method === 'ping') return isRequest && send({ jsonrpc: '2.0', id, result: {} });

    if (method === 'tools/list') {
      return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
    }

    if (method === 'tools/call') {
      const name = params && params.name;
      const args = (params && params.arguments) || {};
      try {
        const result = await callTool(name, args);
        return send({ jsonrpc: '2.0', id, result });
      } catch (e) {
        return send({
          jsonrpc: '2.0',
          id,
          result: { content: [{ type: 'text', text: String((e && e.message) || e) }], isError: true }
        });
      }
    }

    if (isRequest) {
      send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
    }
  } catch (e) {
    if (isRequest) send({ jsonrpc: '2.0', id, error: { code: -32603, message: String((e && e.message) || e) } });
  }
}

let buf = '';
let inflight = 0;
let ended = false;

function drain() {
  if (ended && inflight === 0) process.exit(0);
}

process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let idx;
  while ((idx = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, idx).trim();
    buf = buf.slice(idx + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    inflight += 1;
    handle(msg).finally(() => { inflight -= 1; drain(); });
  }
});
process.stdin.on('end', () => { ended = true; drain(); });
process.on('uncaughtException', (e) => {
  process.stderr.write(`[velax-mcp] ${e && e.stack ? e.stack : e}\n`);
});
