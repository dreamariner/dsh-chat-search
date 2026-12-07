---
id: 004
type: docs
title: 裁定：不做缓存，性能问题走别的路
status: done
priority: P2
labels: [decision, performance]
created: 2026-12-06
updated: 2026-12-06
assignee: jianan
related: [001, 003]
---

# 004 · docs · 裁定：不做缓存

## 背景

`chat_search` 每次调用遍历全部会话并逐会话 `readSession`（完整反序列化 + replay 校验 + 逐事件 clone），实测 518 会话 / 210MB 日志约 20s。讨论过三类优化方案，逐个查证后结论如下。

### 方案 A：`createdAt` 时间剪枝（否决）

`SessionHeader` 只有 `createdAt`（`packages/core/session/src/types.ts:103`），全仓无 `updatedAt` / `lastEventAt` / `lastActivity` 字段。

- 方向错误的版本（`createdAt < since` 就跳过）会把「创建很早、近期活跃」的会话整体砍掉，这是最常见的会话形态
- 方向正确的版本（`createdAt > until` 才跳过）收益有限，且对 fork 会话不安全：`isSeeded: true` 的会话继承父会话事件前缀，继承事件的 `time` 可以早于本会话 `createdAt`（见 `CreateSessionOptions.seed` 文档），会误剪刚 fork 出来的会话

### 方案 B：`revision` 增量缓存（否决）

`ctx.sessionPersistence` 的 `list()` / `stat()` 返回的 `SessionPersistenceSnapshot` 带 `revision`，其构成本身含 mtime / ctime（`packages/session/session-persistence-jsonl/src/index.ts:200`）。技术上可做「revision 未变则复用上次解析结果」。

否决理由：`revision` 是 opaque token，只能回答「变没变」，回答不了「哪一段变了」。缓存要正确，必须保证「revision 相同 ⇒ 窗口内消息完全一致」这个推理在并发追加、多实例写同一目录、进程重启等情况下都成立。一旦有偏差，工具返回的是错的历史，比慢更糟。对本工具「核对某段时间的对话事实」的主用途来说，正确性不可让位。

### 方案 C：FTS 索引预筛（否决）

与 issue 001 立下的「零索引依赖，FTS 预热与否不影响正确性」定位冲突，且同样引入派生状态的一致性问题。

## 目标

把裁定固化成可被后续 Agent 读到的约束，避免同类方案被反复提出。

## 方案

- `AGENTS.md` 红线新增两条：「不做结果缓存（2026-12-06 林老师裁定）」与「性能优化不得引入缓存层」，并写明理由与已知的可行替代方向
- `README.md` 性能特征小节补一段「不缓存」，说明裁定与理由，指向 AGENTS.md

## 影响面

- 纯文档，不改代码行为
- 不触碰自守护栏

## 验收标准

- [x] `AGENTS.md` 红线记录裁定（含三条方案各自的否决理由）
- [x] `README.md` 说明对使用者可见的性能契约

## 依赖

- 前置：issue 001（工具本体与零索引依赖的定位）
- 阻塞：无

## 进度日志

- 2026-12-06  jianan  裁定并落文档（方案 A/B/C 全部否决，不引入缓存）
