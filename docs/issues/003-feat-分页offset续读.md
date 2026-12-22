---
id: 003
type: feat
title: chat_search 分页：offset 参数 + footer 续读指令
status: done
priority: P2
labels: [tool, format]
created: 2026-12-04
updated: 2026-12-04
assignee: jianan
related: [001, 002]
---

# 003 · feat · chat_search 分页

## 背景

issue 001 的 `limit` 是单向截断，截断标记只写 `… (truncated at 200 messages)`，有两个缺陷：

1. **不报总量**：切在 200 条，但总共 470 还是 210 条，模型无从判断该不该继续读。
2. **无续读手段**：没有 `offset` / `cursor`，只能换窗口重查；而滚动窗的 `now` 在动，重查拿到的是另一个结果集。

`limit` 维度的问题与 issue 002 修掉的单条截断属同一类：可见性不足 + 无逃生口。

## 目标

对齐 DSH 同仓生态的既有约定（`packages/fs/tool-fs/src/read-render.ts:156` 的 fs read 工具），让模型用熟悉的分页语义续读：

```
(Showing lines 1-2000 of 8431. Use offset=2001 to continue.)
(End of file - total 8431 lines)
```

`chat_search` 对应形态：

```
(Showing messages 1-200 of 470. Use offset=201 to continue.)
(End of transcript - total 470 messages)
```

## 方案

- 涉及模块：host 半边（`src/format.ts` / `src/index.ts`）
- 改动点：
  - `src/format.ts`：`RenderOptions` 增 `offset`（1 基）；重写 `renderTranscripts` 的分页循环：先算 `total`，校验 `offset <= total`（越界抛错，不静默返回空页），按全局展平序号切出 `[from, to)` 区间，逐会话算交集；会话被切开时头部标 `messages 3-4 of 6`，未切保持 `N messages`；末尾恒输出 footer
  - `src/index.ts`：schema 增 `offset`（description 明写「1 基 / 跨会话展平计数 / 只在同一窗口内有效」）；入参守卫要求正整数；渲染时传 `offset: args.offset ?? 1`
- 关键技术决策：
  - **offset 计数口径 = 全局消息序号（A 方案）**：所有会话按现有输出顺序展平后数。比复合游标 `(session_id, seq)` 实现简单、与输出顺序天然一致；代价是换窗口后序号漂移，故参数描述与 README 都明写「续读必须重复窗口参数」。主场景「回顾最近 24 小时」窗口内续读足够；精确位置用 `session_id` 收窄更合适
  - **footer 恒输出**：即使一页读完也给 `(End of transcript - total N messages)`，模型能确认自己看到了完整实录，而不是靠「没有截断标记」来推断
  - **offset 越界抛错**：静默返回空页会让模型以为「窗口里就这么多」，与 issue 002 修掉的「截断标记不携带信息」是同一类坑
  - **会话头区分整段 / 分段**：分页切开会话时不能还写 `6 messages`（会误导为本页有 6 条）

## 影响面

- 只读工具，不写任何状态，无数据迁移
- 输出格式变更：原 `… (truncated at 200 messages)` 退役，改为 footer 两态（续读 / 结束）。精确匹配旧文本的调用方需注意（实测无此依赖）
- 不触碰自守护栏

## 验收标准

- [x] `pnpm test && pnpm typecheck` 全绿（38 用例，新增 4 条：footer 续读指令、完整读完 end 标记、跨会话展平 offset、会话被切开时的区间头部；越界抛错并入用例）
- [x] `pnpm build` 通过（lib/index.js 14.28 kB）
- [x] README 增「分页」小节（footer 形态 + 重复窗口参数的纪律）；CHANGELOG 留行

## 依赖

- 前置：issue 001（工具本体）、issue 002（单条截断标记形态）
- 阻塞：无

## 进度日志

- 2026-12-04  jianan  创建并实现，测试与构建通过
