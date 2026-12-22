---
id: 002
type: feat
title: 单条截断增强：配置化 / 带总量标记 / 码点安全 / full_text 全文开关
status: done
priority: P2
labels: [tool, format]
created: 2026-12-03
updated: 2026-12-03
assignee: jianan
related: [001]
---

# 002 · feat · 单条截断增强

## 背景

issue 001 落地的 `chat_search` 对单条消息硬编码截断 500 字（`src/format.ts` 的 `MESSAGE_MAX_LENGTH` 模块常量），存在四个缺口：

1. **标记不携带信息量**：截断只留一个 `…`，模型无法判断被砍掉多少，无法决定要不要回原会话读全文。
2. **硬编码不可配**：不像 `timezone` / `defaultHours` / `maxLimit` 那样进配置面。「核对某段对话的事实」场景下 500 会砍掉关键结论，用户无法调整。
3. **UTF-16 码元切分**：`slice(0, 500)` 按码元切，emoji 等增补平面字符占两个码元，切在边界上会留下孤立代理项，渲染成 U+FFFD。
4. **无全文逃生口**：需要精确措辞时没有参数可以拿全文。

另外可见性不对等：`limit` 砍消息留 `… (truncated at N messages)`，单条砍只留 `…`，容易被误认为实录完整。

## 目标

1. 截断标记带原文总长，模型能自我判断信息缺口大小
2. 单条上限进配置 schema（`maxMessageLength`），默认 500
3. 码点安全切分，不破坏 emoji
4. 新增 `full_text` 参数，需要时输出全文

## 方案

- 涉及模块：host 半边（`src/config.ts` / `src/format.ts` / `src/index.ts`）
- 改动点：
  - `src/config.ts`：新增 `maxMessageLength`（`z.number().step(1).min(1).default(500)`），`KNOWN_KEYS` 同步
  - `src/format.ts`：新增导出 `truncateText(text, maxLength)`，按 `Array.from` 码点切；`RenderOptions` 增 `maxMessageLength: number | null`（`null` = 不截断）；截断标记改为 `… (truncated, N chars total)`，N 按码点计
  - `src/index.ts`：工具 schema 增 `full_text: boolean`；`execute` 增布尔类型守卫；渲染时 `full_text === true ? null : config.maxMessageLength`
- 关键技术决策：
  - **`null` 而非 `Infinity` 表示不截断**：类型面显式区分「无上限」与「某个大数」，读代码时意图清楚
  - **总量标记用码点数而非字节数**：与截断单位一致，避免两套计数口径
  - **`full_text` 默认关闭**：模型可能滥用它把上下文撑爆，默认安全优先；参数描述里明写代价

## 影响面

- 只读工具，不写任何状态，无数据迁移
- 默认行为变更：截断标记文本从 `…` 变为 `… (truncated, N chars total)`，已有调用方若精确匹配旧文本需注意（实测无此依赖）
- 不触碰自守护栏

## 验收标准

- [x] `pnpm test && pnpm typecheck` 全绿（34 用例，新增 4 条：可配上限、full_text 全文、恰好等于上限不截断、码点安全切分）
- [x] `pnpm build` 通过（lib/index.js 13.04 kB）
- [x] README 参数表与配置项同步；CHANGELOG 留行

## 依赖

- 前置：issue 001
- 阻塞：无

## 进度日志

- 2026-12-03  jianan  创建并实现，测试与构建通过
