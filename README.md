# Velax Browser Bridge · 0.4.0

**把真实浏览器借给任何 AI。** 一个扩展 + 一个本地桥，任何支持 MCP 的 AI（Claude Desktop、Cursor、Cline、Continue…）或任何能发 HTTP 的 Agent，都能列标签页、导航、读正文、点按填表、滚动、截图、发快捷键。

不是自动化沙箱，是你自己那个**已经登录好一堆网站**的 Edge / Chrome。

```
AI (MCP/HTTP)  ──►  本地桥 127.0.0.1:8787  ──ws──►  扩展  ──►  tabs / scripting / debugger
```

桥只监听本机回环，扩展主动连桥，公网没有任何入口。

---

## 一、装上（3 分钟）

**1. 起本地桥**

```powershell
cd server
npm install     # 只有拿到的是无 node_modules 的源码包才需要
npm start
```

看到 `Velax Browser Bridge 已启动` 即可。静默开机自启脚本见 `packaging/start-bridge.cmd`。

**2. 装扩展**

- 上架版：商店搜索 "Velax Browser Bridge" 安装后直接跳到第 3 步。
- 免安装版（推荐，功能一致）：`edge://extensions` → 开「开发人员模式」→「加载解压缩的扩展」→ 选 `extension` 目录 → 固定图标。
- 如果「加载解压缩的扩展」在这台机器上无反应（部分 Edge 策略会静默吞掉），改用启动参数：
  `msedge.exe --load-extension=C:\VelaxBridge\extension`，写到任务栏快捷方式的「目标」里即可每次自动加载。

**3. 配对（AI 放码，你填码）**

1. 你对 AI 说"连一下我的浏览器"，AI 调 `POST /api/code`。
2. 屏幕角落弹出小窗，5 位大字码 + 倒计时。
3. 点浏览器右上角 Velax 图标，把 5 位填进弹窗 5 个格子 → 「配对并激活」。
4. 弹窗显示"✓ 配对成功，已激活"，AI 就能用了。弹窗里会持续显示码的剩余倒计时。

配对码：**5 位、一次性、10 分钟过期、错 5 次锁 60 秒**。任何网页都拿不到它——桥拒绝一切带 `Origin` 的外部来源。

---

## 二、接进 AI

### MCP 客户端（零代码）

```json
{
  "mcpServers": {
    "velax-browser": {
      "command": "node",
      "args": ["C:/VelaxBridge/mcp/server.js"]
    }
  }
}
```

放进 `claude_desktop_config.json`、`~/.cursor/mcp.json` 或任意 stdio MCP 配置即可，暴露 21 个工具（含 `browser_select` / `browser_query` / `browser_eval`）。详见 `docs/MCP.md`。

### 任意 Agent / 脚本（HTTP）

```bash
curl -X POST http://127.0.0.1:8787/cmd \
  -H "Content-Type: application/json" \
  -d '{"cmd":"page.text","params":{}}'
```

### 给模型的说明书

仓库根目录 `SKILL.md` 可直接作为 skill 或 system prompt：检测状态、放码、每条指令参数、操作纪律都在里面。

---

## 三、能做什么

| 指令 | 参数 | 作用 |
|---|---|---|
| `tabs.list` / `tabs.new` / `tabs.close` / `tabs.activate` | `url`, `tabId`, `active` | 标签页管理 |
| `tab.info` | `tabId` | URL、标题、加载状态 |
| `nav.go` / `nav.back` / `nav.forward` / `nav.reload` | `url`, `tabId`, `bypassCache` | 导航 |
| `page.text` / `page.html` | `tabId` | 读正文 / 读 HTML |
| `page.find` | `text` | 页内查找 |
| `page.click` | `selector` | 点击 |
| `page.type` | `selector`, `text`, `submit` | 填表（兼容 React 受控输入） |
| `page.select` | `selector`, `value` | **原生下拉框选值**（`page.type` 对 `<select>` 会报 Illegal invocation） |
| `page.deep` | `selector`, `index`, `click` | **穿透 shadow DOM 深度查询**，返回文字与中心坐标，可直接点第 N 个 |
| `page.eval` | `expr` | 页面内执行 JS 表达式（严格 CSP 站点会被拦） |
| `page.scroll` / `page.waitFor` | `deltaY` / `selector`, `timeout` | 滚动 / 等元素 |
| `shot.tab` | `tabId` | 截图，返回 dataURL |
| `keys.press` | `combo` | 浏览器级快捷键：`Control+L` `Control+T` `Control+W` `Enter` |
| `diag` | — | 自检 |

`tabId` 省略时作用于当前活动标签页。

---

## 四、HTTP 接口

| 方法 | 路径 | 作用 |
|---|---|---|
| GET | `/api/state` | 在线状态、当前设备、配对码剩余时间、设备列表 |
| POST | `/api/code` | 生成 5 位码并弹出小窗 |
| POST | `/api/revoke` | `{id}` 撤销某台设备 |
| POST | `/cmd` | `{cmd, params, timeout}` 执行指令 |
| GET | `/health` | 存活检查 |
| GET | `/` | 本地控制台（看状态、撤销设备） |

`/cmd` 在扩展没连上时会自动弹码，并返回 503 + `pairing` 信息。

---

## 五、撤权 / 清干净

| 位置 | 做法 | 效果 |
|---|---|---|
| 扩展弹窗 | 「解除配对」 | 本地令牌立即删除 |
| 本地控制台 | 点「撤销」 | 令牌哈希删除，旧连接 4001 |
| 磁盘 | 删 `%USERPROFILE%\.velax-bridge\devices.json` | 全部授权清空 |

```powershell
Stop-ScheduledTask VelaxBrowserBridge -ErrorAction SilentlyContinue
Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like '*node*' } | Stop-Process
Remove-Item -LiteralPath "$env:USERPROFILE\.velax-bridge\devices.json" -Force
```

---

## 六、设计取舍

- **长连接放 offscreen**：MV3 的 SW 空闲 30 秒被回收，长连接必断；offscreen 常驻，指令转回 SW 执行。
- **DOM 按需注入**：页面刷新不留失联脚本。
- **快捷键走 `debugger`**：`Control+L`/`Control+T` 属浏览器 UI 层，页面内合成事件无效，只能走 CDP，用完即 detach。
- **填表用 native setter**：否则 React/Vue 受控组件不认。
- **令牌只存哈希**：`devices.json` 泄露也不能直接冒用。
- **配对码由 AI 放、用户在扩展里填**：码不落在网页里，也不显示在扩展里，避免被同机恶意页面读走。

---

## 七、已知限制

- 无法操作 `edge://`、`chrome://`、扩展商店页（浏览器禁止注入）。
- `shot.tab` 只截可见区域，不是整页长图。
- 标签页被 DevTools 占用时，`keys.press` 会拒绝附加。
- `page.eval` 在强 CSP 站点不可用（报 `unsafe-eval`），改用 `page.click` / `page.select` / `page.deep`。
- 原生 `<select>` 一律用 `page.select`，不要用 `page.type` 或坐标点击。
- 扩展权限较宽（`<all_urls>` + `debugger`），只装在自己电脑上，别共享 profile。

## 八、自测

```powershell
$env:BRIDGE_PORT=8799; node server\server.js    # 另开一个终端
node server\test-pair.js 8799
node tests\test-offscreen.js
```

## 九、更新日志

**0.4.0**（2026-12-19）

- 新增 `page.select`：对原生 `<select>` 用 value setter + `input`/`change` 事件选值。此前对下拉框调 `page.type` 会抛 Illegal invocation，Angular / jQuery 外包一层的下拉框（外层是自定义元素、内层才是 `<select>`）在坐标点击下也选不中，这一版直接按选择器选中。
- 新增 `page.deep`：递归穿透 shadow DOM 查询元素，返回标签、文字、中心坐标；`click:true` 可直接点第 N 个。适合 Web Components / 设计系统控件。
- 新增 `page.eval`：页面内执行 JS 表达式，作为兜底手段；强 CSP 站点（如微软后台）会报 `unsafe-eval`，属预期行为。
- MCP 工具同步扩展到 21 个：新增 `browser_select`、`browser_query`、`browser_eval`。
- 文档补充已知坑：`page.type` 不能用于 `<select>`；`edge://` 页面无法截图。

**0.3.0**

- 6 位配对改为 5 位一次性码，AI 放码、用户在扩展内填码，扩展不显示码。
- 配对码弹窗带倒计时；解除配对、重新连接都会重新弹码。
- 令牌只存哈希，可在本地控制台按设备撤销。

## 十、许可

MIT。商标与品牌归 Velax（velax.space）。
