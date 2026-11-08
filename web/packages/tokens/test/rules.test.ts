import { describe, expect, it } from 'vitest'
import { hue, hueDistance } from '../scripts/lib/contrast.ts'
import { cssVarName, emitCss, emitTailwind } from '../scripts/lib/emit-css.ts'
import { emitJson } from '../scripts/lib/emit-json.ts'
import { emitKotlin } from '../scripts/lib/emit-kotlin.ts'
import { emitTs } from '../scripts/lib/emit-ts.ts'
import {
  buildModel,
  flatten,
  loadSource,
  parseHex,
  parseRef,
  THEMES,
} from '../scripts/lib/model.ts'

const source = loadSource()
const model = buildModel(source)

/** 源文件里某一层的全部引用字符串 */
function refsIn(node: unknown): string[] {
  const out: string[] = []
  const walk = (v: unknown) => {
    if (typeof v === 'string') {
      const ref = parseRef(v)
      if (ref) out.push(ref.path)
    } else if (Array.isArray(v)) v.forEach(walk)
    else if (v && typeof v === 'object') Object.values(v).forEach(walk)
  }
  walk(node)
  return out
}

describe('三层结构', () => {
  it('语义层只引用原始值层', () => {
    const refs = refsIn(source.semantic)
    expect(refs.length).toBeGreaterThan(0)
    for (const ref of refs) expect(ref).toMatch(/^primitive\./)
  })

  it('组件层只引用语义层', () => {
    const refs = refsIn(source.component)
    expect(refs.length).toBeGreaterThan(0)
    for (const ref of refs) expect(ref).toMatch(/^semantic\./)
  })

  it('组件层没有裸值（每个叶子都是引用）', () => {
    const leaves = flatten(source.component, (v) => typeof v !== 'object' || v === null)
    for (const [key, value] of Object.entries(leaves)) {
      expect(typeof value === 'string' && parseRef(value), `component.${key}`).toBeTruthy()
    }
  })

  it('原始值层不出现引用', () => {
    expect(refsIn(source.primitive)).toEqual([])
  })

  it('浅/深两套语义 key 完全一致（颜色与阴影）', () => {
    const [light, dark] = THEMES
    expect(Object.keys(model.color[dark])).toEqual(Object.keys(model.color[light]))
    expect(Object.keys(model.shadow[dark])).toEqual(Object.keys(model.shadow[light]))
  })

  it('组件层 CSS 变量不与语义层重名（重名会变成自引用）', () => {
    const semantic = new Set(Object.keys(model.color.light).map((k) => cssVarName.color(k)))
    for (const t of model.component) {
      expect(semantic.has(cssVarName.component(t.key)), t.key).toBe(false)
    }
  })

  it('引用不存在或越层时报错', () => {
    const broken = structuredClone(source)
    ;(broken.component as Record<string, unknown>).x = { bg: '{primitive.color.gray.0}' }
    expect(() => buildModel(broken)).toThrow(/只能引用 semantic/)
    const missing = structuredClone(source)
    ;(missing.component as Record<string, unknown>).x = { bg: '{semantic.color.surface.nope}' }
    expect(() => buildModel(missing)).toThrow(/引用不存在/)
  })
})

describe('墨白审美约束', () => {
  const grays = Object.entries(
    (source.primitive.color as Record<string, Record<string, string>>).gray ?? {},
  )
  const chromatic = Object.entries(source.primitive.color as Record<string, Record<string, string>>)
    .filter(([name]) => name !== 'gray')
    .flatMap(([name, ramp]) =>
      Object.entries(ramp).map(([step, hex]) => [`${name}.${step}`, hex] as const),
    )

  it('灰阶带一丝暖调：蓝通道不高于红绿，且饱和极低（不是"一种颜色"）', () => {
    expect(grays.length).toBeGreaterThan(8)
    for (const [step, hex] of grays) {
      const { r, g, b } = parseHex(hex)
      expect(b, `gray.${step} ${hex} 偏冷`).toBeLessThanOrEqual(Math.min(r, g))
      expect(Math.max(r, g, b) - Math.min(r, g, b), `gray.${step} ${hex} 太艳`).toBeLessThanOrEqual(
        8,
      )
    }
  })

  it('没有紫色与蓝紫（色相 230°–330° 禁用），也没有松绿以外的冷色强调', () => {
    for (const [name, hex] of chromatic) {
      const h = hue(parseHex(hex))
      expect(h >= 230 && h <= 330, `${name} ${hex} 色相 ${h.toFixed(0)}°`).toBe(false)
    }
  })

  it('危险色与朱砂色相拉开 ≥18°（两套主题）', () => {
    for (const theme of THEMES) {
      const c = model.color[theme]
      const accent = c['accent.primary']
      const danger = c['status.danger']
      if (!accent || !danger) throw new Error('缺少 accent.primary 或 status.danger')
      expect(hueDistance(hue(accent), hue(danger)), theme).toBeGreaterThanOrEqual(18)
    }
  })

  it('主按钮是墨底白字：button.primary 引用 surface.inverse / text.inverse', () => {
    const bg = model.component.find((t) => t.key === 'button.primary.bg')
    const fg = model.component.find((t) => t.key === 'button.primary.fg')
    expect(bg?.ref).toBe('color.surface.inverse')
    expect(fg?.ref).toBe('color.text.inverse')
  })

  it('朱砂只出现在发布按钮、选中指示等少数组件 token 上', () => {
    // accent.secondary* 是石青（链接），不算朱砂
    const accentUsers = model.component
      .filter(
        (t) => t.ref.startsWith('color.accent.') && !t.ref.startsWith('color.accent.secondary'),
      )
      .map((t) => t.key)
    expect(accentUsers.sort()).toEqual([
      'button.publish.bg',
      'button.publish.fg',
      'button.publish.hoverBg',
      'nav.itemSelectedIndicator',
    ])
  })

  it('朱砂在语义层只给强调、"您在这里"、品牌印面、朱砂标签与第 3 个数据色', () => {
    const allowed = [
      /^accent\.(primary|fill|fillHover|subtle)$/,
      /^map\.youAreHere$/,
      /^brand\.seal$/,
      /^tag\.cinnabar\./,
      /^dataviz\.3$/,
    ]
    for (const theme of THEMES) {
      for (const [key, ref] of Object.entries(model.colorRefs[theme])) {
        if (!ref.includes('primitive.color.cinnabar.')) continue
        expect(
          allowed.some((re) => re.test(key)),
          `${theme} ${key} 用了朱砂`,
        ).toBe(true)
      }
    }
  })

  it('状态色：成功石绿、警告藤黄、危险胭脂、信息石青', () => {
    for (const theme of THEMES) {
      const refs = model.colorRefs[theme]
      expect(refs['status.success']).toContain('malachite')
      expect(refs['status.warning']).toContain('gamboge')
      expect(refs['status.danger']).toContain('rouge')
      expect(refs['status.info']).toContain('azurite')
    }
  })

  it('字重只有 400 / 500', () => {
    expect(Object.values(model.fontWeight).sort()).toEqual([400, 500])
  })

  it('字号阶梯与计划一致，小于 32px 的文字不收紧字距', () => {
    const sizes = new Set(Object.values(model.typography).map((t) => t.fontSize))
    for (const s of [12, 13, 14, 16, 20, 24, 32, 44, 48, 72, 120])
      expect(sizes.has(s), `${s}px`).toBe(true)
    for (const [k, t] of Object.entries(model.typography)) {
      if (t.fontSize < 32) expect(t.letterSpacing, k).toBe(0)
      expect(t.letterSpacing, k).toBeLessThanOrEqual(0)
    }
  })

  it('间距只在 8pt 栅格上，圆角 6/10/14/18（第三轮加圆：控件 10、卡片 14、面板 18）', () => {
    expect(Object.values(model.space)).toEqual([0, 4, 8, 12, 16, 24, 32, 48, 64, 96])
    expect(model.radius).toMatchObject({ tag: 6, control: 10, card: 14, panel: 18 })
  })

  it('阴影：浅色两档且透明度 ≤6%，深色不用阴影', () => {
    expect(Object.keys(model.shadow.light)).toEqual(['sm', 'lg'])
    for (const layers of Object.values(model.shadow.light)) {
      for (const l of layers) expect(l.color.a).toBeLessThanOrEqual(0.06)
    }
    for (const layers of Object.values(model.shadow.dark)) expect(layers).toEqual([])
  })

  it('动效：一条曲线、时长不超过 350ms、编排间隔 40ms 最多 6 项', () => {
    expect(model.motion.easing.standard).toEqual([0.22, 1, 0.36, 1])
    for (const [k, v] of Object.entries(model.motion.duration))
      expect(v, k).toBeLessThanOrEqual(350)
    expect(model.motion.duration.press).toBeGreaterThanOrEqual(120)
    expect(model.motion.duration.hover).toBeLessThanOrEqual(180)
    expect(model.motion.duration.menu).toBeGreaterThanOrEqual(160)
    expect(model.motion.duration.menu).toBeLessThanOrEqual(220)
    expect(model.motion.duration.enter).toBeGreaterThanOrEqual(300)
    expect(model.motion.stagger).toEqual({ interval: 40, maxItems: 6 })
    for (const v of Object.values(model.motion.distance)) {
      expect(v).toBeGreaterThanOrEqual(6)
      expect(v).toBeLessThanOrEqual(12)
    }
    for (const v of Object.values(model.motion.scale)) {
      expect(v).toBeGreaterThanOrEqual(0.97)
      expect(v).toBeLessThanOrEqual(0.98)
    }
  })

  it('断点与触控目标', () => {
    expect(model.breakpoint).toEqual({ tablet: 768, desktop: 1280 })
    expect(model.touchTarget.admin).toBeGreaterThanOrEqual(44)
    expect(model.touchTarget.terminal).toBeGreaterThanOrEqual(64)
  })
})

describe('生成器', () => {
  it('输出是确定的（两次生成完全一致，漂移检查才可靠）', () => {
    const run = () => {
      const m = buildModel(loadSource())
      return [emitCss(m), emitTailwind(m), emitTs(m), emitKotlin(m), emitJson(m)].join('\n')
    }
    expect(run()).toBe(run())
  })
})
