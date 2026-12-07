// 配置校验守卫：默认值填充、各类违规报错、未知键拒绝、resolveConfig 错误分支。
//
// 未知键这组用例是本文件的核心：schemastery 对未知键静默通过（会原样保留在
// 返回值里），拼错一个 s 就等于配置不生效且无任何提示，是真实踩过的坑。
import { describe, expect, it } from 'vitest'
import z from '@deepseek-ai/schemastery'
import {
  Config,
  DEFAULT_MAX_MESSAGE_LENGTH,
  KNOWN_KEYS,
  resolveConfig,
  unknownKeysOf,
  type ChatSearchConfig,
} from '../src/config.ts'

const PLUGIN = 'dsh-chat-search'

describe('Config 默认值', () => {
  it('空配置填满默认值', () => {
    expect(resolveConfig(Config, {}, PLUGIN, KNOWN_KEYS)).toEqual({
      timezone: 'Asia/Shanghai',
      defaultHours: 24,
      maxLimit: 2000,
      maxMessageLength: DEFAULT_MAX_MESSAGE_LENGTH,
    })
  })

  it('null（patch 无 config 时 YAML 的产物）走默认值', () => {
    const config = resolveConfig(Config, null, PLUGIN, KNOWN_KEYS)
    expect(config.defaultHours).toBe(24)
  })

  it('给定值覆盖默认值', () => {
    const config = resolveConfig(Config, { timezone: 'UTC', defaultHours: 6 }, PLUGIN, KNOWN_KEYS)
    expect(config.timezone).toBe('UTC')
    expect(config.defaultHours).toBe(6)
    expect(config.maxLimit).toBe(2000) // 未给的仍是默认
  })
})

describe('Config 值违规', () => {
  const fail = (raw: unknown): string => {
    try {
      resolveConfig(Config, raw, PLUGIN, KNOWN_KEYS)
      return '(no throw)'
    } catch (e) {
      return (e as Error).message
    }
  }

  it('小于 min 报错并带路径', () => {
    const msg = fail({ defaultHours: 0 })
    expect(msg).toContain('defaultHours')
    expect(msg).toContain('>= 1')
  })

  it('不满足 step 报错', () => {
    expect(fail({ defaultHours: 1.5 })).toContain('multiple of 1')
  })

  it('类型错误报错', () => {
    expect(fail({ timezone: 123 })).toContain('expected string')
  })

  it('根类型不是对象报错', () => {
    expect(fail([1, 2])).toContain('expected object')
    expect(fail('oops')).toContain('expected object')
  })
})

describe('未知键拒绝（拼错键 = 静默失效的唯一防线）', () => {
  it('拼错 defaultHours（少个 s）被拒绝，且报错列出可用键', () => {
    expect(() => resolveConfig(Config, { defaultHour: 12 }, PLUGIN, KNOWN_KEYS))
      .toThrow(/配置含未知键：defaultHour；可用键：timezone, defaultHours, maxLimit, maxMessageLength/)
  })

  it('多个未知键全部列出', () => {
    expect(() => resolveConfig(Config, { foo: 1, bar: 2 }, PLUGIN, KNOWN_KEYS))
      .toThrow(/未知键：foo, bar/)
  })

  it('不传 knownKeys 时不做未知键检查（保持通用工具语义）', () => {
    const config = resolveConfig<ChatSearchConfig>(Config, { defaultHour: 12 }, PLUGIN)
    // 值校验通过，未知键被静默保留：这正是为什么调用点必须传 KNOWN_KEYS
    expect((config as unknown as Record<string, unknown>).defaultHour).toBe(12)
    expect(config.defaultHours).toBe(24)
  })

  it('null / undefined / 数组 / 标量不参与键检查（交给 schema 报根类型）', () => {
    expect(unknownKeysOf(null, KNOWN_KEYS)).toEqual([])
    expect(unknownKeysOf(undefined, KNOWN_KEYS)).toEqual([])
    expect(unknownKeysOf([1], KNOWN_KEYS)).toEqual([])
    expect(unknownKeysOf('x', KNOWN_KEYS)).toEqual([])
    expect(unknownKeysOf({ foo: 1, timezone: 'UTC' }, KNOWN_KEYS)).toEqual(['foo'])
  })

  it('KNOWN_KEYS 与 Config 实际接受的键集一致（加配置项忘更新清单时红灯）', () => {
    // schemastery 不暴露 properties，故用「全给默认值」反推：把 KNOWN_KEYS 各项
    // 单独喂进去都应成功，且返回对象的键集恰为 KNOWN_KEYS。
    const resolved = resolveConfig(Config, {}, PLUGIN, KNOWN_KEYS)
    expect(Object.keys(resolved).sort()).toEqual([...KNOWN_KEYS].sort())
  })
})

describe('resolveConfig 错误分支', () => {
  it('schema 返回 undefined 时报「校验无返回」', () => {
    const broken = { '~standard': { validate: () => undefined } } as unknown as z<ChatSearchConfig>
    expect(() => resolveConfig(broken, {}, PLUGIN)).toThrow('配置校验无返回')
  })

  it('schema 返回 null 时报「校验无返回」', () => {
    const broken = { '~standard': { validate: () => null } } as unknown as z<ChatSearchConfig>
    expect(() => resolveConfig(broken, {}, PLUGIN)).toThrow('配置校验无返回')
  })

  it('schema 返回 Promise 时报「不支持异步配置校验」', () => {
    const asyncSchema = { '~standard': { validate: async () => ({ value: {} }) } } as unknown as z<ChatSearchConfig>
    expect(() => resolveConfig(asyncSchema, {}, PLUGIN)).toThrow('不支持异步配置校验')
  })

  it('issues 多于一条时全部拼接进报错', () => {
    const multi = {
      '~standard': {
        validate: () => ({
          issues: [
            { path: ['a'], message: 'bad a' },
            { path: [], message: 'bad root' },
          ],
        }),
      },
    } as unknown as z<ChatSearchConfig>
    expect(() => resolveConfig(multi, {}, PLUGIN)).toThrow('[dsh-chat-search] 配置校验失败：a: bad a；(root): bad root')
  })
})
