// 入口守卫：execute 收到 exec.signal 时透传给索引构建与扫描（F3）；
// 装载期服务缺失时显式抛错（不静默）。
import { describe, expect, it } from 'vitest'
import { apply, inject } from '../src/index.ts'

interface RegisteredTool {
  name: string
  execute: (args: unknown, exec?: { signal?: AbortSignal }) => Promise<string>
}

function fakeCtx(services: { tools?: unknown; sessionQuery?: unknown; sessionPersistence?: unknown }) {
  const registered: RegisteredTool[] = []
  const ctx = {
    ...services,
    logger: { info: () => {} },
  }
  return { ctx, registered }
}

function makeTools(registered: RegisteredTool[]) {
  return {
    register(tool: RegisteredTool) {
      registered.push(tool)
    },
  }
}

describe('apply 接线', () => {
  it('inject 白名单固定为 tools / sessionQuery / sessionPersistence', () => {
    expect(inject).toEqual(['tools', 'sessionQuery', 'sessionPersistence'])
  })

  it('缺 sessionQuery 时装载期显式抛错（不静默）', () => {
    const { ctx } = fakeCtx({
      tools: makeTools([]),
      sessionPersistence: { async list() { return [] } },
    })
    expect(() => apply(ctx as never)).toThrow(/sessionQuery 不可用/)
  })

  it('缺 sessionPersistence 时装载期显式抛错（不静默）', () => {
    const { ctx } = fakeCtx({
      tools: makeTools([]),
      sessionQuery: { async listSessions() { return [] }, async readSession() { throw new Error('unused') } },
    })
    expect(() => apply(ctx as never)).toThrow(/sessionPersistence 不可用/)
  })
})

describe('execute 取消透传', () => {
  it('exec.signal 已中止时 execute 直接抛错，不进入扫描', async () => {
    let listCalled = false
    const registered: RegisteredTool[] = []
    const { ctx } = fakeCtx({
      tools: makeTools(registered),
      sessionQuery: {
        async listSessions() { listCalled = true; return [] },
        async readSession() { throw new Error('unused') },
      },
      sessionPersistence: { async list() { return [] } },
    })
    apply(ctx as never)
    const tool = registered.find((t) => t.name === 'chat_search')
    expect(tool).toBeDefined()
    const controller = new AbortController()
    controller.abort()
    await expect(tool!.execute({ hours: 24 }, { signal: controller.signal })).rejects.toThrow()
    expect(listCalled).toBe(false)
  })

  it('未中止的 signal 会传入 sessionQuery.listSessions 与 sessionPersistence.list', async () => {
    const seen: string[] = []
    const registered: RegisteredTool[] = []
    const controller = new AbortController()
    const { ctx } = fakeCtx({
      tools: makeTools(registered),
      sessionQuery: {
        async listSessions(signal?: AbortSignal) {
          seen.push(signal === controller.signal ? 'sq-signal' : 'sq-no')
          return []
        },
        async readSession() { throw new Error('unused') },
      },
      sessionPersistence: {
        async list(options?: { signal?: AbortSignal }) {
          seen.push(options?.signal === controller.signal ? 'sp-signal' : 'sp-no')
          return []
        },
      },
    })
    apply(ctx as never)
    const tool = registered.find((t) => t.name === 'chat_search')
    await tool!.execute({ hours: 24 }, { signal: controller.signal })
    expect(seen).toEqual(['sp-signal', 'sq-signal'])
  })
})
