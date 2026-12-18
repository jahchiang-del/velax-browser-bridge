// 常驻 WebSocket 客户端（放在 offscreen 文档里，避免 service worker 休眠断连）
// 注意：offscreen 文档只能访问 chrome.runtime，storage / 网络配置一律向 service worker 要。
const DEFAULT_URL = 'ws://127.0.0.1:8787/agent';
const VERSION = '0.2.0';

let ws = null;
let timer = null;
let attempts = 0;
let status = { state: 'unpaired', url: null, error: null, message: null, since: Date.now() };

function post(msg) {
  return chrome.runtime.sendMessage(msg).catch(() => null);
}

function setStatus(patch) {
  status = { ...status, ...patch, since: Date.now() };
  post({ type: 'status', status });
}

async function cfg() {
  const r = await post({ type: 'getConfig' });
  if (r && r.ok && r.config) return r.config;
  return { url: DEFAULT_URL, token: '', pairCode: '' };
}

async function connect() {
  const { url, token, pairCode } = await cfg();
  const base = url || DEFAULT_URL;
  if (!token && !pairCode) {
    setStatus({ state: 'unpaired', url: base, error: null, message: '未配对：在扩展弹窗里点「填入」即可完成 5 位配对' });
    return;
  }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  clearTimeout(timer);
  const qs = token
    ? 'token=' + encodeURIComponent(token)
    : 'pair=' + encodeURIComponent(pairCode);

  try {
    ws = new WebSocket(base + (base.includes('?') ? '&' : '?') + qs);
  } catch (e) {
    setStatus({ state: 'error', url: base, error: String(e.message || e), message: null });
    schedule();
    return;
  }
  setStatus({ state: 'connecting', url: base, error: null, message: null });

  ws.onopen = () => {
    attempts = 0;
    setStatus({ state: 'online', url: base, error: null, message: '已连接 · AI 可操作浏览器' });
    try {
      ws.send(JSON.stringify({ type: 'hello', name: 'velax-browser-bridge', version: VERSION }));
    } catch { /* 忽略 */ }
  };

  ws.onmessage = async (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch { return; }

    // 桥在配对成功后立即下发设备令牌，扩展存起来、下次直接用令牌
    if (msg && msg.type === 'paired' && msg.token) {
      await post({ type: 'paired', token: msg.token, device: msg.device || null });
      setStatus({ state: 'online', error: null, message: '配对成功 · AI 可操作浏览器' });
      return;
    }

    if (!msg || msg.id == null || !msg.cmd) return;
    let reply;
    try {
      const res = await chrome.runtime.sendMessage({ type: 'exec', id: msg.id, cmd: msg.cmd, params: msg.params || {} });
      reply = res && res.ok ? { id: msg.id, ok: true, result: res.result } : { id: msg.id, ok: false, error: (res && res.error) || '执行失败' };
    } catch (e) {
      reply = { id: msg.id, ok: false, error: String(e.message || e) };
    }
    try { ws.send(JSON.stringify(reply)); } catch { /* socket 已断 */ }
  };

  ws.onerror = () => {
    setStatus({ state: 'error', url: base, error: '连接失败（桥没启动或端口不对）', message: null });
  };

  ws.onclose = (ev) => {
    const code = ev && ev.code;
    if (code === 4001) {
      // 令牌失效 / 缺失
      post({ type: 'unpair' });
      setStatus({ state: 'unpaired', error: null, message: '授权已失效，请重新输入配对码' });
      return;
    }
    if (code === 4002) {
      post({ type: 'clearCode' });
      setStatus({ state: 'pairfail', closeCode: code, error: null, message: '配对码不正确，请核对后重试' });
      return;
    }
    if (code === 4003) {
      post({ type: 'clearCode' });
      setStatus({ state: 'pairfail', closeCode: code, error: null, message: '配对码已过期，在对话里跟我说一声我重新给你' });
      return;
    }
    if (code === 4004) {
      post({ type: 'clearCode' });
      setStatus({ state: 'pairfail', closeCode: code, error: null, message: '错误次数过多，60 秒后再生成新的配对码' });
      return;
    }
    if (code === 4005) {
      post({ type: 'unpair' });
      setStatus({ state: 'revoked', error: null, message: '本地桥撤销了这台设备的授权' });
      return;
    }
    setStatus({ state: 'offline', url: base, error: null, message: '连接已断开，正在重试' });
    schedule();
  };
}

function schedule() {
  attempts += 1;
  const delay = Math.min(30000, 1000 * Math.pow(1.6, Math.min(attempts, 8)));
  clearTimeout(timer);
  timer = setTimeout(connect, delay);
}

chrome.runtime.onMessage.addListener((msg, _s, sendResponse) => {
  if (msg && msg.type === 'reconnect') {
    try { ws && ws.close(); } catch { /* 忽略 */ }
    ws = null;
    clearTimeout(timer);
    attempts = 0;
    connect();
    sendResponse({ ok: true });
    return true;
  }
  if (msg && msg.type === 'getStatus') {
    sendResponse({ ok: true, status });
    return true;
  }
});

// 心跳，防止中间设备掐掉空闲连接
setInterval(() => {
  if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'ping', t: Date.now() }));
}, 20000);

connect();

