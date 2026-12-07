// 渲染：把扫描结果画成纯文本实录。时间一律按配置时区渲染（纯 toISOString 会
// 让凌晨触发的定时任务看到 UTC 的「昨天」，与当天日期错位）。

import type { ScanResult } from './scan.ts'

/**
 * 按码点截断（不用 slice 切 UTF-16 码元：emoji 等增补平面字符占两个码元，
 * 切在边界上会留下孤立代理项，渲染成 U+FFFD）。
 *
 * 截断标记带原文总长：模型据此判断信息缺口有多大、要不要回原会话读全文。
 */
export function truncateText(text: string, maxLength: number): { text: string; truncated: boolean; total: number } {
  const chars = Array.from(text)
  if (chars.length <= maxLength) return { text, truncated: false, total: chars.length }
  return { text: chars.slice(0, maxLength).join(''), truncated: true, total: chars.length }
}

/** 按配置时区把 epoch 毫秒渲染成 YYYY-MM-DD HH:mm。 */
export function formatFull(ts: number, timezone: string): string {
  const parts = new Map<string, string>()
  for (const part of new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(ts))) {
    if (part.type !== 'literal') parts.set(part.type, part.value)
  }
  const p = (k: string): string => parts.get(k) ?? '00'
  return `${p('year')}-${p('month')}-${p('day')} ${p('hour')}:${p('minute')}`
}

/** 按配置时区把 epoch 毫秒渲染成 HH:mm。 */
export function formatHM(ts: number, timezone: string): string {
  return formatFull(ts, timezone).slice(11)
}

export interface RenderOptions {
  timezone: string
  /** 最大输出消息条数。 */
  limit: number
  /** 1 基起始消息序号（窗口内全部会话按输出顺序展平计数）。 */
  offset: number
  since: number
  until: number
  /** 实际生效的滚动时长（小时），空窗口提示里用到。 */
  hours: number
  /** 窗口是否由 start/end 显式给定（决定空窗口提示的措辞）。 */
  explicitWindow: boolean
  /** 单条消息最长输出码点数；`null` 表示不截断（full_text）。 */
  maxMessageLength: number | null
}

export function renderTranscripts(result: ScanResult, opts: RenderOptions): string {
  const total = result.sessions.reduce((n, s) => n + s.messages.length, 0)
  if (total === 0) {
    const empty = opts.explicitWindow
      ? `No conversations between ${formatFull(opts.since, opts.timezone)} and ${formatFull(opts.until, opts.timezone)}.`
      : `No conversations in the last ${opts.hours} hours.`
    return appendSkipped(empty, result)
  }
  if (opts.offset > total) {
    throw new Error(`offset 超出范围：窗口内共 ${total} 条消息，收到 ${opts.offset}`)
  }
  const from = opts.offset - 1
  const to = Math.min(from + opts.limit, total)
  const lines: string[] = []
  let cursor = 0
  for (const session of result.sessions) {
    const sessionStart = cursor
    cursor += session.messages.length
    if (cursor <= from || sessionStart >= to) continue
    const begin = Math.max(0, from - sessionStart)
    const end = Math.min(session.messages.length, to - sessionStart)
    const part = session.messages.slice(begin, end)
    // 分页可能把会话切成两半：头部要交代本页展示的是哪一段
    const rangeLabel = part.length === session.messages.length
      ? `${session.messages.length} messages`
      : `messages ${begin + 1}-${end} of ${session.messages.length}`
    lines.push('', `===== ${session.id} (${rangeLabel}, since ${formatFull(session.messages[0].ts, opts.timezone)}) =====`)
    for (const msg of part) {
      let text = msg.text
      if (opts.maxMessageLength !== null) {
        const cut = truncateText(msg.text, opts.maxMessageLength)
        if (cut.truncated) {
          // 标记带原文总量：只留一个「…」会让模型误以为实录就是全文
          text = `${cut.text}… (truncated, ${cut.total} chars total)`
        }
      }
      lines.push(`[${formatHM(msg.ts, opts.timezone)}] ${msg.role}: ${text}`)
    }
  }
  // 对齐 fs read 的续读约定：footer 直接给出下一条 offset
  lines.push('', to < total
    ? `(Showing messages ${opts.offset}-${to} of ${total}. Use offset=${to + 1} to continue.)`
    : `(End of transcript - total ${total} messages)`)
  return appendSkipped(lines.join('\n'), result)
}

function appendSkipped(text: string, result: ScanResult): string {
  if (result.skipped.length === 0) return text
  const notes = result.skipped.map((s) => `(skipped session ${s.id}: ${s.reason})`)
  return `${text}\n${notes.join('\n')}`
}
