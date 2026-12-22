// 渲染守卫：时区呈现、截断、limit 上限、空窗口文案、坏会话留痕。
import { describe, expect, it } from 'vitest'
import { formatFull, renderTranscripts, truncateText } from '../src/format.ts'
import type { ScanResult } from '../src/scan.ts'

const TZ = 'Asia/Shanghai'
const T0 = Date.parse('2026-06-27T18:00:00Z') // 2026-06-28 02:00 +08:00

function result(sessions: ScanResult['sessions'], skipped: ScanResult['skipped'] = []): ScanResult {
  return { sessions, skipped, pruned: 0, subagents: 0 }
}

const BASE = {
  timezone: TZ,
  limit: 200,
  offset: 1,
  since: T0,
  until: T0 + 3_600_000,
  hours: 1,
  explicitWindow: false,
  maxMessageLength: 500,
}

describe('renderTranscripts', () => {
  it('时间按配置时区渲染（东八区，非 UTC）', () => {
    const out = renderTranscripts(result([
      { id: 'session-x', messages: [
        { ts: T0, role: 'user', text: '你好' },
        { ts: T0 + 60_000, role: 'assistant', text: '早' },
      ] },
    ]), BASE)
    expect(out).toContain('===== session-x (2 messages, since 2026-06-28 02:00) =====')
    expect(out).toContain('[02:00] user: 你好')
    expect(out).toContain('[02:01] assistant: 早')
    expect(out).not.toContain('T18:00') // 不得泄漏 UTC 串
  })

  it('formatFull 输出 YYYY-MM-DD HH:mm', () => {
    expect(formatFull(T0, TZ)).toBe('2026-06-28 02:00')
    expect(formatFull(T0, 'UTC')).toBe('2026-06-27 18:00')
  })

  it('单条超 500 字截断加省略号，标记带原文总长', () => {
    const long = 'x'.repeat(600)
    const out = renderTranscripts(result([
      { id: 's', messages: [{ ts: T0, role: 'user', text: long }] },
    ]), BASE)
    expect(out).toContain('x'.repeat(500) + '… (truncated, 600 chars total)')
    expect(out).not.toContain('x'.repeat(501))
  })

  it('maxMessageLength 可配（截到 10 码点，总量按码点计）', () => {
    const out = renderTranscripts(result([
      { id: 's', messages: [{ ts: T0, role: 'user', text: 'abcdefghijklmnop' }] },
    ]), { ...BASE, maxMessageLength: 10 })
    expect(out).toContain('user: abcdefghij… (truncated, 16 chars total)')
  })

  it('maxMessageLength = null 输出全文（full_text）', () => {
    const long = 'y'.repeat(1200)
    const out = renderTranscripts(result([
      { id: 's', messages: [{ ts: T0, role: 'user', text: long }] },
    ]), { ...BASE, maxMessageLength: null })
    expect(out).toContain(`user: ${long}`)
    expect(out).not.toContain('truncated')
  })

  it('恰好等于上限不截断', () => {
    const exact = 'z'.repeat(500)
    const out = renderTranscripts(result([
      { id: 's', messages: [{ ts: T0, role: 'user', text: exact }] },
    ]), BASE)
    expect(out).toContain(`user: ${exact}`)
    expect(out).not.toContain('truncated')
  })

  it('truncateText 按码点切，不切坏 emoji 代理对', () => {
    const emoji = '😀'.repeat(5) // 每个占两个 UTF-16 码元
    expect(emoji.length).toBe(10)
    const cut = truncateText(emoji, 3)
    expect(cut.truncated).toBe(true)
    expect(cut.text).toBe('😀😀😀')
    expect(cut.text.length).toBe(6) // 三组代理对，无孤立代理项
    expect(cut.total).toBe(5)
    expect(truncateText(emoji, 5)).toEqual({ text: emoji, truncated: false, total: 5 })
  })

  it('limit 截断后 footer 给出总量与续读 offset', () => {
    const messages = Array.from({ length: 5 }, (_, i) => ({ ts: T0 + i, role: 'user' as const, text: `m${i}` }))
    const out = renderTranscripts(result([{ id: 's', messages }]), { ...BASE, limit: 3 })
    expect(out).toContain('m2')
    expect(out).not.toContain('m3')
    expect(out).toContain('(Showing messages 1-3 of 5. Use offset=4 to continue.)')
  })

  it('完整读完输出 end 标记', () => {
    const messages = Array.from({ length: 3 }, (_, i) => ({ ts: T0 + i, role: 'user' as const, text: `m${i}` }))
    const out = renderTranscripts(result([{ id: 's', messages }]), BASE)
    expect(out).toContain('(End of transcript - total 3 messages)')
    expect(out).not.toContain('Use offset=')
  })

  it('offset 从窗口内第 N 条消息起输出，跨会话展平续读', () => {
    const a = Array.from({ length: 2 }, (_, i) => ({ ts: T0 + i, role: 'user' as const, text: `a${i}` }))
    const b = Array.from({ length: 3 }, (_, i) => ({ ts: T0 + 10 + i, role: 'user' as const, text: `b${i}` }))
    // offset=3 命中 b 的第 1 条：a 占 1-2，b0 是第 3 条
    const out = renderTranscripts(result([{ id: 'sa', messages: a }, { id: 'sb', messages: b }]), { ...BASE, offset: 3, limit: 2 })
    expect(out).toContain('b0')
    expect(out).toContain('b1')
    expect(out).not.toContain('a0')
    expect(out).not.toContain('b2')
    expect(out).toContain('(Showing messages 3-4 of 5. Use offset=5 to continue.)')
  })

  it('会话被分页切开时头部标出本页展示的区间', () => {
    const messages = Array.from({ length: 6 }, (_, i) => ({ ts: T0 + i, role: 'user' as const, text: `m${i}` }))
    const out = renderTranscripts(result([{ id: 's', messages }]), { ...BASE, offset: 3, limit: 2 })
    expect(out).toContain('===== s (messages 3-4 of 6, since 2026-06-28 02:00) =====')
  })

  it('offset 超出范围抛错（含恰好等于 total+1，不静默返回空页）', () => {
    const messages = Array.from({ length: 2 }, (_, i) => ({ ts: T0 + i, role: 'user' as const, text: `m${i}` }))
    expect(() => renderTranscripts(result([{ id: 's', messages }]), { ...BASE, offset: 9 }))
      .toThrow('offset 超出范围：窗口内共 2 条消息，收到 9')
    expect(() => renderTranscripts(result([{ id: 's', messages }]), { ...BASE, offset: 3 })).toThrow(/offset 超出范围/)
  })

  it('空窗口：滚动窗与显式窗措辞不同', () => {
    expect(renderTranscripts(result([]), BASE)).toBe('No conversations in the last 1 hours.')
    expect(renderTranscripts(result([]), { ...BASE, explicitWindow: true }))
      .toBe('No conversations between 2026-06-28 02:00 and 2026-06-28 03:00.')
  })

  it('跳过的会话在输出末尾留痕', () => {
    const out = renderTranscripts(result([], [{ id: 'session-bad', reason: 'boom' }]), BASE)
    expect(out).toContain('(skipped session session-bad: boom)')
  })
})
