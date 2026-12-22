// 扫描语义守卫：来源过滤（只认真人）、窗口边界、坏会话隔离、排序。
// 语义对照来源：原 CLI 摘要脚本的实测规则（真人发言 / 注入上下文剔除 / 半开区间）。
import { describe, expect, it } from 'vitest'
import { extractChatMessage, scanChatHistory, type ChatMessage } from '../src/scan.ts'
import type { SessionQueryService, SessionEventView } from '../src/session-query.ts'

const T0 = Date.parse('2026-06-27T18:00:00Z') // 2026-06-28 02:00 +08:00
const H = 3_600_000

interface FakeEvent { type: string; time: number; data: Record<string, unknown> }

function userMsg(ts: number, text: string, kind = 'user'): FakeEvent {
  return { type: 'user/message', time: ts, data: { source: { kind }, content: [{ type: 'text', text }] } }
}
function assistantMsg(ts: number, text: string): FakeEvent {
  return { type: 'assistant/message', time: ts, data: { message: { content: [{ type: 'text', text }] } } }
}

function fakeService(sessions: Record<string, FakeEvent[]>, failIds: string[] = []): SessionQueryService {
  return {
    async listSessions() {
      return Object.keys(sessions).map((id) => ({ header: { id } }))
    },
    async readSession(id: string) {
      if (failIds.includes(id)) throw new Error(`simulated read failure for ${id}`)
      return { session: { id }, events: sessions[id] ?? [] as unknown as SessionEventView[] }
    },
  }
}

function texts(messages: ChatMessage[]): string[] {
  return messages.map((m) => m.text)
}

describe('extractChatMessage', () => {
  it('user/message 只认 source.kind=user 的真人发言', () => {
    expect(extractChatMessage(userMsg(T0, '你好'))).toMatchObject({ role: 'user', text: '你好' })
    // 注入上下文全家：定时投递、记忆召回、缺 source 的都剔除
    expect(extractChatMessage(userMsg(T0, '投递', 'schedule'))).toBeNull()
    expect(extractChatMessage(userMsg(T0, '记忆', 'memory-recall'))).toBeNull()
    expect(extractChatMessage(userMsg(T0, '指令', 'agent-instructions'))).toBeNull()
    expect(extractChatMessage({ type: 'user/message', time: T0, data: { content: [{ type: 'text', text: '无来源' }] } })).toBeNull()
  })

  it('assistant/message 全收；text 块拼接；空文本剔除', () => {
    expect(extractChatMessage(assistantMsg(T0, '回复'))).toMatchObject({ role: 'assistant' })
    const multi = { type: 'assistant/message', time: T0, data: { message: { content: [
      { type: 'text', text: 'a' }, { type: 'reasoning', text: 'x' }, { type: 'text', text: 'b' },
    ] } } }
    expect(extractChatMessage(multi)?.text).toBe('ab')
    expect(extractChatMessage({ type: 'assistant/message', time: T0, data: { message: { content: [] } } })).toBeNull()
  })

  it('非对话事件一律不进输出', () => {
    const toolCall = { type: 'tool/call', time: T0, data: { name: 'bash' } } as unknown as Parameters<typeof extractChatMessage>[0]
    expect(extractChatMessage(toolCall)).toBeNull()
    expect(extractChatMessage({ type: 'tool/result', time: T0, data: {} })).toBeNull()
    expect(extractChatMessage({ type: 'turn/start', time: T0, data: {} })).toBeNull()
  })
})

describe('scanChatHistory', () => {
  const SESSIONS = {
    'session-aaa': [
      { type: 'turn/start', time: T0 - H, data: {} },
      userMsg(T0, '早上好'),
      userMsg(T0 + 1, '注入噪音', 'runtime-context'),
      assistantMsg(T0 + 2, '早'),
      userMsg(T0 + 2 * 24 * H, '窗口外'),
    ],
    'session-bbb': [
      assistantMsg(T0 + 5, '先说话的会话（按首条时间排序应排前面）'),
      userMsg(T0 + 6, '嗯'),
    ],
    'session-ccc': [userMsg(T0 + 3 * 24 * H, '完全在窗口外')],
  }

  it('窗口半开区间 [since, until)：恰好等于 until 的不算', async () => {
    const r = await scanChatHistory(fakeService(SESSIONS), { since: T0, until: T0 + 2 })
    const aaa = r.sessions.find((s) => s.id === 'session-aaa')
    expect(texts(aaa?.messages ?? [])).toEqual(['早上好'])
  })

  it('坏会话跳过并留痕，其余会话照常输出', async () => {
    const r = await scanChatHistory(fakeService(SESSIONS, ['session-aaa']), { since: T0, until: T0 + 10 * H })
    expect(r.sessions.map((s) => s.id)).toEqual(['session-bbb'])
    expect(r.skipped).toEqual([{ id: 'session-aaa', reason: 'simulated read failure for session-aaa' }])
  })

  it('会话按首条消息时间升序排列；全窗口外的会话不出现', async () => {
    const r = await scanChatHistory(fakeService(SESSIONS), { since: T0, until: T0 + 10 * H })
    expect(r.sessions.map((s) => s.id)).toEqual(['session-aaa', 'session-bbb'])
  })

  it('session_id 子串过滤是纯过滤项', async () => {
    const r = await scanChatHistory(fakeService(SESSIONS), { since: T0, until: T0 + 10 * H, sessionId: 'bbb' })
    expect(r.sessions.map((s) => s.id)).toEqual(['session-bbb'])
  })
})

describe('mtime 剪枝与单调性快路径', () => {
  const SESSIONS = {
    'sess-old': [userMsg(T0 - 10 * H, '很旧')],
    'sess-active': [userMsg(T0, '窗内'), assistantMsg(T0 + 1, '在')],
  }

  /** 记录 readSession 调用次数的假服务，用于断言「剪枝真的省了读取」。 */
  function countingService(sessions: Record<string, FakeEvent[]>): SessionQueryService & { reads: string[] } {
    const reads: string[] = []
    return {
      reads,
      async listSessions() {
        return Object.keys(sessions).map((id) => ({ header: { id } }))
      },
      async readSession(id: string) {
        reads.push(id)
        return { session: { id }, events: sessions[id] as unknown as SessionEventView[] }
      },
    }
  }

  it('mtime 早于窗口起点的会话整段跳过，不调用 readSession', async () => {
    const svc = countingService(SESSIONS)
    const mtimeOf = new Map([['sess-old', T0 - H], ['sess-active', T0 + H]])
    const r = await scanChatHistory(svc, { since: T0, until: T0 + 10 * H, mtimeOf })
    expect(svc.reads).toEqual(['sess-active'])
    expect(r.pruned).toBe(1)
    expect(r.sessions.map((s) => s.id)).toEqual(['sess-active'])
  })

  it('mtime 等于窗口起点时不剪枝（上界包含边界）', async () => {
    const svc = countingService(SESSIONS)
    const mtimeOf = new Map([['sess-old', T0], ['sess-active', T0 + H]])
    const r = await scanChatHistory(svc, { since: T0, until: T0 + 10 * H, mtimeOf })
    expect(r.pruned).toBe(0)
    expect(svc.reads).toContain('sess-old')
  })

  it('没有 mtime 的会话照常读取（索引缺失 = 不剪枝）', async () => {
    const svc = countingService(SESSIONS)
    const r = await scanChatHistory(svc, { since: T0, until: T0 + 10 * H, mtimeOf: new Map() })
    expect(svc.reads.sort()).toEqual(['sess-active', 'sess-old'])
    expect(r.pruned).toBe(0)
  })

  it('时间单调时越过 until 即停止，后续事件不参与解析', async () => {
    let touchedLate = 0
    const late = {
      type: 'user/message',
      time: T0 + 100 * H,
      get data() { touchedLate++; return { source: { kind: 'user' }, content: [{ type: 'text', text: '不该被读到' }] } },
    }
    const svc: SessionQueryService = {
      async listSessions() { return [{ header: { id: 's1' } }] },
      async readSession() {
        return { session: { id: 's1' }, events: [userMsg(T0, '窗内'), late] as unknown as SessionEventView[] }
      },
    }
    const r = await scanChatHistory(svc, { since: T0, until: T0 + H })
    expect(texts(r.sessions[0].messages)).toEqual(['窗内'])
    expect(touchedLate).toBe(0) // break 发生在读 data 之前
  })

  it('时间非单调时退回全量过滤，不丢窗内消息', async () => {
    const svc: SessionQueryService = {
      async listSessions() { return [{ header: { id: 's1' } }] },
      async readSession() {
        return {
          session: { id: 's1' },
          events: [
            userMsg(T0 + 50 * H, '先出现但时间晚'), // 逆序：后面还有窗内消息
            userMsg(T0, '窗内第一条'),
          ] as unknown as SessionEventView[],
        }
      },
    }
    const r = await scanChatHistory(svc, { since: T0, until: T0 + H })
    expect(texts(r.sessions[0].messages)).toEqual(['窗内第一条'])
  })
})

describe('活会话、子代理与 fork 继承前缀', () => {
  it('活会话（live: true）不参与 mtime 剪枝，即使索引里 mtime 早于窗口起点', async () => {
    const reads: string[] = []
    const svc: SessionQueryService = {
      async listSessions() {
        return [
          { header: { id: 'live-1' }, live: true, persisted: true },
          { header: { id: 'cold-old' }, live: false, persisted: true },
        ]
      },
      async readSession(id: string) {
        reads.push(id)
        return { session: { id }, events: [userMsg(T0 + 1, '内存里刚说的话')] as unknown as SessionEventView[] }
      },
    }
    const mtimeOf = new Map([['live-1', T0 - 10 * H], ['cold-old', T0 - 10 * H]])
    const r = await scanChatHistory(svc, { since: T0, until: T0 + 10 * H, mtimeOf })
    expect(reads).toEqual(['live-1'])
    expect(r.pruned).toBe(1)
    expect(texts(r.sessions[0].messages)).toEqual(['内存里刚说的话'])
  })

  it('origin=subagent 的会话整段跳过，不调用 readSession，计数进 subagents', async () => {
    const reads: string[] = []
    const svc: SessionQueryService = {
      async listSessions() {
        return [
          { header: { id: 'main' } },
          { header: { id: 'child', origin: 'subagent', delegationDepth: 1 } },
        ]
      },
      async readSession(id: string) {
        reads.push(id)
        return { session: { id }, events: [userMsg(T0 + 1, '子代理任务')] as unknown as SessionEventView[] }
      },
    }
    const r = await scanChatHistory(svc, { since: T0, until: T0 + 10 * H })
    expect(reads).toEqual(['main'])
    expect(r.subagents).toBe(1)
    expect(r.sessions.map((s) => s.id)).toEqual(['main'])
  })

  it('seeded 会话只取 inheritedEventCount 之后的自有事件，继承前缀不重复计入', async () => {
    const svc: SessionQueryService = {
      async listSessions() { return [{ header: { id: 'fork-child', isSeeded: true, origin: 'side' } }] },
      async readSession() {
        return {
          session: { id: 'fork-child', isSeeded: true },
          inheritedEventCount: 2,
          events: [
            userMsg(T0 + 1, '父会话的问题'),
            assistantMsg(T0 + 2, '父会话的回答'),
            userMsg(T0 + 3, '子会话自己问的'),
            assistantMsg(T0 + 4, '子会话自己的回答'),
          ] as unknown as SessionEventView[],
        }
      },
    }
    const r = await scanChatHistory(svc, { since: T0, until: T0 + 10 * H })
    expect(texts(r.sessions[0].messages)).toEqual(['子会话自己问的', '子会话自己的回答'])
  })

  it('inheritedEventCount 缺失或超出事件数时安全退化为从头读 / 视为空', async () => {
    const svcMissing: SessionQueryService = {
      async listSessions() { return [{ header: { id: 's1' } }] },
      async readSession() {
        return { session: { id: 's1' }, events: [userMsg(T0 + 1, '普通消息')] as unknown as SessionEventView[] }
      },
    }
    const r1 = await scanChatHistory(svcMissing, { since: T0, until: T0 + 10 * H })
    expect(texts(r1.sessions[0].messages)).toEqual(['普通消息'])

    const svcBeyond: SessionQueryService = {
      async listSessions() { return [{ header: { id: 's2', isSeeded: true } }] },
      async readSession() {
        return { session: { id: 's2' }, inheritedEventCount: 99, events: [userMsg(T0 + 1, '继承的')] as unknown as SessionEventView[] }
      },
    }
    const r2 = await scanChatHistory(svcBeyond, { since: T0, until: T0 + 10 * H })
    expect(r2.sessions).toEqual([])
  })

  it('signal 已中止时 scanChatHistory 直接抛错', async () => {
    const controller = new AbortController()
    controller.abort()
    const svc: SessionQueryService = {
      async listSessions() { return [{ header: { id: 's1' } }] },
      async readSession() { return { session: { id: 's1' }, events: [] } },
    }
    await expect(scanChatHistory(svc, {
      since: T0, until: T0 + 10 * H, signal: controller.signal,
    })).rejects.toThrow()
  })

  it('扫描中 signal 中止时抛错，不返回部分结果', async () => {
    const controller = new AbortController()
    const svc: SessionQueryService = {
      async listSessions() { return [{ header: { id: 'first' } }, { header: { id: 'second' } }] },
      async readSession(id: string) {
        if (id === 'first') controller.abort()
        return { session: { id }, events: [userMsg(T0 + 1, '内容')] as unknown as SessionEventView[] }
      },
    }
    await expect(scanChatHistory(svc, {
      since: T0, until: T0 + 10 * H, signal: controller.signal,
    })).rejects.toThrow()
  })
})
