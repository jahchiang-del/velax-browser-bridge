VELAX BROWSER BRIDGE  v0.2.0
6 位配对码授权 · 只连 127.0.0.1 · 发布者 velax.space
=====================================================

这个压缩包里有两样东西：

  extension\   浏览器扩展（Edge / Chrome / 任何 Chromium 109+）
  server\      本地桥（Node.js），扩展主动连它


一、三步跑通

  1) 装扩展
     打开 edge://extensions （或 chrome://extensions）
     右上角打开「开发人员模式」
     点「加载解压缩的扩展」，选本目录下的 extension 文件夹

  2) 起本地桥
     双击 start-bridge.cmd
     或在本目录执行：  cd server  &&  node server.js
     终端会打印 6 位配对码，例如：  配对码：4 8 2 9 1 3
     也可以浏览器打开 http://127.0.0.1:8787/ 看大字版和倒计时

  3) 配对
     点工具栏的扩展图标，把 6 位数字敲进去（支持粘贴），点「配对并激活」
     状态变绿即完成；这 6 位码随即作废，扩展换到一张长期令牌

  需要 Node.js 18 或更新版本。server\node_modules 已内置 ws，无需联网安装。


二、清除令牌 / 撤销授权

  扩展侧：点弹窗「解除配对」
          令牌从 chrome.storage.local 删除，立刻回到未配对状态

  桥侧：  http://127.0.0.1:8787/ →「已授权设备」→ 点「撤销」
          被撤销的连接会立即断开，旧令牌再用会被拒绝（4001）

  一把清干净（Windows PowerShell）：
      Remove-Item -LiteralPath "$env:USERPROFILE\.velax-bridge\devices.json" -Force
      然后在扩展弹窗点「解除配对」

  说明：devices.json 里只有令牌的 SHA-256 哈希，没有明文令牌。


三、安全边界

  · 桥只监听 127.0.0.1，不进公网
  · 配对码一次性、10 分钟过期、错 5 次作废并锁 60 秒
  · 带 Origin 的网页请求一律拒绝：任意网站都无法从你的浏览器里连上这个桥
  · 令牌等于操作浏览器的权限，别贴进聊天记录、别提交进仓库


四、验证与排错

  桥状态：   http://127.0.0.1:8787/health
  配对码重发：控制台点「重新生成」
  连不上：   确认 start-bridge.cmd 窗口没关；端口被占就设 BRIDGE_PORT 再启动
  注入失败： 扩展装好前已打开的标签页需要刷新一次
  快捷键无效：该标签页正被 DevTools 占用时会拒绝附加


五、版本

  0.2.0  6 位配对码授权；来源守卫；设备库只存哈希；撤销即断
  0.1.x  手工填固定令牌（已废弃，勿再使用）

发布者：velax.space        下载页：https://www.velax.space/browser-bridge/
