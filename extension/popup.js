const $ = (id) => document.getElementById(id);

const DOT = { online: 'on', offline: 'off', connecting: 'wait', error: 'off', idle: 'wait', unpaired: 'wait', pairfail: 'off', revoked: 'off' };
const LABEL = {
  online: '已连接 · AI 可操作浏览器',
  offline: '桥未响应，正在重试',
  connecting: '连接中…',
  error: '出错',
  idle: '待连接',
  unpaired: '未配对',
  pairfail: '配对失败',
  revoked: '授权已被撤销'
};

let paired = false;

function renderStatus(s, el) {
  const node = el || $('st1');
  if (!s) return;
  const text = s.message || (s.error ? `${LABEL[s.state] || s.state} · ${s.error}` : LABEL[s.state] || s.state);
  node.innerHTML = `<span class="dot ${DOT[s.state] || 'wait'}"></span>${text}`;
}

function readCode() {
  return [...$('boxes').querySelectorAll('input')].map((i) => i.value).join('');
}

function syncPairBtn() {
  $('pair').disabled = !/^\d{5}$/.test(readCode());
}

async function show() {
  const st = await chrome.storage.local.get(['bridgeUrl', 'bridgeToken', 'bridgeDevice', 'bridgeStatus', 'bridgePairCode']);
  paired = !!st.bridgeToken;
  $('url').value = st.bridgeUrl || 'ws://127.0.0.1:8787/agent';
  $('unpaired').classList.toggle('hide', paired);
  $('paired').classList.toggle('hide', !paired);
  if (paired) {
    stopTtl();
    $('devname').textContent = (st.bridgeDevice && st.bridgeDevice.name) || '本机浏览器';
    renderStatus(st.bridgeStatus, $('st1'));
  } else {
    startTtl();
    renderStatus(st.bridgeStatus && st.bridgeStatus.state !== 'online' ? st.bridgeStatus : { state: 'unpaired' }, $('st0'));
    if (st.bridgePairCode) {
      const chars = String(st.bridgePairCode).split('');
      [...$('boxes').querySelectorAll('input')].forEach((el, i) => (el.value = chars[i] || ''));
      syncPairBtn();
    }
    setTimeout(() => { const first = $('boxes').querySelector('input'); if (first) first.focus(); }, 60);
  }
}

/* ---- 5 格输入 ---- */

const boxInputs = [...$('boxes').querySelectorAll('input')];

boxInputs.forEach((el, i) => {
  el.addEventListener('focus', () => el.select());
  el.addEventListener('input', () => {
    el.value = el.value.replace(/\D/g, '').slice(-1);
    $('boxes').classList.remove('err');
    if (el.value && i < boxInputs.length - 1) boxInputs[i + 1].focus();
    syncPairBtn();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Backspace') {
      e.preventDefault();
      $('boxes').classList.remove('err');
      if (el.value) {
        el.value = '';
      } else if (i > 0) {
        boxInputs[i - 1].value = '';
        boxInputs[i - 1].focus();
      }
      syncPairBtn();
      return;
    }
    if (e.key === 'Delete') { e.preventDefault(); el.value = ''; syncPairBtn(); return; }
    if (e.key === 'ArrowLeft' && i > 0) { e.preventDefault(); boxInputs[i - 1].focus(); }
    if (e.key === 'ArrowRight' && i < boxInputs.length - 1) { e.preventDefault(); boxInputs[i + 1].focus(); }
    if (e.key === 'Enter' && !$('pair').disabled) $('pair').click();
  });
  el.addEventListener('paste', (e) => {
    const text = (e.clipboardData || window.clipboardData).getData('text').replace(/\D/g, '');
    if (!text) return;
    e.preventDefault();
    const chars = text.slice(0, 5).split('');
    boxInputs.forEach((b, j) => (b.value = chars[j] || ''));
    boxInputs[Math.min(chars.length, 4)].focus();
    syncPairBtn();
  });
});

/* ---- 配对码倒计时（码本身不显示，只显示剩余有效期） ---- */

let ttlTimer = null;
let lastCode = '';

function stopTtl() {
  if (ttlTimer) { clearInterval(ttlTimer); ttlTimer = null; }
  $('ttl').classList.add('hide');
}

function paintTtl(sec) {
  const el = $('ttl');
  el.classList.remove('hide', 'warn', 'dead');
  if (sec > 0) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    el.innerHTML = `配对码剩余 <b>${m}:${s}</b>`;
    if (sec <= 60) el.classList.add('warn');
  } else {
    el.innerHTML = '配对码已过期 · 跟 AI 说一声要新的';
    el.classList.add('dead');
  }
}

async function tickTtl() {
  if (paired) return stopTtl();
  try {
    const r = await fetch('http://127.0.0.1:8787/api/state', { cache: 'no-store' });
    const j = await r.json();
    const p = (j && j.pairing) || {};
    if (p.code && p.code !== lastCode) {
      lastCode = p.code;
      // 新码：把已填的旧码清掉，避免用户拿着旧码去试
      if (readCode() && readCode() !== p.code) {
        boxInputs.forEach((b) => (b.value = ''));
        syncPairBtn();
      }
      // 已配对就不用管
      if (!paired) setTimeout(() => { const f = $('boxes').querySelector('input'); if (f && !readCode()) f.focus(); }, 50);
    }
    paintTtl(Number(p.expiresIn || 0));
  } catch {
    $('ttl').classList.add('hide');
  }
}

function startTtl() {
  stopTtl();
  tickTtl();
  ttlTimer = setInterval(tickTtl, 1000);
}

/* ---- 配对 ---- */

const ERR_TEXT = {
  4001: '设备令牌无效，请重新输入配对码',
  4002: '配对码不正确（错 5 次会锁 60 秒）',
  4003: '配对码已过期，跟我说一声我重新给',
  4004: '错误次数过多，已锁定 60 秒',
  4006: '本地桥拒绝了这次连接（来源不被允许）'
};

function flashOk() {
  const el = $('ok');
  el.textContent = '✓ 配对成功，已激活';
  el.classList.remove('hide');
  setTimeout(() => el.classList.add('hide'), 8000);
}

/* 点「重新连接」时让本地桥弹出 5 位码小窗 */
function popCodeWindow() {
  fetch('http://127.0.0.1:8787/api/code', { method: 'POST' }).catch(() => {});
}

$('pair').addEventListener('click', async () => {
  const code = readCode();
  if (!/^\d{5}$/.test(code)) return;
  $('pair').disabled = true;
  $('pair').textContent = '配对中…';
  await chrome.storage.local.set({
    bridgeUrl: $('url').value.trim() || 'ws://127.0.0.1:8787/agent',
    bridgePairCode: code
  });
  chrome.runtime.sendMessage({ type: 'reconnect' });
  setTimeout(async () => {
    const { bridgeToken, bridgeStatus } = await chrome.storage.local.get(['bridgeToken', 'bridgeStatus']);
    $('pair').textContent = '配对并激活';
    if (bridgeToken) { await show(); flashOk(); return; }
    $('boxes').classList.add('err');
    const code2 = bridgeStatus && bridgeStatus.closeCode;
    renderStatus(
      code2 && ERR_TEXT[code2]
        ? { state: 'pairfail', message: ERR_TEXT[code2] }
        : bridgeStatus && bridgeStatus.state === 'pairfail'
        ? bridgeStatus
        : { state: 'pairfail', message: '没连上本地桥：确认桥在运行，或让 AI 重新给一个码' },
      $('st0')
    );
    syncPairBtn();
  }, 2500);
});

$('reconnect').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'reconnect' });
  popCodeWindow();
});

$('unpair').addEventListener('click', async () => {
  if (!confirm('解除后需要重新输入配对码才能让 AI 操作浏览器，继续？')) return;
  await chrome.storage.local.remove(['bridgeToken', 'bridgeDevice', 'bridgePairCode']);
  chrome.runtime.sendMessage({ type: 'unpair' });
  await show();
  // 断开后不主动弹窗：回到对话框跟我说一句，我收到指令时会弹 5 位码
});

const consoleLink = $('openconsole');
if (consoleLink) {
  consoleLink.addEventListener('click', (e) => {
    e.preventDefault();
    chrome.tabs.create({ url: 'http://127.0.0.1:8787/' });
  });
}

/* ---- 状态同步 ---- */

chrome.storage.onChanged.addListener((ch) => {
  if (ch.bridgeStatus) renderStatus(ch.bridgeStatus.newValue, paired ? $('st1') : $('st0'));
  if (ch.bridgeToken || ch.bridgeDevice) show();
});

show();
