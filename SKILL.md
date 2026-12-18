---
name: browser-bridge
description: 通过本机 Velax Browser Bridge 操作真实浏览器（Edge/Chrome）：开标签页、导航、读页面正文、点击、填表、滚动、截图、按快捷键。当用户要求"打开/操作/读取我浏览器里的页面""帮我在网站上点一下/填一下"或需要在需要登录态的真实浏览器里干活时使用。
---

# 浏览器操作桥（Velax Browser Bridge）

本机跑两个进程：浏览器扩展（住在 Edge/Chrome 里，拥有真实登录态）＋ 本地桥（`127.0.0.1:8787`，把指令转给扩展）。
你不需要操作 GUI，直接发 HTTP 指令即可。

## 0. 先确认能用

```
GET http://127.0.0.1:8787/api/state
```

- `online: true` → 可以直接干活。
- `online: false` → 扩展没连上（没配对 / 浏览器没装扩展 / 桥没启动）。

## 1. 未配对时：放码给用户

```
POST http://127.0.0.1:8787/api/code
```

会**自动弹出 5 位配对码小窗**，响应里也有 `pairing.code`。
把码告诉用户，让他点浏览器右上角 Velax 图标 → 填 5 位码 → 「配对并激活」。
码一次性、10 分钟有效；扩展里不显示码，只填。

## 2. 发指令

```
POST http://127.0.0.1:8787/cmd
Content-Type: application/json

{"cmd":"page.text","params":{"tabId":123},"timeout":30000}
```

响应：`{"ok":true,"result":...}` 或 `{"ok":false,"error":"..."}`。

### 可用指令

| cmd | params | 说明 |
|---|---|---|
| `tabs.list` | — | 所有标签页（id/title/url/active） |
| `tabs.new` | `url`, `active` | 新标签页 |
| `tabs.close` | `tabId` | 关标签页 |
| `tabs.activate` | `tabId` | 切标签页 |
| `nav.go` | `url`, `tabId?` | 当前页导航 |
| `nav.back` / `nav.forward` | `tabId?` | 前进后退 |
| `nav.reload` | `tabId?`, `bypassCache?` | 刷新 |
| `tab.info` | `tabId?` | 标签页信息 |
| `page.text` | `tabId?` | **页面可见正文（首选）** |
| `page.html` | `tabId?` | 页面 HTML |
| `page.find` | `text`, `tabId?` | 页内查找 |
| `page.click` | `selector`, `tabId?` | 点元素 |
| `page.type` | `selector`, `text`, `submit?`, `tabId?` | 输入文字 |
| `page.select` | `selector`, `value`, `tabId?` | **原生下拉框选值**（value 是 option 的 value，不是文字） |
| `page.deep` | `selector`, `index?`, `click?`, `tabId?` | **穿透 shadow DOM 查询**，返回文字/坐标；`click:true` 点第 index 个 |
| `page.eval` | `expr`, `tabId?` | 页面内执行 JS（强 CSP 站点会被拦） |
| `page.scroll` | `deltaY` 或 `to:"top"/"bottom"`, `tabId?` | 滚动 |
| `page.waitFor` | `selector`, `timeout`, `tabId?` | 等元素出现 |
| `shot.tab` | `tabId?` | 截图，返回 `dataUrl`（PNG） |
| `keys.press` | `combo`（`Control+L` 等）, `tabId?` | 组合键 |
| `diag` | — | 扩展自检 |

`tabId` 省略时作用于当前活动标签页。

## 3. 工作方式建议

1. 查 `tabs.list`，别假设用户停在哪个页面。
2. 读内容用 `page.text`，不要一上来抓 `page.html`（太长）。
3. 点之前先 `page.waitFor` 等元素出现，避免脚本没加载完就点空。
4. 涉及提交订单、发消息、删数据的动作，先向用户确认再做。
5. 失败时先 `GET /api/state` 看是不是扩展掉线（sleep 后重连要几秒）。

### 常见坑

- **下拉框**：`page.type` 对 `<select>` 会抛 Illegal invocation；坐标点击也可能选不中（外层是自定义元素时）。用 `page.select` 按 value 选。
- **点不中**：元素在 shadow DOM 或设计系统组件里时，用 `page.deep` 拿坐标和文字，再 `click:true`。
- **强 CSP 站点**（微软后台、部分银行）`page.eval` 会被拦，报 `unsafe-eval`，改用常规指令。
- **`edge://` 页面**（扩展管理页等）不能注入也不能截图，需用 UIA 或快捷键。

## 4. 权限与安全

- 桥只监听 `127.0.0.1`，不接受外网连接；只放行扩展来源和本机页面。
- 配对令牌一次性、存在扩展本地；随时可在控制台 `http://127.0.0.1:8787/` 撤销设备。
- 扩展只在用户显式配对后可用；用户可一键「解除配对」立即断链。
