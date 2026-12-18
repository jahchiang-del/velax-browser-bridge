VELAX BROWSER BRIDGE  v0.4.0
5 位配对码授权 · 只连 127.0.0.1 · 发布者 velax.space
=====================================================

把你自己那个已经登录好一堆网站的浏览器，借给任何 AI 用。
（没有 AI 也能当普通遥控器：扩展 + 本地桥，用 HTTP 发指令即可。）

这个压缩包里有两样东西：

  extension\   浏览器扩展（Edge / Chrome / 任何 Chromium 109+）
  server\      本地桥（Node.js），扩展主动连它
  mcp\         MCP 服务器（给 Claude Desktop / Cursor / Cline 等用）
  SKILL.md     给模型看的指令说明书，可直接当 system prompt


一、三步跑通

  1) 起本地桥
     双击 start-bridge.cmd
     或在本目录执行：  cd server  &&  node server.js
     看到「Velax Browser Bridge 已启动」即可。

  2) 装扩展
     打开 edge://extensions （或 chrome://extensions）
     右上角打开「开发人员模式」
     点「加载解压缩的扩展」，选本目录下的 extension 文件夹
     （商店版可直接搜索 "Velax Browser Bridge" 安装）

  3) 配对：AI 放码，你填码
     你对 AI 说一句「连一下我的浏览器」，AI 会调桥的 /api/code，
     屏幕角落弹出 5 位大字码 + 倒计时；
     点工具栏的 Velax 图标，把 5 位敲进 5 个格子，点「配对并激活」；
     弹窗显示「配对成功」即完成，AI 立刻可用。

     没有 AI 也可以自己取码：浏览器打开 http://127.0.0.1:8787/ ，
     点「生成配对码」。

  需要 Node.js 18 或更新版本。server\node_modules 已内置 ws，无需联网安装。


二、清除令牌 / 撤销授权

  扩展侧：点弹窗「解除配对」
          令牌从 chrome.storage.local 删除，立刻回到未配对状态

  桥侧：  http://127.0.0.1:8787/ →「已授权设备」→ 点「撤销」
          被撤销的连接立即断开，旧令牌再用会被拒绝（4001）

  一把清干净（Windows PowerShell）：
      Remove-Item -LiteralPath "$env:USERPROFILE\.velax-bridge\devices.json" -Force
      然后在扩展弹窗点「解除配对」

  说明：devices.json 里只有令牌的 SHA-256 哈希，没有明文令牌；
        扩展里也不显示配对码，只负责填写，码不会留在网页里。


三、能干哪些事（0.4.0）

  标签页：列表 / 新建 / 关闭 / 切换
  导航：  打开网址 / 前进 / 后退 / 刷新
  读取：  正文文本 / HTML / 页内查找
  交互：  点击 / 填表 / 下拉框选值 / 滚动 / 等元素
  兜底：  穿透 shadow DOM 深度查询、页面内执行 JS
  其他：  可见区域截图、浏览器级快捷键（Control+L 等）

  新增（0.4.0）：
    · 原生下拉框现在能直接按值选（此前会报 Illegal invocation）
    · 穿透 shadow DOM 的深度查询，返回文字与坐标，可指定点第几个
    · 页面内执行 JS 作为兜底（强 CSP 站点会被浏览器拦，属正常）


四、安全边界

  · 桥只监听 127.0.0.1，不进公网
  · 配对码一次性、10 分钟过期、错 5 次锁 60 秒
  · 带 Origin 的网页请求一律拒绝：任意网站都无法从你的浏览器里连上这个桥
  · 令牌等于操作浏览器的权限，别贴进聊天记录、别提交进仓库
  · 扩展权限较宽（所有站点 + debugger），只装在自己电脑上，别共享浏览器配置


五、验证与排错

  桥状态：   http://127.0.0.1:8787/health
  配对码重发：控制台点「重新生成」，或让 AI 重新放码
  连不上：   确认 start-bridge.cmd 窗口没关；端口被占就设 BRIDGE_PORT 再启动
  注入失败： 扩展装好前已打开的标签页需要刷新一次
  快捷键无效：该标签页正被 DevTools 占用时会拒绝附加
  下拉框选不中：用 page.select 按值选，别用坐标点
  截图空白：edge:// 开头的页面禁止截图，属浏览器限制


六、版本

  0.4.0  新增下拉框选值、shadow DOM 深度查询、页面内 JS；MCP 工具扩到 21 个
  0.3.0  5 位一次性配对码，AI 放码、用户在扩展填码；弹窗带倒计时
  0.2.0  6 位配对码授权；来源守卫；设备库只存哈希；撤销即断
  0.1.x  手工填固定令牌（已废弃）

发布者：velax.space        下载页：https://www.velax.space/browser-bridge/
