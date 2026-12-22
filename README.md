# @dreamariner/dsh-chat-search

Time-window chat transcript search over DSH session history（由 create-dsh-plugin 生成的 DeepSeek Harness 插件，形态：**纯 Node 半边**）。

本仓是**单包布局**：根即插件包，构建、发布、安装都以本仓为单位。lib/ 是构建产物，不进 git。
完整手册见 [docs/wiki/index.md](docs/wiki/index.md)，版本变更见 [CHANGELOG.md](CHANGELOG.md)，开发与协作规则见 [AGENTS.md](AGENTS.md)。

## 工具：chat_search

按时间窗检索全部会话历史，输出 slim 聊天实录：仅真人发言（`source.kind = user`）与助手回复的原文；框架注入上下文（agent 指令、运行时上下文、记忆召回快照、定时投递等）一律过滤。`origin === 'subagent'` 的子代理会话整段跳过（委派执行现场，不是人的聊天，与官方 `tool-session-list` 同口径）；fork / side / rewind 等 seeded 会话只取 `inheritedEventCount` 之后的**自有事件**，继承前缀属于父会话，不会重复计入。数据源走官方 `ctx.sessionQuery` seam（活会话优先、物理编码透明、路径零手拼），单会话读取失败跳过并在输出末尾留痕，不拖垮整轮扫描。

> **来源语义边界**：`source.kind === 'user'` 是「人类发言」的主口径，但不保证零例外。DSH 里少数可选插件（plan-mode 的 steer、command-goal 附件提示、experimental timeline 通知、子代理浏览器 prompt）也会用 `kind: 'user'` 写入非真人文本。本插件按 `kind === 'user'` 过滤，同时靠跳过 `origin === 'subagent'` 剔除子代理会话；其余例外均属可选插件或用户主动命令，当前未挂载，故不额外扩大过滤，避免误伤既有事实来源与调用方。

| 参数 | 默认 | 说明 |
|---|---|---|
| `hours` | 配置 `defaultHours`（24） | 滚动时间窗；`start`/`end` 任一给出时忽略 |
| `start` / `end` | 无 | 窗口端点，半开区间 `[start, end)`；`YYYY-MM-DD` 或 `YYYY-MM-DD HH:mm`（按配置时区解释），带时区后缀的 ISO 按后缀解析；`end` 缺省回落 now，`start` 缺省回落 `now - hours` |
| `session_id` | 无 | 会话 id 子串过滤，纯过滤项，可与时间参数自由组合 |
| `offset` | 1 | 起始消息序号（1 基）。所有会话按输出顺序展平后计数，续读用 footer 给出的 offset |
| `limit` | 100 | 一页最大消息条数（夹在配置 `maxLimit` 内） |
| `full_text` | false | 单条消息输出全文，不做截断。只在精确措辞重要时用，长回复会显著增加上下文占用 |

### 分页

输出末尾恒有一行 footer，与 DSH `read` 工具的续读约定同款：

```
(Showing messages 1-100 of 470. Use offset=101 to continue.)
(End of transcript - total 470 messages)
```

续读时把 footer 给的 `offset` 带回去，**并原样重复时间窗口参数**（`offset` 只在同一窗口内有效：滚动窗的 `now` 在动，不重复窗口就会读到漂移后的结果集）。`offset` 超出窗口内总数时直接报错，不静默返回空页。

单条消息默认截断到 `maxMessageLength` 码点（默认 500），截断时标记带原文总长（`… (truncated, 3240 chars total)`），便于判断是否需要回原会话读全文。切分按码点进行，不会切坏 emoji 等增补平面字符。

配置项：`timezone`（默认 `Asia/Shanghai`，同时用于无后缀入参解释与时间戳渲染）、`defaultHours`（默认 24）、`maxLimit`（默认 2000）、`maxMessageLength`（默认 500）。

**配置键必须精确匹配**，写错键名会在装载期直接报错并列出可用键（例如 `defaultHour: 12` 会得到 `配置含未知键：defaultHour；可用键：timezone, defaultHours, maxLimit, maxMessageLength`）。之所以宁可直接失败：schemastery 对未知键是静默通过的，拼错一个字母就会让配置不生效且毫无提示。

性能特征：解析成本只落在「窗口期内有活动的会话」上（mtime 剪枝），不再随会话总量线性增长。剪枝依据经全量实测验证（本机 545 会话 / 122711 事件，2026-12-21 复核 551 会话 / 126400 事件）：事件时间跨文件零逆序，文件 mtime 恒 ≥ 最后事件时间（最小 slack 0 ms），故 `mtime < 窗口起点` 可整段跳过。剪枝只对 `location.kind === 'jsonl'` 的按会话落盘后端生效（SQLite 等共享后端自动退化为全读），且**活会话（`live: true`）不参与剪枝**（内存事件可能尚未 flush，文件不是完整上界）。实测 24h 窗口下需真读的文件从 545 个降到 2 个（字节量降 89.6%），1h 窗口降到 0 个。工具超时 120s，`exec.signal` 透传到索引构建与扫描：索引中止时等在途 stat 收尾后再抛错，扫描中止抛出取消错误、不返回部分结果（`readSession` 本身不接受 signal，单会话读取需自然结束）。若需要关键词全文检索，用宿主自带的会话检索（`ctx.sessionQuery` 的 `searchSessions`/`searchEvents`，需挂载 FTS 后端），本工具专注无关键词的时间窗实录。

**不缓存**：每次调用都重新扫描会话日志，不保留跨调用的消息缓存，也不落任何索引或派生存储。会话在持续追加，唯一的变更信号（`SessionPersistenceSnapshot.revision`）只能回答「变没变」、答不了「哪一段变了」，一旦失效判断有偏差就会返回错的历史。宁可慢，不给可能过时的答案（2026-12-06 裁定，见仓内 AGENTS.md 红线）。mtime 剪枝是无状态的只读判断，不属于缓存：每次调用都重新 stat、重新读取，不跨调用复用任何解析结果。

## 安装

**想用**（npm）：

- headless 环境：`dsh plugin --profile <name> add @dreamariner/dsh-chat-search`（官方 reconcile 登记名单）
- desktop 应用：Plugin Manager 里直接装
- 或统一一条命令：`pnpm profile:add --npm`（同下，多一层自检）

**想改**（本地源码态）：

```sh
pnpm profile:add          # link: 本仓装进 ~/.dsh/profiles/desktop；缺依赖自动 install、装前自动构建
pnpm profile:add --remove # 反向卸载（含名单清理）
```

脚本依次做：缺依赖先 `pnpm install`；构建本包（lib/ 不入库，link: 安装不触发 pnpm
lifecycle）；`pnpm add <spec> --dir <profile>`；把包名幂等追加进 profile
`package.json` 的 `dsh.profile.bundles`（DSH 只认这份名单，裸 `pnpm add` 不登记 =
插件静默不挂载）并钉 packageManager；realpath 自检 manifest 带 `dsh.bundle`、包名
一致、入口产物存在。装完**重启实例一次**生效。

> 手动等价：`pnpm add <spec> --dir <profile>` 后，把 `@dreamariner/dsh-chat-search` 补进
> profile `package.json` 的 `dsh.profile.bundles` 数组。

## DSH 实例管理

```sh
pnpm dsh:status     # 实例在跑与否 + 访问地址
pnpm dsh:start      # 启动实例（启动前构建门：构建失败阻断启动）
pnpm dsh:restart    # 优雅停止后重启（默认后台）
pnpm dsh:stop       # 优雅停止
pnpm dsh:probe      # 连实例验证本插件装载且 active
```

纪律：实例固定经 `dsh:start` 启动（脚本给打包版带 `--inspect` 并等就绪）；Dock 直启的
实例没有 inspector，stop / restart 管不了。环境变量：`DSH_HOME` / `DSH_PROFILE` /
`DSH_LOG` / `DSH_DESKTOP_APP` / `DSH_DESKTOP_FORM`（=dev 需 `DSH_CHECKOUT`）。

## 开发

```sh
pnpm install
pnpm dev           # watch 构建：保存即重建 lib/
pnpm dev:hmr       # host 半边热重载接线（见下）
pnpm test          # vitest run
pnpm typecheck     # tsc --noEmit
pnpm build         # 单次构建
```

- **pnpm dev:hmr**：把本包 `lib/` 注册进本机 home patch（`$DSH_HOME/cordis.patch.yml`）
  的 hmr watch 根。**注册后需重启实例一次**，之后的 host 半边改动随 `pnpm dev`
  重建即时热重载（免重启、PID 不变）。`--remove` 注销注册。

## 发布

```sh
pnpm publish   # prepare 自动构建 lib/ 再打包；scoped 包已配 access=public
```

发布前检查：`pnpm test`、`pnpm typecheck`、`pnpm build` 全绿，`pnpm pack --dry-run`
确认只含发布面文件，`npm whoami` 确认登录有效。`locale/*.json` 文案与 `icon.svg`
图形已在位（Plugin Manager 与 Settings 会展示它们）。发版时把 [CHANGELOG.md](CHANGELOG.md)
的 `[Unreleased]` 段落改成新版本号与日期。

## 结构

```
CHANGELOG.md        版本级变更记录（面向使用者，随 npm 包发布）
src/index.ts        宿主半边入口（apply + inject + Config；注册 chat_search 工具）
src/config.ts       配置 schema（schemastery，peer 共享宿主实例）
src/window.ts       时间窗解析（时区解释、start/end 优先级）
src/session-query.ts  ctx.sessionQuery 的结构化视图与运行时守卫
src/persistence.ts  ctx.sessionPersistence 的结构化视图 + mtime 索引（扫描剪枝依据，仅 jsonl 位置）
src/scan.ts         全会话扫描与 slim 对话提取（真人发言过滤、subagent 跳过、fork 自有切片、mtime 剪枝、单调性快路径）
src/format.ts       实录渲染（时区呈现、截断、分页 footer、空窗口文案）
cordis.patch.yml    自挂载 bundle patch
locale/*.json       展示元数据（meta.title / meta.description）
icon.svg            插件图标（≤ 256 KiB）
tests/              bundle 形态守卫 / 导入纪律 / 窗口 / 扫描 / 渲染 / 配置 / mtime 索引 / 入口守卫用例
@dreamariner/dsh-ctl/manifest-deps  依赖策略单一来源（不变式 I1/I2，tsdown 配置引用）
```

## 依赖纪律（不变式，改动前必读）

名单只写在 `package.json` 一处，`tsdown.config.ts` 从它派生：

- `peerDependencies`（schemastery 等）＝宿主供给同一实例 → 构建外置；
- `dependencies` ＝插件自带 → 构建内联；
- `devDependencies` ＝只许 `import type`（类型源，dev 精确钉版本）。


## 后续要加插件 / 升级成 full？

本仓是单包布局；追加第二个插件或长出 typert 双端时，用脚手架对既有仓重排
（profile 里的旧 link 安装会自动迁移）：

```sh
npx @dreamariner/create-dsh-plugin add <包名> --type host|client|full --dir <本仓路径>
```
