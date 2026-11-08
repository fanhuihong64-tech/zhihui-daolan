/**
 * 内容包 v1.4 项目自定义点位图标：测试向量 vectors/poi-icons-v14.json（与
 * android/core/src/test/resources/poi-icons-v14.json 同一份字节，Kotlin 侧 PoiIconsTest 读那份）。
 */
import { readFileSync } from 'node:fs'
import { type PackagePoiIcon, packagePoisSchema } from '@zhijing/contract'
import { iconRasterFiles } from '@zhijing/pack'
import { describe, expect, it } from 'vitest'

const raw = readFileSync(new URL('./vectors/poi-icons-v14.json', import.meta.url))
const vec = JSON.parse(raw.toString('utf8')) as {
  cases: Array<{
    name: string
    icons: unknown[] | null
    files: string[]
    present: string[]
    expected: Record<string, string>
  }>
}

describe('项目自定义点位图标测试向量（v1.4，Node ↔ Kotlin 对拍）', () => {
  it('Android 那份字节相同', () => {
    const android = readFileSync(
      new URL('../../../../android/core/src/test/resources/poi-icons-v14.json', import.meta.url),
    )
    expect(android.equals(raw)).toBe(true)
    expect(vec.cases.length).toBe(5)
  })

  it.each(vec.cases)('$name', (c) => {
    // 图标键不合法的那条契约本身不收；终端按宽松解析读到时也要跳过，所以这里直接按原样喂给规则
    const icons = (c.icons ?? undefined) as PackagePoiIcon[] | undefined
    const present = new Set(c.present)
    const got = iconRasterFiles(
      icons,
      c.files.map((path) => ({ path })),
      (p) => present.has(p),
    )
    expect(got).toEqual(c.expected)
    expect(Object.keys(got)).toEqual(Object.keys(c.expected))
  })

  it('合法的 icons 符合契约；旧包没有 icons 也符合', () => {
    for (const c of vec.cases) {
      const icons = (c.icons ?? []).filter((i) =>
        /^ic_poi_/.test((i as { iconKey: string }).iconKey),
      )
      expect(packagePoisSchema.safeParse({ pois: [], icons }).success).toBe(true)
    }
    expect(packagePoisSchema.safeParse({ pois: [] }).success).toBe(true)
  })
})
