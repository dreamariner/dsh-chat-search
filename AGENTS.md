# AGENTS.md · dsh-chat-search

> Agent 进仓先读本文：项目定位、目录结构、形态不变量、门禁与红线。人向的安装与使用说明在 [README.md](README.md)。

## 项目定位

@dreamariner/dsh-chat-search：Time-window chat transcript search over DSH session history。由 create-dsh-plugin 生成的 DeepSeek Harness（DSH）插件，形态：**纯 Node 半边**。

## 文档机制

- 需求与迭代跟踪：[docs/issues/AGENTS.md](docs/issues/AGENTS.md)（唯一索引 / 状态真相源，新 issue 走其工作流）
- 系统现状：[docs/wiki/00-变更日志.md](docs/wiki/00-变更日志.md)（结构变化在此留时间线）

## 目录结构

```
├── src/                # 源码
├── tests/              # 自守护栏测试（bundle 形态 / 导入纪律 / 窗口 / 扫描 / 渲染 / mtime 索引）
├── locale/             # 展示元数据（Plugin Manager / Settings 在不激活插件时经 exports 读取）
├── icon.svg            # 插件图标（聊天气泡 + 右下角搜索放大镜，透明底青蓝渐变，与 dsh-web-search-minimax 图标同一设计语言）
├── cordis.patch.yml    # 自挂载 bundle 的配置层
├── lib/                # 构建产物（不入库）
└── package.json        # manifest（files / exports / dsh 键）
```

> `scripts/` 已于 2026-11-22 迁到 `@dreamariner/dsh-ctl`（profile-add / 实例管理 / dev-hmr 全走它的子命令），本仓不再有该目录。

## 形态速记

- 单包布局：根即插件包，npm 发布 / `dsh plugin add` / `profile:add` 都以本仓为单位。
- host 半边：`src/index.ts`（manifest 三件套接线 + demo tool）与 `src/config.ts`（schemastery 配置 schema），无浏览器面。

## 常用命令

```sh
pnpm install        # 首次
pnpm build          # 构建（产物进 lib/，不入库）
pnpm test           # 自守护栏测试
pnpm typecheck
pnpm dev            # watch 重建
pnpm dev:hmr        # host 半边热重载接线（client 半边重建即热替换）
pnpm profile:add    # link: 安装进 ~/.dsh/profiles/desktop（缺依赖自动 install、装前自动构建、登记名单、自检）

# ── DSH 实例管理 ──
pnpm dsh:status     # 实例在跑与否 + 访问地址
pnpm dsh:start [前台|后台]   # 启动实例（打包版带 --inspect；启动前有构建门）
pnpm dsh:restart    # 优雅停止后重启（默认后台）
pnpm dsh:stop       # 优雅停止（inspector 自动应答退出；兜底属主圈定）
pnpm dsh:probe      # 连实例验证本插件装载且 active（pluginInventory/list）
```

## 红线

- **lib 不入库**：构建产物不进 git。gitignore 已按布局锚定（single = `/lib/`，workspace = `packages/*/lib/`）；勿改回裸 `lib/`，那会任意深度匹配误伤 `scripts/lib/` 共享模块，clone 出来的仓 build 直接挂。
- **发布面不含 src**：`files` 白名单与 `exports` 都不带源码；`./src/*` 是官方 client 包的 monorepo 内约定，独立发行插件无人消费。
- **DSH 版本锚以 `package.json` 为唯一事实源**：`engines.dsh` 与 `dshVersion` 两处必须一致，升级时同改，本文件不复述具体版本号（复述必然漂移：曾写过 rc.1 而 manifest 早已到 rc.5）。当前值用 `grep -E '"(dsh|dshVersion)"' package.json` 查。
- **依赖决策表**：peer = 外置（宿主供给同一实例，运行期共享）；dependencies = 内联自带；devDependencies = 只许 `import type`。唯一事实源是 `package.json`（`@dreamariner/dsh-ctl/manifest-deps` 派生 tsdown 三件套），源码导入纪律由 `tests/import-guard.spec.ts` 机械执行。
- **`js-yaml` + `@types/js-yaml` 是测试专用依赖**：`tests/bundle-shape.spec.ts` 用它在解析层面断言 `cordis.patch.yml` 的自挂载行。**不得为了「零依赖」把它删掉改成正则**：正则对「注释掉的挂载行」（假绿）与「行尾注释」（假红）都会误判，而该测试的全部价值就是防插件静默消失（2026-12-07 审计实测两种误判）。
- **配置键护栏靠手写 `KNOWN_KEYS`，不是 schemastery**：schemastery 的值校验很严（类型 / min / step / 根类型），但对**未知键静默通过**并原样保留在返回值里，拼错一个字母（`defaultHour` vs `defaultHours`）就等于配置不生效且无任何提示；容器 schema 不暴露 `properties`，宿主 loader 也不拒绝未知键。故新增配置项必须三处同步：`ChatSearchConfig` 接口、`Config` schema、`KNOWN_KEYS` 数组。`tests/config.spec.ts` 有一条断言锁「`Object.keys(解析结果) === KNOWN_KEYS`」，漏更新会红灯。
- **schemastery 双声明**：peer（与宿主共享实例）+ dev（精确钉本仓 typecheck），缺一会装出两份实例。
- **cordis 只许 `import type { Context }`**：dev 钉版仅服务 typecheck。值导入前必须先把 cordis 升进 peerDependencies，否则 alwaysBundle 会把它内联进产物，运行期出现第二份 cordis 实例（作用域与注册表不跨副本共享，插件静默失灵；教训源自早期插件仓的实测事故（2026-10-22）），导入护栏会拦。
- **实例固定经 `pnpm dsh:start` 启动**：打包版要带 `--inspect` 才有 inspector，Dock 直启的实例 stop / restart 管不了；启动前构建门失败会阻断（lib 不入库，没有旧产物可跑）。
- **不做结果缓存**（2026-12-06 林老师裁定）：`chat_search` 每次调用必须重新扫描会话日志，不保留跨调用的消息缓存、不做基于 `revision` 的增量复用、不落任何索引或派生存储。理由是正确性优先：会话在持续追加，任何缓存都要回答失效边界，而这里唯一的变更信号（`SessionPersistenceSnapshot.revision`）只能答「变没变」、答不了「哪一段变了」；一旦失效判断有偏差，返回的就是错的历史，比慢更糟。性能问题走别的路子（见下条），不走缓存。
- **性能优化不得引入缓存层**：`SessionHeader` 只有 `createdAt`（无更新时间），据此剪枝会误伤「创建很早、近期活跃」的会话；`isSeeded` 的 fork 会话还会携带早于 `createdAt` 的继承事件。**已落地的正确方向是 mtime 剪枝**（issue 005）：`persistence.list()` 拿 `location.path` 后 stat 取 mtime，`mtime < 窗口起点` 单向跳过整段，依据是「事件时间单调 + mtime 恒 ≥ 最后事件时间」的全量实测（545/545）。缓存类方案（含 FTS 预筛索引）一律不做。
- **mtime 剪枝是单向过滤器**：只有 `mtime < since` 才能跳过，`mtime >= since` 不代表窗口内有消息，必须照常读取。活会话（`live: true`）与无 `location` 的 pending 会话不参与剪枝。
- **行文不用破折号「——」**（zero 知识库行文规范，2026-11-01 起）。
