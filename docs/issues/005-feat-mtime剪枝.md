---
id: 005
type: feat
title: mtime 剪枝：按磁盘文件最后写入时间跳过窗口外会话
status: done
priority: P1
labels: [performance, scan]
created: 2026-12-07
updated: 2026-12-07
assignee: jianan
related: [001, 004]
---

# 005 · feat · mtime 剪枝

## 背景

`chat_search` 每次调用 `listSessions` + 逐会话 `readSession`，而 `readSession` 的成本是「整份日志反序列化 + `Session.create()` 全量 replay 校验 + 逐事件 `structuredClone`」。本机 545 会话 / 308 MB / 122711 事件，`readSession` 走满全部会话约 20s，且随会话总量线性增长。

issue 004 已裁定不做缓存（含 `revision` 增量缓存）。本 issue 走另一条路：**减少每次扫描实际读取的会话数**，不引入任何跨调用状态。

## 前提验证（实测，2026-12-07，本机 545 会话全量）

| 验证项 | 结果 |
|---|---|
| 事件 `time` 单调递增 | **545 / 545 文件零逆序**（122711 事件） |
| 最后一条事件 = 最大时间 | **545 / 545 成立** |
| 文件 mtime ≥ 最大事件时间 | **545 / 545 成立**，最小 slack = 0 ms |
| mtime 早于最后事件（危险方向） | **0 个** |

由此得到安全剪枝规则：`mtime < since` ⇒ 该会话全部事件早于窗口起点 ⇒ 整段跳过。反向不成立（`mtime >= since` 不能推出窗口内有消息），故剪枝是**单向过滤器**，其余情况一律照常读取。

剪枝后实际需读的字节量：

| 窗口 | 剪枝前 | 剪枝后文件 | 剪枝后字节 | 字节降幅 |
|---|---|---|---|---|
| 1h | 545 / 308.5 MB | 0 | 0 MB | 100% |
| 24h | 545 / 308.5 MB | 2 | 32.0 MB | 89.6% |
| 72h | 545 / 308.5 MB | 2 | 32.0 MB | 89.6% |
| 168h | 545 / 308.5 MB | 5 | 41.4 MB | 86.6% |
| 720h | 545 / 308.5 MB | 49 | 150.8 MB | 51.1% |

24h 窗口剩下的 32 MB 集中在单个 29.57 MB 的历史长会话（8351 事件 / 跨度 1405h，但最近 24h 只有 89 个事件）。该会话的 24h 边界在字节 29.28 MB 处，理论上只需读尾部 0.29 MB，但 JSONL 后端的 `handle.read(offset)` 实现是「读全量再 slice」（`session-persistence-jsonl/src/storage.ts:171-178`），无法按位置跳读，故会话内细粒度剪枝不可行。会话级剪枝已是该层能拿到的最大粒度。

## 目标

1. 时间窗扫描只读「窗口期内有活动」的会话，其余零读取跳过
2. 剪枝判断不引入跨调用状态（不违反 issue 004 的「不做缓存」裁定）
3. 剪枝失败（拿不到 mtime）时安全降级为全读，不影响正确性

## 方案

- 涉及模块：host 半边（新增 `src/persistence.ts`，改 `src/scan.ts` / `src/index.ts`）
- 改动点：
  - `src/persistence.ts`（新增）：`ctx.sessionPersistence` 的结构化视图 + `requireSessionPersistence` 运行时守卫 + `buildMtimeIndex`（`persistence.list()` 拿 `location.path`，`fs.stat` 取 mtime，有界并发默认 16）
  - `src/scan.ts`：`ScanOptions` 增 `mtimeOf?: Map<string, number>`；循环内 `readSession` 之前做 `mtime < since` 剪枝并累计 `pruned`；新增 `isTimeSorted` 守卫与单调性快路径（越过 `until` 立即 break，窗口前的旧事件跳过文本提取）
  - `src/index.ts`：`inject` 加 `sessionPersistence`；execute 里先建 mtime 索引再扫描；日志加剪枝计数
- 关键技术决策：
  - **为什么必须 `inject: 'sessionPersistence'`**：`sessionQuery.listSessions()` 返回的 `SessionRecord` 只有 `header` / `live` / `persisted` / `formatStatus`，把 `location` 与 `revision` 都剥掉了，拿不到文件路径就无法在读取前 stat。`persistence.list()` 是上游为「派生只读视图」设计的正规接口（`stat` 文档明写 "It exists for derived read-model caches keyed off stat/list"）
  - **为什么不用 `createdAt`**：`SessionHeader` 无更新时间字段（全仓无 `updatedAt` / `lastEventAt`），且 `isSeeded` 的 fork 会话继承事件时间可早于 `createdAt`，两个方向都不安全
  - **为什么不是缓存**：每次调用重新 `list()` + 重新 stat + 重新 `readSession`，不跨调用复用任何解析结果，无失效判断
  - **单调性快路径加守卫**：提前 break 依赖时间单调，而上游未文档承诺，故每次先 O(n) 整数比较验证；不满足时退回全量过滤，保证上游行为变化不会静默丢数据
  - **有界并发 stat**：545 个文件串行 stat 会产生明显延迟，并发 16 平衡吞吐与句柄占用

## 影响面

- 只读工具，不写任何状态，无数据迁移
- 新增运行期服务依赖 `ctx.sessionPersistence`（`dsh-base` 自带的 JSONL 后端，见 `packages/bundle/base/cordis.patch.yml:138`）；非 JSONL 后端若无 `location`，自动降级为不剪枝
- 输出格式不变（`pruned` 只进日志，不进模型可见输出）
- 不触碰自守护栏

## 验收标准

- [x] `pnpm test && pnpm typecheck` 全绿（48 用例，新增 10 条：剪枝跳过且不调 readSession、mtime 等于起点不剪、无索引不剪、单调快路径 break 位点、非单调退回全量、索引构建的 location 缺失 / stat 失败 / NaN 兜底、并发上限）
- [x] `pnpm build` 通过（lib/index.js 17.13 kB）
- [x] 实例重启后探针 active
- [x] README 性能特征更新，写明剪枝依据与实测数据

## 依赖

- 前置：issue 001（工具本体）
- 冲突规避：issue 004（裁定不做缓存，本方案不违反）

## 进度日志

- 2026-12-07  jianan  全量实测验证单调性与 mtime 关系，实现剪枝，测试与构建通过
