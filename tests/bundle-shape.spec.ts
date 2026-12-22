// @dreamariner/dsh-chat-search :: bundle 形态自守护栏
//
// 本包是「一包既是 bundle 又是 plugin」的自挂载形态（官方 decoration 模板同款）。
// 这类包最容易犯的两类错都不报错、只是插件静默消失：
//   ① 装载断链：cordis.patch.yml 在，但 manifest 漏了 dsh.bundle 声明
//      → profile 的 bundles 列表里没有它 → 那份 patch 永远不被读 → 插件不加载；
//   ② 分发缺文件：patch 没进 files 白名单 → npm 包里没有它 → 装完 bundle 是空的。
// 本护栏把这两类错（外加展示元数据）变成静态可检。
//
// ⚠ patch 断言必须走 YAML 解析器，不能用正则（2026-12-07 审计修正）：
//   正则对两种常见写法都会误判，而本测试的全部价值就是防插件静默消失，
//   自己误判等于没有护栏：
//     · 注释掉的行（`# - id: dsh-chat-search`）能骗过 /- id: X\s*$/m，假绿；
//     · 行尾注释（`- id: X  # 说明`）会被同一正则判失败，假红。
//   解析成 AST 后断言 `rows.find(r => r.id === ROW_ID)`，两种情形都正确。
//   patch 本文件不含 `!!js` 自定义标签（那是 profile 的 patch 才有），js-yaml
//   默认 schema 可直接解析，无需注册自定义类型。
import { describe, expect, it } from 'vitest'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import yaml from 'js-yaml'

const ROOT = process.cwd()
// workspace 布局：本 spec 在根 vitest 下跑（cwd = 仓根），插件包在 packages/<id>/
const PKG = join(ROOT, '.')
const pkg = JSON.parse(readFileSync(join(PKG, 'package.json'), 'utf8'))
const NAME = '@dreamariner/dsh-chat-search'
const ROW_ID = 'dsh-chat-search'
const PATCH_PATH = join(PKG, 'cordis.patch.yml')

/** patch 的一行：`- insert: [...]` 或顶层 `- id: ...`（给已有行打补丁）。 */
interface PatchRow {
  id?: string
  name?: string
  insert?: PatchRow[]
}

/** 解析 patch 成行数组；解析失败直接让测试红（坏 YAML 本身就是装载故障）。 */
function loadPatch(text: string = readFileSync(PATCH_PATH, 'utf8')): PatchRow[] {
  const rows = yaml.load(text)
  if (!Array.isArray(rows)) throw new TypeError('cordis.patch.yml 顶层必须是数组')
  return rows as PatchRow[]
}

/** 取出所有 `- insert:` 块里新增的行，按出现顺序展平。 */
function insertedRows(rows: PatchRow[]): PatchRow[] {
  return rows.flatMap((row) => (Array.isArray(row?.insert) ? row.insert : []))
}

describe('bundle 形态自守', () => {
  it('manifest 声明 dsh.bundle 指向本包 patch（漏声明 = 装载断链，插件静默消失）', () => {
    expect(pkg.dsh?.bundle?.patch).toBe('./cordis.patch.yml')
    expect(existsSync(PATCH_PATH)).toBe(true)
  })

  it('patch 与运行时文件都在 files 白名单里（漏了 = npm 包里没有，装完是空壳）', () => {
    for (const f of ['cordis.patch.yml', 'lib', 'locale', 'icon.svg', 'README.md', 'CHANGELOG.md', 'LICENSE']) {
      expect(pkg.files, `files 白名单必须收录 ${f}`).toContain(f)
    }
  })

  it('自挂载行存在且挂的是本包（- insert: 新增；行 id/name 与包名一致）', () => {
    const inserted = insertedRows(loadPatch())
    const row = inserted.find((r) => r?.id === ROW_ID)
    expect(row, `- insert: 块里找不到 id 为 ${ROW_ID} 的挂载行`).toBeDefined()
    expect(row?.name).toBe(NAME)
  })

  it('顶层不得出现本插件的行（那是给已存在行打补丁，对本行是静默空操作）', () => {
    const rows = loadPatch()
    // 顶层行（直接属于数组）而不是 insert 内的行
    expect(rows.filter((r) => r?.id === ROW_ID)).toEqual([])
  })

  it('engines.dsh 声明了支持的 DSH 版本范围', () => {
    expect(pkg.engines?.dsh).toMatch(/^>=/)
  })
})

describe('patch 断言本身对 YAML 写法稳健（回归：正则时代的两个误判）', () => {
  it('注释掉的挂载行不算数（正则版会假绿）', () => {
    const text = [
      '- insert:',
      '    # - id: dsh-chat-search',
      '      name: "@dreamariner/dsh-chat-search"',
    ].join('\n')
    const inserted = insertedRows(loadPatch(text))
    expect(inserted.find((r) => r?.id === ROW_ID)).toBeUndefined()
  })

  it('行尾注释不影响识别（正则版会假红）', () => {
    const text = [
      '- insert:',
      '    - id: dsh-chat-search   # 自挂载行',
      '      name: "@dreamariner/dsh-chat-search"',
    ].join('\n')
    const row = insertedRows(loadPatch(text)).find((r) => r?.id === ROW_ID)
    expect(row?.name).toBe(NAME)
  })
})
