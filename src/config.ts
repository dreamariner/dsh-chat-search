// @dreamariner/dsh-chat-search 配置
// 校验语义：默认值填充 + 带路径的类型报错 + 未知键拒绝。schemastery 与宿主共享
// 同一实例（peerDependencies 声明 + dev 精确钉版本），不要改成普通 dependency。
//
// ⚠ 为什么需要 KNOWN_KEYS 这道手写护栏：schemastery 的值校验很严（类型 / min /
//   step / 根类型都拦），但对**未知键完全静默**：`{ defaultHour: 12 }`（少个 s）
//   会原样通过并保留在返回值里，用户以为改了配置、实际还在用默认值。容器 schema
//   只暴露 type / meta / toString / dict，没有 properties，故只能显式列出键名，
//   由 resolveConfig 比对。宿主 loader 也不做未知键拒绝，这一层是唯一防线。

import z from '@deepseek-ai/schemastery'

export interface ChatSearchConfig {
  /** 渲染时间戳用的 IANA 时区；无时区后缀的时间入参也按它解释。 */
  timezone: string
  /** 未显式给窗口时的滚动时长（小时）。 */
  defaultHours: number
  /** 单次调用允许输出的最大消息条数上限（limit 入参会被夹到它以内）。 */
  maxLimit: number
  /** 单条消息最长输出码点数（emoji 等算一个）；超出截断并带原文总长标记。 */
  maxMessageLength: number
}

/** 单条消息默认上限：够判断「这条在讲什么」，又不至于让长回复淹没整窗。 */
export const DEFAULT_MAX_MESSAGE_LENGTH = 500

export const Config: z<ChatSearchConfig> = z.object({
  timezone: z.string().default('Asia/Shanghai'),
  defaultHours: z.number().step(1).min(1).default(24),
  maxLimit: z.number().step(1).min(1).default(2000),
  maxMessageLength: z.number().step(1).min(1).default(DEFAULT_MAX_MESSAGE_LENGTH),
})

/** 已知键（schemastery 的 Schema 类型不暴露 properties，故显式列出）。 */
export const KNOWN_KEYS = ['timezone', 'defaultHours', 'maxLimit', 'maxMessageLength'] as const

/**
 * 找出配置里的未知键。
 *
 * 只对「纯对象」做检查：null / undefined / 数组 / 标量交给 schema 自己报根类型错误，
 * 不在这里重复判断。返回空数组表示没有未知键。
 */
export function unknownKeysOf(raw: unknown, knownKeys: readonly string[]): string[] {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return []
  return Object.keys(raw).filter((key) => !knownKeys.includes(key))
}

/**
 * schemastery 标准校验的同步封装：默认值填充 + 带路径报错 + 未知键拒绝；不支持异步校验。
 *
 * @param schema 目标 schema。
 * @param raw 原始配置（patch 里没有 config 时 YAML 会给出 null）。
 * @param plugin 插件名，用于报错前缀。
 * @param knownKeys 允许的键名；给出时才做未知键检查（缺省不检查，兼容通用调用）。
 * @throws 校验失败、存在未知键，或 schema 返回异步结果。
 */
export function resolveConfig<T>(
  schema: z<T>,
  raw: unknown,
  plugin: string,
  knownKeys?: readonly string[],
): T {
  if (knownKeys !== undefined) {
    const unknown = unknownKeysOf(raw, knownKeys)
    if (unknown.length > 0) {
      throw new Error(
        `[${plugin}] 配置含未知键：${unknown.join(', ')}；可用键：${knownKeys.join(', ')}`
        + '（键名拼错会静默失效，故此处拒绝而非忽略）',
      )
    }
  }
  const result = (schema as unknown as { '~standard': { validate: (v: unknown) => unknown } })['~standard'].validate(raw) as
    | { issues?: Array<{ path?: string[]; message: string }>; value?: T }
    | undefined
  if (result === undefined || result === null) throw new Error(`[${plugin}] 配置校验无返回`)
  if (typeof (result as { then?: unknown }).then === 'function') {
    throw new TypeError(`[${plugin}] 不支持异步配置校验`)
  }
  if (result.issues !== undefined && result.issues.length > 0) {
    const detail = result.issues.map((i) => `${(i.path ?? []).join('.') || '(root)'}: ${i.message}`).join('；')
    throw new Error(`[${plugin}] 配置校验失败：${detail}`)
  }
  return result.value as T
}
