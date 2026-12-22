# Changelog

本文件只记**发出去的版本相对上一版变了什么**，格式遵循
[Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，版本号遵循
[语义化版本](https://semver.org/lang/zh-CN/)。

三处文档分工，别写串：

| 想知道 | 看哪里 |
|---|---|
| 这个版本变了什么 | 本文件 |
| 这个插件现在怎么用、有什么限制 | [README.md](README.md) |
| 某个决定当时为什么这么定 | `docs/issues/`（每条一个 issue） |

## [Unreleased]

## [0.1.0] - 2026-12-23

### Added

- 首发：`chat_search` 工具（DSH 插件，纯 Node 半边，自挂载 bundle 形态）。按时间窗检索全部会话历史，输出仅含真人发言（`source.kind = user`）与助手回复原文的 slim 聊天实录，框架注入上下文（agent 指令、运行时上下文、记忆召回快照、定时投递等）一律过滤；数据源走官方 `ctx.sessionQuery` seam，物理编码透明 (#001)
- 时间窗参数：滚动窗 `hours`（默认取自配置 `defaultHours`，24）与显式窗 `start` / `end`（半开区间 `[start, end)`，支持 `YYYY-MM-DD`、`YYYY-MM-DD HH:mm` 与带时区后缀的 ISO）；`session_id` 子串过滤；`limit`（默认 100，夹在 `maxLimit` 2000 内）/ `offset`（1 基）分页；`full_text` 全文开关 (#001, #002, #003)
- 配置项：`timezone`（默认 `Asia/Shanghai`）、`defaultHours`（24）、`maxLimit`（2000）、`maxMessageLength`（500）；配置键必须精确匹配，拼错键名（如 `defaultHour`）在装载期报错并列出可用键 (#002, #006)
- 单条消息默认截断到 `maxMessageLength` 码点，标记带原文总长（`… (truncated, N chars total)`），按码点安全切分，不破坏 emoji (#002)
- 分页 footer 对齐 DSH fs read 约定：`(Showing messages 1-100 of 470. Use offset=101 to continue.)` / `(End of transcript - total 470 messages)`；会话被分页切开时头部标 `messages 3-4 of 6`；`offset` 超出窗口内总数时报错 (#003)
- 性能：`inject` 声明 `sessionPersistence`，用按会话 JSONL 文件 mtime 做单向剪枝（`mtime < 窗口起点` 整段跳过），24h 窗口需真读的会话从 545 降到 2；事件时间单调性守卫 + 越窗提前 break (#005)
- 查询兼容性口径：`origin === 'subagent'` 会话整段跳过；fork / side / rewind 等 seeded 会话从 `inheritedEventCount` 之后只取自有事件；活会话（`live: true`）不参与 mtime 剪枝；mtime 索引只收 `location.kind === 'jsonl'`；`exec.signal` 透传到索引构建与扫描，超时或取消时在会话边界中止 (#007)
- 兼容性：需要 DSH `>=0.3.0-rc.1 <0.4.0-0`；DSH 0.3.0-rc.3 起内置 chat 预设只留 `web_search` / `web_fetch`，`chat_search` 仅在标准模式可用；不缓存、不落索引或派生存储，每次调用重新扫描；`source.kind === 'user'` 是「人类发言」主口径但不排除少数可选插件的非真人文本 (#004, #007)
