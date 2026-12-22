// @dreamariner/dsh-chat-search :: ctx.sessionPersistence 的结构化视图与 mtime 索引
//
// 为什么需要这一层：时间窗剪枝要在 readSession 之前判断「这个会话在窗口内有没有
// 可能的消息」，而 sessionQuery.listSessions() 返回的 SessionRecord 只有 header，
// 把文件路径与变更信号都剥掉了。底层 ctx.sessionPersistence 的 list() 带
// location.path，stat 它拿 mtime 就能做单向剪枝。
//
// 剪枝为什么正确（实测依据，2026-12-07，本机 545 会话 / 122711 事件全量校验）：
//   · 事件 time 单调递增：545/545 文件零逆序，最后一条事件即最大时间
//   · 文件 mtime >= 最大事件时间：545/545 成立，最小 slack 0 ms
//   · POSIX 语义上任何写入都会推进 mtime，故「mtime 早于窗口起点」蕴含
//     「全部事件都早于窗口起点」，可以整段跳过
//
// 后端边界：mtime 是「单会话单文件」的性质，只对 JSONL 这类按会话落盘的后端
// 成立。索引只收录 `location.kind === 'jsonl'` 的条目；SQLite 等其它后端不返回
// 按会话文件，自动退化为全读不剪枝。剪枝前还要由扫描层确认会话不是 live（活会话
// 的内存事件可能尚未 flush，文件 mtime 会滞后）。
//
// 与 session-query.ts 同款纪律：宿主运行时的数据形状用结构化类型钉住，不 import
// 上游包本体，插件运行期依赖面只有 schemastery。

/** stat 结果里本插件需要的部分（可注入，测试用）。 */
export interface FileStatView {
  mtimeMs: number
}

/** 文件元数据观察面：生产用 fs.stat，测试注入假实现。 */
export type StatFn = (path: string) => Promise<FileStatView>

/** list() 返回的一项的最小视图。 */
export interface PersistenceSnapshotView {
  header: { id: string }
  /** 已落盘会话才有；pending（建了还没写盘）与无文件的会话没有。 */
  location?: { kind: string; path: string }
}

/** 本插件消费的 ctx.sessionPersistence 服务面。 */
export interface SessionPersistenceService {
  list(options?: { signal?: AbortSignal }): Promise<readonly PersistenceSnapshotView[]>
}

/** 从 ctx 上取出服务并守卫：取不到就明确抛错，宁可装载失败也不要静默。 */
export function requireSessionPersistence(ctx: unknown): SessionPersistenceService {
  const svc = (ctx as { sessionPersistence?: unknown }).sessionPersistence as SessionPersistenceService | undefined
  if (svc === undefined || typeof svc.list !== 'function') {
    throw new Error(
      '[dsh-chat-search] ctx.sessionPersistence 不可用：inject 白名单需声明 sessionPersistence，'
      + '且宿主须挂载持久化后端（dsh-base 自带 dsh-session-persistence-jsonl）',
    )
  }
  return svc
}

/** 有界并发的 map（避免几百个会话时同时打开过多文件句柄）。 */
async function mapLimit<T, R>(items: readonly T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let cursor = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (true) {
      const index = cursor
      cursor += 1
      if (index >= items.length) return
      out[index] = await fn(items[index])
    }
  })
  await Promise.all(workers)
  return out
}

export interface MtimeIndexOptions {
  stat: StatFn
  signal?: AbortSignal
  /** stat 并发上限，默认 16。 */
  concurrency?: number
}

/**
 * 为每个已落盘会话建立「磁盘文件 mtime」索引，供扫描阶段做单向剪枝。
 *
 * 只收录 location 可解析且 stat 成功的会话；取不到 mtime 的条目一律不进索引，
 * 扫描阶段会当作「不可剪枝」照常读取，正确性不受影响。
 */
export async function buildMtimeIndex(
  svc: SessionPersistenceService,
  opts: MtimeIndexOptions,
): Promise<Map<string, number>> {
  const signal = opts.signal
  signal?.throwIfAborted()
  const snapshots = await svc.list(signal === undefined ? undefined : { signal })
  signal?.throwIfAborted()
  const index = new Map<string, number>()
  await mapLimit(snapshots, opts.concurrency ?? 16, async (snapshot) => {
    // 中止后不再领新任务，但在途 stat 自然结束；全部 worker 收尾后由下方统一抛错，
    // 满足 ToolDefinition 「自有工作静默后再 settle」的取消契约。
    if (signal?.aborted === true) return
    // 只有按会话落盘的 JSONL artifact 才能用文件 mtime 当单会话时间上界；
    // 其它 location.kind（或没有 location 的 pending）一律不收录。
    const location = snapshot.location
    if (location === undefined || location.kind !== 'jsonl') return
    try {
      const stat = await opts.stat(location.path)
      if (Number.isFinite(stat.mtimeMs)) index.set(snapshot.header.id, stat.mtimeMs)
    } catch {
      // 文件被删除 / 权限不足：不进索引，扫描阶段退化为不剪枝
    }
  })
  signal?.throwIfAborted()
  return index
}
