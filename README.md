# 多站失物招领与保管交还 · 修订版前端发布

公众公告 + 工作人员柜台的前端发布构建。本次修订解决了原发布版**公众公告导航即拉取大批柜台资源**的问题，并修正了保管归属语义（拟移交不得当作已接收）。

## 修订点

1. **公众/柜台代码分离**：原发布版 `public.js` 与 `clerk.js` 是同一文件，静态 `import` 了
   `handover.js`（交接指引，约 126 KiB）与 `inventory.js`（保管指引，约 128 KiB），导致公众打开公告
   即下载约 255.5 KiB 柜台资源。修订后：
   - `public.js` 只含允许公开的数据（公开描述 + 咨询站），不 import 任何柜台资产；
   - `clerk.js` 先校验本地角色，通过后才动态 `import('/staff-core.js')`；
   - `handover.js` / `inventory.js` 只在柜台员点击对应按钮时按需动态导入。
2. **归属语义修正**：保管事件为只追加日志，`拟移交` 与 `已确认接收` 是两条独立事件；
   查询实际归属只认 `已确认接收`，在途的拟移交不计入。
3. **公众入口信息边界**：公众页只显示公开描述与咨询站（`Blue flask · East/West service`），
   不显示实际存放地点、认领证据、工作人员指引；柜台指引资源也不会进入公众会话。
4. **限物代领核验页**（本轮新增，`/delegation.html`）：西站柜台工作面，沿用基础公告 / 馆内保管 /
   本人领取的身份边界——公众公告只显示公开描述，不链接、不加载本页与委托证据；通用柜台页仍需柜台身份。
   待远程核验资料时先占好固定版式，到达后只替换文本，布局不移动；授权依据恰好五行、在证据区内一次读完；
   同一份委托只允许交物一次，撤回与交物竞态以“最新一次查询”为准。

冻结资产 `handover.js` / `inventory.js` / `staff-reference.txt` 与题目附件字节一致
（构建时 SHA-256 校验，见 `build.mjs` 输出 `frozen-ok`）；`valid.json` / `expired.json`
也取自题目附件（同哈希校验）。`lab.json` 保留原有延迟并并入两份核验输入：
`staff-core.js` 200ms、`handover.js` 220ms、`inventory.js` 220ms、`valid.json` 650ms、`expired.json` 55ms。

## 目录结构

```
dist/            修订版发布产物（构建输出，可直接运行）
src/             发布源码（src/assets/ 为与附件一致的冻结资产）
build.mjs        发布构建：node build.mjs（零依赖，Node 22）
serve.py         静态服务：lab.json 延迟 + no-store + gzip 内容编码
tools/           浏览器复现/验证脚本（Playwright + 真实 Chromium）
verification/    浏览器记录（HAR + 指标 JSON + 分析）
Dockerfile / docker-compose.yml
```

## 本地启动

```bash
# 方式一：直接运行（Python 3.12，无第三方依赖）
python3 serve.py dist --port 8000
# 公众公告  http://127.0.0.1:8000/
# 柜台      http://127.0.0.1:8000/clerk.html
# 代领核验  http://127.0.0.1:8000/delegation.html   （西站柜台工作面，冷开即用）

# 方式二：Docker / Compose（一键）
docker compose up --build
# 公众公告  http://localhost:8000/
```

重新构建发布产物：`node build.mjs`（会校验冻结资产与题目附件的 SHA-256 一致）。

## 测试账号（本地角色模拟，无真实账号）

- **公众（游客）**：不需要任何设置，会话为空即是公众身份。
- **柜台员**：在同源会话中把 `user` 设为 `clerk` 再访问柜台页。DevTools 控制台执行：
  ```js
  sessionStorage.setItem('user', 'clerk')
  ```
  然后打开 `/clerk.html`（或在公告页设置后点击“柜台入口”），再点击页内“西站限物代领核验”
  进入 `/delegation.html`。代领核验页是西站柜台工作面，也可直接打开（对应附件样例的柜台页）；
  公众公告本身不链接、不加载该页，也不显示物主/代领人/授权依据。清除：`sessionStorage.clear()`。
  代领初始样本：物主 M01 授权 K02 代领 LF-014 一次，LF-014 在库。

## 使用流程

- **公众**：打开公告 → 输入编号（预填 `LF-014`）→ 查询 → 显示公开描述与咨询站。
- **柜台员**：柜台页显示 `LF-014 · 当前实际归属`（初始 East）：
  - `核实际原站`：显示该件实际归属；若有在途拟移交，会注明“未确认接收，不计入实际归属”；
  - `移交到 West`：按需加载交接指引（HANDOVER-012），登记一条**拟移交**，实际归属不变；
  - `确认接收`：补记**已确认接收**，实际归属变更为 West；
  - `打开保管历史`：按需加载保管指引（INVENTORY-012），并列出该件全部保管事件。
- **西站限物代领**（`/delegation.html`，西站柜台工作面）：
  - 冷开即发起首份核验（`valid.json`，650ms 延迟），页面先占好固定版式（状态行、五行证据槽、
    原物、保管状态、办理交物、回执区），资料到达后只替换文本，不动布局；
  - `查询本人委托`：重新请求有效委托（`valid.json`）；`模拟撤回并刷新`：请求撤回（`expired.json`，55ms）。
    每个查询带递增查询号，只有最新一次查询的响应可以落地；
  - 有效委托下 `办理交物`：登记一条交物回执（`W014-01 · LF-014 · K02`），保管状态转为“已交付”；
    同一份委托再点提示“委托已用”，交物记录与保管状态保持一致（刷新后由核心记录恢复）；
  - 先发有效查询、立即模拟撤回时，等较早查询回应后页面仍显示“已撤回”，`办理交物` 给出拒绝，
    保管状态仍为在库且无交物回执。

## 本题的验证方式

浏览器验证脚本使用真实 Chromium（Playwright，全局安装于 `/opt/node-22/lib/node_modules/playwright`），
每个场景均为全新浏览器上下文（空缓存），服务端 `no-store` 且按 `lab.json` 施加延迟；
脚本字节取自浏览器 Resource Timing 的 `encodedBodySize`（即压缩后响应体字节）。

```bash
# 1) 复现原始发布版异常（需先解包题目附件到 /tmp/fixture）
node tools/repro-original.mjs /tmp/fixture/dist /tmp/fixture/lab.py
#    产出 verification/original-release.har / .json

# 2) 修订版全流程验证（18 项断言，任一失败退出码非零）
node tools/verify-revised.mjs
#    产出 verification/revised-*.har / verify-summary.json

# 3) 限物代领原始样例复现（附件 dist/app.js，390×844）
node tools/repro-delegation-original.mjs /tmp/fixture/dist /tmp/fixture/lab.py
#    产出 verification/delegation-original.har / delegation-original.json

# 4) 限物代领核验页验证（33 项断言，390×844 冷开，真实 Chromium）
node tools/verify-delegation.mjs
#    产出 verification/delegation-*.har / delegation-summary.json
```

### 实际验证结论（2026-12-08，本容器内真实执行）

原始发布版（附件 `dist`，附件 `lab.py` 提供服务）：
- 空缓存打开公告并查询 `LF-014`，**第一次（公众）导航**即请求 `public.js` + `handover.js` + `inventory.js`，
  脚本响应体合计 **255.5 KiB**（无压缩传输）；游客直访 `/clerk.html` 的第二次导航再次拉取两份柜台指引。
  异常请求来自公众公告导航，根因是 `public.js` 与 `clerk.js` 为同一文件并静态导入柜台数据。
  记录见 `verification/original-release.har` 与 `verification/ANALYSIS.md`。

修订版（`dist/`，`serve.py` 提供服务，gzip 生效）——`node tools/verify-revised.mjs` 18/18 通过：
- **公众段**（空缓存开公告 → 查询 LF-014 → 结果显示，约 175ms）：实际获取脚本仅 `public.js`，
  压缩后 **714 B（0.70 KiB）≤ 28 KiB**；该段无任何柜台资产请求，页面无存放地点/认领证据/工作人员指引。
- **公众会话点柜台入口 / 直访 `/clerk.html`**：显示“此页面需要柜台身份”，且仍不请求任何柜台资产。
- **柜台冷开·只移交**（延迟生效）：请求顺序 `clerk.html → clerk.js → staff-core.js → handover.js`，
  累计脚本压缩 **8.03 KiB**（解码 134,889 B）；未请求 `inventory.js`。
  过程中：登记拟移交后归属仍为 East；`核实际原站` 显示 East 并标注拟移交不计入；确认接收后归属 West。
- **柜台冷开·移交后紧接着查历史**：请求顺序 `clerk.html → clerk.js → staff-core.js → handover.js → inventory.js`；
  从点击“打开保管历史”到指引可读 **306 ms**（墙钟；页面内自测 240.5 ms，对应 inventory.js 的 220 ms 延迟）。
- **复验**：有效柜台员移交后 `核实际原站` 为 West，保管历史含 `拟移交` 与 `已确认接收` 两条事件；
  刷新（同会话）后 West 与历史保持（归属源自保管日志）。

限物代领核验页（390×844、空缓存冷开、`serve.py` 延迟生效）——`node tools/verify-delegation.mjs` 33/33 通过：
- **冷开 → 首份核验资料稳定**：导航后 **约 0.95 s** 显示“有效”（含 `valid.json` 650ms 与脚本延迟）；
  该窗口内无近期输入布局偏移累计 **CLS = 0（0 条偏移记录，≤ 0.008）**——
  状态与证据槽位在骨架里已固定，文本替换不推动任何块。
- **资料到达前后**：交物入口位置 **top=348px / left=14px** 前后完全一致（宽 362px、高 42.5px 不变）；
  证据区占用 **158px / 5 行** 前后一致；证据列表 `scrollHeight=clientHeight=120px`，
  **五行证据在证据区内一次读完、无需区内滚动**，证据区底边 298px 位于 844px 视口内。
- **柜台页链接进入**：`/clerk.html` 内“西站限物代领核验”链接同会话直达核验页（显示“LF-014 · 在库”）。
- **有效委托交物**：点击 `办理交物` 后页面显示 “K02 已实收 LF-014”，保管状态 `LF-014 · 已交付`，
  交物记录 **仅 1 条**（`W014-01 · LF-014 · K02 · 已交物`），核心记录 1 条。
- **同一委托再点**：提示“委托已用”，交物记录仍 1 条、保管状态仍“已交付”；
  刷新后交物记录/计数/保管状态由核心记录恢复，再点仍提示已用。
- **撤回竞态**：在库初始样本 → 重发有效查询（650ms）→ 立即模拟撤回（55ms）→ 等较早有效查询回应
  （实测有效响应 +513/636ms、撤回响应 +62ms）→ 页面仍显示“已撤回”，点击交物被拒绝，保管仍为
  `LF-014 · 在库`（核心归属 East）、交物回执 0 条。
- **身份边界**：公众公告只链接 `/clerk.html`，不链接 `/delegation.html`，不请求
  `delegation.js` / `staff-core.js` / `valid.json` / `expired.json`，页面无物主/代领人/授权依据；
  游客直访 `/clerk.html` 仍显示“此页面需要柜台身份”。
- **修订前对照**：附件原始样例（`dist/app.js`）在同一视口冷开时，资料到达把交物按钮从 245.4 px
  推到 380.4 px（+135 px），CLS **0.01923**；修订页对应为 0 px 位移、CLS 0。
  记录见 `verification/delegation-original.*` 与 `verification/DELEGATION-ANALYSIS.md`。

注：本容器内无 Docker 守护进程，镜像构建未实际执行；`Dockerfile` / `docker-compose.yml` 已经静态检查，
容器启动命令与本地启动命令一致（`python serve.py dist --host 0.0.0.0 --port 8000`）。
