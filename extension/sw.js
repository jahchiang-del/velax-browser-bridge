// Doubao Browser Bridge — background service worker
// 职责：接收 offscreen 转发的指令，落到 tabs / scripting / debugger 上执行。

const OFFSCREEN_PATH = 'offscreen.html';
let creating = null;

async function ensureOffscreen() {
  const has = await chrome.runtime.getContexts
    ? (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0
    : false;
  if (has || creating) return creating;
  creating = chrome.offscreen.createDocument({
    url: OFFSCREEN_PATH,
    reasons: ['WORKERS'],
    justification: 'Keep a WebSocket open to the local bridge.'
  }).catch((e) => {
    if (!String(e).includes('Only a single offscreen')) throw e;
  }).finally(() => { creating = null; });
  return creating;
}

chrome.runtime.onInstalled.addListener(() => { ensureOffscreen(); });
chrome.runtime.onStartup.addListener(() => { ensureOffscreen(); });
ensureOffscreen();

// 每分钟兜底：offscreen 文档若被回收/从未创建，这里重新拉起
chrome.alarms.create('bridge-keepalive', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'bridge-keepalive') ensureOffscreen();
  // 兜底重连：离屏文档被回收、或本地桥重启过，都靠这条自己长回来
  chrome.storage.local.get(['bridgeToken', 'bridgePairCode']).then((st) => {
    if (!st.bridgeToken && !st.bridgePairCode) return;
    ensureOffscreen().then(() => {
      try { chrome.runtime.sendMessage({ type: 'reconnect' }); } catch { /* 忽略 */ }
    });
  });
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'exec') {
    handle(msg.cmd, msg.params || {})
      .then((result) => sendResponse({ ok: true, result }))
      .catch((e) => sendResponse({ ok: false, error: String(e && e.message || e) }));
    return true;
  }
  if (msg && msg.type === 'reconnect') {
    ensureOffscreen().then(() => sendResponse({ ok: true }));
    return true;
  }
  // offscreen 文档读不到 storage，配置由这里给它
  if (msg && msg.type === 'getConfig') {
    getConfig().then((config) => sendResponse({ ok: true, config }))
      .catch(() => sendResponse({ ok: false }));
    return true;
  }
  // 配对成功：桥签发的设备令牌落到 storage，配对码立刻清掉
  if (msg && msg.type === 'paired') {
    chrome.storage.local.set({
      bridgeToken: msg.token || '',
      bridgeDevice: msg.device || null,
      bridgePairCode: ''
    }).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg && msg.type === 'clearCode') {
    chrome.storage.local.set({ bridgePairCode: '' }).then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg && msg.type === 'unpair') {
    chrome.storage.local.set({ bridgeToken: '', bridgeDevice: null, bridgePairCode: '' })
      .then(() => sendResponse({ ok: true }));
    return true;
  }
  if (msg && msg.type === 'status') {
    chrome.storage.local.set({ bridgeStatus: msg.status });
    sendResponse({ ok: true });
    return false;
  }
});

const DEFAULT_WS_URL = 'ws://127.0.0.1:8787/agent';

async function getConfig() {
  const { bridgeUrl, bridgeToken, bridgePairCode } = await chrome.storage.local.get(['bridgeUrl', 'bridgeToken', 'bridgePairCode']);
  if (bridgeUrl) return { url: bridgeUrl, token: bridgeToken || '', pairCode: bridgePairCode || '' };
  try {
    const res = await fetch(chrome.runtime.getURL('config.json'), { cache: 'no-store' });
    const j = await res.json();
    return { url: j.url || DEFAULT_WS_URL, token: bridgeToken || j.token || '', pairCode: bridgePairCode || '' };
  } catch {
    return { url: DEFAULT_WS_URL, token: bridgeToken || '', pairCode: bridgePairCode || '' };
  }
}

/* ---------------- helpers ---------------- */

async function activeTabId() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  if (!tab || tab.id == null) throw new Error('没有找到活动标签页');
  return tab.id;
}

async function tabIdOf(p) {
  return p.tabId != null ? p.tabId : activeTabId();
}

// 记住本会话里已验证可注入的标签页；扩展新装/更新前打开的页面需要重载一次才能注入
const INJECTABLE = new Set();

async function waitComplete(tabId, timeout = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeout) {
    const t = await chrome.tabs.get(tabId);
    if (t.status === 'complete') return true;
    await new Promise(r => setTimeout(r, 300));
  }
  return false;
}

async function inject(tabId, func, args, retried = false) {
  const call = chrome.scripting.executeScript({
    target: { tabId, allFrames: !!args.__allFrames },
    func,
    args
  });
  try {
    const res = await Promise.race([
      call,
      new Promise((_, rej) => setTimeout(() => rej(new Error('executeScript 超时')), retried ? 8000 : 6000))
    ]);
    INJECTABLE.add(tabId);
    return res && res[0] ? res[0].result : null;
  } catch (e) {
    if (retried) throw new Error('无法向该标签页注入脚本：' + (e && e.message ? e.message : e) + '（可先执行 nav.reload 再试）');
    // 旧页面（扩展安装前已打开）注入会挂起，重载一次后重试
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!/^https?:/i.test(tab.url || '')) throw e;
      await chrome.tabs.reload(tabId);
      await waitComplete(tabId);
      return await inject(tabId, func, args, true);
    } catch (e2) {
      throw new Error('无法向该标签页注入脚本：' + (e && e.message ? e.message : e));
    }
  }
}

/* ---------------- command router ---------------- */

async function handle(cmd, p) {
  switch (cmd) {
    /* ---- tabs ---- */
    case 'tabs.list': {
      const tabs = await chrome.tabs.query({});
      return tabs.map((t) => ({ id: t.id, windowId: t.windowId, active: t.active, url: t.url, title: t.title }));
    }
    case 'tabs.new': {
      const t = await chrome.tabs.create({ url: p.url || 'about:blank', active: p.active !== false });
      return { id: t.id, url: t.url };
    }
    case 'tabs.close': {
      const id = await tabIdOf(p);
      await chrome.tabs.remove(id);
      return { closed: id };
    }
    case 'tabs.activate': {
      const id = await tabIdOf(p);
      const t = await chrome.tabs.update(id, { active: true });
      await chrome.windows.update(t.windowId, { focused: true });
      return { active: id };
    }
    case 'nav.go': {
      const id = await tabIdOf(p);
      if (!p.url) throw new Error('缺少 url');
      await chrome.tabs.update(id, { url: p.url });
      return { tabId: id, url: p.url };
    }
    case 'nav.back': { const id = await tabIdOf(p); await chrome.tabs.goBack(id); return { tabId: id }; }
    case 'nav.forward': { const id = await tabIdOf(p); await chrome.tabs.goForward(id); return { tabId: id }; }
    case 'nav.reload': {
      const id = await tabIdOf(p);
      await chrome.tabs.reload(id, { bypassCache: !!p.bypassCache });
      return { tabId: id };
    }
    case 'tab.info': {
      const id = await tabIdOf(p);
      const t = await chrome.tabs.get(id);
      return { id: t.id, url: t.url, title: t.title, status: t.status, width: t.width, height: t.height };
    }

    /* ---- page（DOM） ---- */
    case 'page.text': {
      const id = await tabIdOf(p);
      return inject(id, (sel) => {
        const el = sel ? document.querySelector(sel) : document.body;
        if (!el) return { ok: false, error: '选择器没有命中：' + sel };
        return { ok: true, title: document.title, url: location.href, text: (el.innerText || el.textContent || '').slice(0, 200000) };
      }, [p.selector || null]);
    }
    case 'page.html': {
      const id = await tabIdOf(p);
      return inject(id, (sel, max) => {
        const el = sel ? document.querySelector(sel) : document.documentElement;
        if (!el) return { ok: false, error: '选择器没有命中：' + sel };
        return { ok: true, html: el.outerHTML.slice(0, max) };
      }, [p.selector || null, p.max || 100000]);
    }
    case 'page.find': {
      const id = await tabIdOf(p);
      return inject(id, (text, limit) => {
        const out = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT);
        let n;
        while ((n = walker.nextNode())) {
          if (out.length >= limit) break;
          if (n.children.length > 6) continue; // 只看较深的节点，避免整页容器命中
          const t = (n.innerText || '').trim();
          if (!t || t.length > 400) continue;
          if (!t.includes(text)) continue;
          const r = n.getBoundingClientRect();
          if (!r.width && !r.height) continue;
          out.push({
            tag: n.tagName.toLowerCase(),
            id: n.id || null,
            cls: (n.className && String(n.className).slice(0, 80)) || null,
            text: t.slice(0, 160),
            rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) }
          });
        }
        return { ok: true, count: out.length, matches: out };
      }, [p.text || '', p.limit || 10]);
    }
    case 'page.click': {
      const id = await tabIdOf(p);
      return inject(id, (sel, x, y) => {
        if (sel) {
          const el = document.querySelector(sel);
          if (!el) return { ok: false, error: '选择器没有命中：' + sel };
          el.scrollIntoView({ block: 'center', inline: 'center' });
          el.click();
          return { ok: true, via: 'selector', tag: el.tagName.toLowerCase(), text: (el.innerText || '').slice(0, 80) };
        }
        const el = document.elementFromPoint(x, y);
        if (!el) return { ok: false, error: '该坐标上没有元素' };
        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x, clientY: y }));
        el.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y }));
        el.click();
        return { ok: true, via: 'point', tag: el.tagName.toLowerCase(), text: (el.innerText || '').slice(0, 80) };
      }, [p.selector || null, p.x || 0, p.y || 0]);
    }
    case 'page.type': {
      const id = await tabIdOf(p);
      return inject(id, (sel, text, submit, clearFirst) => {
        const el = document.querySelector(sel);
        if (!el) return { ok: false, error: '选择器没有命中：' + sel };
        el.scrollIntoView({ block: 'center' });
        el.focus();
        if (el.isContentEditable) {
          if (clearFirst) el.textContent = '';
          el.textContent = (clearFirst ? '' : el.textContent) + text;
          el.dispatchEvent(new InputEvent('input', { bubbles: true, data: text }));
        } else {
          const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
          setter.call(el, clearFirst ? text : (el.value || '') + text);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
        }
        if (submit) {
          el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true }));
          if (el.form && el.form.requestSubmit) el.form.requestSubmit();
        }
        return { ok: true, value: 'value' in el ? el.value : el.textContent };
      }, [p.selector, String(p.text ?? ''), !!p.submit, p.clearFirst !== false]);
    }
    case 'page.setFile': {
      // 用 CDP 直接把本地文件塞进 <input type=file>，绕过原生文件选择框
      const id = await tabIdOf(p);
      if (!p.selector || !p.path) throw new Error('缺少 selector 或 path');
      await attachDebugger(id);
      let nodeId;
      try {
        const doc = await chrome.debugger.sendCommand({ tabId: id }, 'DOM.getDocument', { depth: -1, pierce: true });
        const q = await chrome.debugger.sendCommand({ tabId: id }, 'DOM.querySelector', { nodeId: doc.root.nodeId, selector: p.selector });
        nodeId = q && q.nodeId;
        if (!nodeId) throw new Error('选择器没有命中：' + p.selector);
        await chrome.debugger.sendCommand({ tabId: id }, 'DOM.setFileInputFiles', { nodeId, files: [String(p.path)] });
      } finally {
        await detachDebugger(id);
      }
      return { ok: true, tabId: id, nodeId };
    }
    case 'page.eval': {
      const id = await tabIdOf(p);
      return inject(id, (expr) => {
        try {
          const r = (0, eval)(expr);
          let out;
          if (r === undefined) out = 'undefined';
          else if (typeof r === 'string') out = r;
          else { try { out = JSON.stringify(r); } catch { out = String(r); } }
          return { ok: true, value: out };
        } catch (e) {
          return { ok: false, error: String((e && e.message) || e) };
        }
      }, [String(p.expr || '')]);
    }
    case 'page.select': {
      const id = await tabIdOf(p);
      return inject(id, (sel, value) => {
        const el = document.querySelector(sel);
        if (!el) return { ok: false, error: '选择器没有命中：' + sel };
        if (!(el instanceof HTMLSelectElement)) return { ok: false, error: '不是 select：' + sel };
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(el, value);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
        return { ok: true, value: el.value, text: el.options[el.selectedIndex] ? el.options[el.selectedIndex].text : '' };
      }, [p.selector, String(p.value ?? '')]);
    }
    case 'page.deep': {
      // 深度查询（穿透 shadow DOM），返回条数/文本/坐标；click=true 时点击第 index 个
      const id = await tabIdOf(p);
      return inject(id, (sel, idx, doClick) => {
        const out = [];
        const walk = (root) => {
          if (!root || out.length > 400) return;
          root.querySelectorAll(sel).forEach((e) => out.push(e));
          root.querySelectorAll('*').forEach((e) => { if (e.shadowRoot) walk(e.shadowRoot); });
        };
        walk(document);
        const info = out.map((e, i) => {
          const r = e.getBoundingClientRect();
          return { i, tag: e.tagName.toLowerCase(), text: (e.innerText || e.value || '').trim().slice(0, 90), x: Math.round(r.x + r.width / 2), y: Math.round(r.y + r.height / 2), w: Math.round(r.width), h: Math.round(r.height) };
        });
        if (doClick) {
          const el = out[idx || 0];
          if (!el) return { ok: false, error: '索引越界', count: out.length };
          el.scrollIntoView({ block: 'center' });
          el.click();
          return { ok: true, clicked: idx || 0, count: out.length };
        }
        return { ok: true, count: out.length, items: info.slice(0, 60) };
      }, [p.selector, p.index || 0, !!p.click]);
    }
    case 'page.scroll': {
      const id = await tabIdOf(p);
      return inject(id, (dy, sel) => {
        if (sel) {
          const el = document.querySelector(sel);
          if (!el) return { ok: false, error: '选择器没有命中：' + sel };
          el.scrollTop += dy;
          return { ok: true, top: el.scrollTop };
        }
        window.scrollBy(0, dy);
        return { ok: true, top: Math.round(window.scrollY) };
      }, [p.dy || 600, p.selector || null]);
    }
    case 'page.waitFor': {
      const id = await tabIdOf(p);
      const timeout = p.timeout || 15000;
      const started = Date.now();
      while (Date.now() - started < timeout) {
        const hit = await inject(id, (sel) => !!(sel ? document.querySelector(sel) : document.body), [p.selector]);
        if (hit) return { ok: true, waited: Date.now() - started };
        await new Promise((r) => setTimeout(r, 300));
      }
      return { ok: false, error: '等待超时：' + p.selector };
    }

    /* ---- 截图 ---- */
    case 'shot.tab': {
      const id = await tabIdOf(p);
      const tab = await chrome.tabs.get(id);
      const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      return { ok: true, dataUrl };
    }

    /* ---- 浏览器级键盘（debugger 通道） ---- */
    case 'keys.press': {
      const id = await tabIdOf(p);
      const seq = normalizeCombo(String(p.combo || ''));
      await attachDebugger(id);
      try {
        for (const key of seq) {
          await chrome.debugger.sendCommand({ tabId: id }, 'Input.dispatchKeyEvent', key);
        }
      } finally {
        await detachDebugger(id);
      }
      return { ok: true, combo: p.combo };
    }

    /* ---- 自检 ---- */
    case 'diag': {
      return {
        id: chrome.runtime.id,
        hasScripting: typeof chrome.scripting,
        hasExec: !!(chrome.scripting && chrome.scripting.executeScript),
        hasTabs: typeof chrome.tabs,
        permissions: chrome.runtime.getManifest().permissions,
        host: chrome.runtime.getManifest().host_permissions
      };
    }

    default:
      throw new Error('未知指令：' + cmd);
  }
}

/* ---------------- keyboard ---------------- */

const SPECIAL = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  Backspace: { key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 },
  Delete: { key: 'Delete', code: 'Delete', windowsVirtualKeyCode: 46 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  Home: { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 },
  End: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
  PageUp: { key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33 },
  PageDown: { key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' }
};

const MOD = {
  ctrl: 2,
  alt: 1,
  shift: 8,
  meta: 4
};

function normalizeCombo(combo) {
  const parts = combo.split('+').map((s) => s.trim()).filter(Boolean);
  const modifiers = parts.filter((s) => MOD[s.toLowerCase()] != null).reduce((a, s) => a | MOD[s.toLowerCase()], 0);
  const last = parts[parts.length - 1];
  let base;
  if (SPECIAL[last]) {
    base = { ...SPECIAL[last] };
  } else if (last.length === 1) {
    const ch = last;
    const upper = ch.toUpperCase();
    const vk = upper.charCodeAt(0);
    base = {
      key: ch,
      code: /[a-zA-Z]/.test(ch) ? 'Key' + upper : /[0-9]/.test(ch) ? 'Digit' + ch : undefined,
      windowsVirtualKeyCode: vk,
      text: ch
    };
  } else {
    throw new Error('不支持的按键：' + last);
  }
  const down = { type: 'keyDown', modifiers, ...base };
  if (modifiers && base.text && modifiers !== MOD.shift) delete down.text; // 组合键不发字符
  const up = { type: 'keyUp', modifiers, ...base };
  delete up.text;
  return [down, up];
}

async function attachDebugger(tabId) {
  try {
    await chrome.debugger.attach({ tabId }, '1.3');
  } catch (e) {
    if (!String(e).includes('Another debugger')) throw e;
  }
}

async function detachDebugger(tabId) {
  try {
    await chrome.debugger.detach({ tabId });
  } catch (_) { /* 已被别人占用则忽略 */ }
}
