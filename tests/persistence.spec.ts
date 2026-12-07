// mtime 索引守卫：只收录 stat 成功的已落盘会话，失败一律降级为不剪枝。
import { describe, expect, it } from 'vitest'
import { buildMtimeIndex, type PersistenceSnapshotView, type SessionPersistenceService } from '../src/persistence.ts'

function svc(snapshots: PersistenceSnapshotView[]): SessionPersistenceService {
  return { async list() { return snapshots } }
}

describe('buildMtimeIndex', () => {
  it('为有 location 的会话建立 id → mtime 映射', async () => {
    const index = await buildMtimeIndex(svc([
      { header: { id: 'a' }, location: { kind: 'jsonl', path: '/p/a.jsonl' } },
      { header: { id: 'b' }, location: { kind: 'jsonl', path: '/p/b.jsonl' } },
    ]), { stat: async (p) => ({ mtimeMs: p.endsWith('a.jsonl') ? 100 : 200 }) })
    expect([...index.entries()].sort()).toEqual([['a', 100], ['b', 200]])
  })

  it('pending 会话（无 location）不进索引，不做剪枝', async () => {
    const index = await buildMtimeIndex(svc([{ header: { id: 'pending' } }]), {
      stat: async () => ({ mtimeMs: 1 }),
    })
    expect(index.size).toBe(0)
  })

  it('stat 失败（文件已删 / 权限不足）不进索引，不抛错', async () => {
    const index = await buildMtimeIndex(svc([
      { header: { id: 'gone' }, location: { kind: 'jsonl', path: '/p/gone.jsonl' } },
      { header: { id: 'ok' }, location: { kind: 'jsonl', path: '/p/ok.jsonl' } },
    ]), {
      stat: async (p) => {
        if (p.endsWith('gone.jsonl')) throw new Error('ENOENT')
        return { mtimeMs: 42 }
      },
    })
    expect([...index.keys()]).toEqual(['ok'])
  })

  it('mtime 非有限值不收录（防 NaN 参与比较产生错误剪枝）', async () => {
    const index = await buildMtimeIndex(svc([
      { header: { id: 'nan' }, location: { kind: 'jsonl', path: '/p/nan.jsonl' } },
    ]), { stat: async () => ({ mtimeMs: Number.NaN }) })
    expect(index.size).toBe(0)
  })

  it('并发上限生效：同时在途的 stat 不超过配置值', async () => {
    let inFlight = 0
    let peak = 0
    const snapshots = Array.from({ length: 40 }, (_, i) => ({
      header: { id: `s${i}` },
      location: { kind: 'jsonl', path: `/p/${i}.jsonl` },
    }))
    await buildMtimeIndex(svc(snapshots), {
      concurrency: 4,
      stat: async () => {
        inFlight++
        peak = Math.max(peak, inFlight)
        await new Promise((r) => setTimeout(r, 1))
        inFlight--
        return { mtimeMs: 1 }
      },
    })
    expect(peak).toBeLessThanOrEqual(4)
  })
})
