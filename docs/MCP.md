# 接进任意 AI 客户端

Velax Browser Bridge 有两条接入方式，选一条即可：

- **MCP（推荐）**：任何支持 MCP 的客户端，配一段 JSON 就能用，无需写代码。
- **HTTP**：任何能发 HTTP 的 Agent / 脚本，直接 `POST /cmd`。

---

## 一、MCP 方式

先装桥（见 README「安装」），确认 `http://127.0.0.1:8787/health` 返回 `ok: true`。
MCP 服务器是零依赖单文件：`mcp/server.js`，只需要 Node 18+。

### Claude Desktop

配置文件位置：

- Windows：`%APPDATA%\Claude\claude_desktop_config.json`
- macOS：`~/Library/Application Support/Claude/claude_desktop_config.json`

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

### Cursor

`~/.cursor/mcp.json`（或项目内 `.cursor/mcp.json`），内容同上。

### Cline / Continue / 其它

任何"Command (stdio)"类型的 MCP 配置都填：

- Command：`node`
- Args：`C:\VelaxBridge\mcp\server.js`

### 自定义端口

桥不是 8787 时，给 MCP 加环境变量：

```json
{
  "mcpServers": {
    "velax-browser": {
      "command": "node",
      "args": ["C:/VelaxBridge/mcp/server.js"],
      "env": { "VELAX_BRIDGE_URL": "http://127.0.0.1:9000" }
    }
  }
}
```

### MCP 暴露的工具（18 个）

`browser_status`、`pair_request`、`browser_list_tabs`、`browser_new_tab`、`browser_close_tab`、
`browser_activate_tab`、`browser_navigate`、`browser_back`、`browser_forward`、`browser_reload`、
`browser_read_page`、`browser_find`、`browser_click`、`browser_type`、`browser_scroll`、
`browser_wait_for`、`browser_screenshot`、`browser_press_keys`

模型第一次用会先 `browser_status`；没配对就 `pair_request` 拿码让用户填。

---

## 二、HTTP 方式

```bash
# 状态
curl http://127.0.0.1:8787/api/state

# 放码（会弹小窗，响应里也带 code）
curl -X POST http://127.0.0.1:8787/api/code

# 读当前页正文
curl -X POST http://127.0.0.1:8787/cmd \
  -H "Content-Type: application/json" \
  -d '{"cmd":"page.text","params":{}}'
```

任何语言、任何 Agent 框架都行；把 `http://127.0.0.1:8787/cmd` 当成一个"能操作浏览器"的函数即可。

---

## 三、给 Agent 的说明书

仓库根目录 `SKILL.md` 是可直接投喂给模型的技能文件：写清了怎么检测状态、怎么放码、每条指令的参数、以及操作纪律（先用 `page.text` 读、点之前 `page.waitFor`、破坏性动作先问用户）。

放进你的 skill / tool 目录，或者直接作为 system prompt 的一部分。
