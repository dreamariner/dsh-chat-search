# Wiki 首页

> 项目当前状态的权威手册，只写已经实现的事实。历史与过程看 [docs/issues/](../issues/AGENTS.md)，版本变更看 [CHANGELOG.md](../../CHANGELOG.md)。

## 系统概述

`@dreamariner/dsh-chat-search` 是 DeepSeek Harness（DSH）的纯 Node 半边插件，提供 `chat_search` 工具：按时间窗扫描会话历史，输出仅含真人发言与助手回复的 slim 聊天实录。数据源走官方 `ctx.sessionQuery` seam，按会话 JSONL 文件 mtime 做无状态单向剪枝，不缓存、不落索引。

## 用户手册

| 页面 | 说明 | 读者 |
|---|---|---|
| [README.md](../../README.md) | 安装、工具参数、分页、配置项与发布说明 | 用户、贡献者 |

## 开发手册

| 页面 | 说明 | 读者 |
|---|---|---|
| [AGENTS.md](../../AGENTS.md) | 项目边界、目录结构、命令、红线与不变量 | Agent、开发者 |
| [docs/issues/AGENTS.md](../issues/AGENTS.md) | issue 索引与工作流 | Agent、开发者 |
| [CHANGELOG.md](../../CHANGELOG.md) | 版本级变更记录 | 用户、贡献者 |

## 维护规则

- 只记录已实现状态，用现在时。
- 行为、接口、配置、操作方式变化时，同一次改动内更新本页或对应文档。
- 决策过程与实测数据留在 `docs/issues/`，本页只做导航与现状概述。
