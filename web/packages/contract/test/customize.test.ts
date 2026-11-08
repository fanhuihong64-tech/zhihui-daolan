import { contrastRatio } from '@zhijing/core'
import { describe, expect, it } from 'vitest'
import {
  CUSTOMIZE_FIELD_KEYS,
  CUSTOMIZE_TEMPLATES,
  checkBrandColor,
  checkResolved,
  customizeLayers,
  customizePatchSchema,
  diffCustomization,
  PLATFORM_CUSTOMIZATION,
  resolveCustomization,
  terminalCustomizationSchema,
  toPackageTerminal,
  validatePatch,
} from '../src/customize/index.js'
import { packageTerminalConfigSchema } from '../src/package/index.js'

const CATEGORIES = [
  {
    key: 'scenic',
    iconKey: 'ic_poi_scenic',
    names: [
      { lang: 'zh-Hans', text: '景点' },
      { lang: 'en', text: 'Sights' },
    ],
    poiIconKeys: ['ic_poi_scenic'],
  },
  {
    key: 'toilet',
    iconKey: 'ic_poi_toilet',
    names: [
      { lang: 'zh-Hans', text: '厕所' },
      { lang: 'en', text: 'Toilets' },
    ],
    poiIconKeys: ['ic_poi_toilet'],
  },
]
const CTX = { categories: CATEGORIES, languages: ['zh-Hans', 'en'], defaultLanguage: 'zh-Hans' }

describe('终端定制：字段与默认', () => {
  it('平台默认是一份完整、合法的定制', () => {
    expect(terminalCustomizationSchema.safeParse(PLATFORM_CUSTOMIZATION).success).toBe(true)
    expect(Object.keys(PLATFORM_CUSTOMIZATION).sort()).toEqual([...CUSTOMIZE_FIELD_KEYS].sort())
  })

  it('内置模板：竖屏与横屏各至少三种布局组合，覆盖项都合法', () => {
    expect(CUSTOMIZE_TEMPLATES.length).toBeGreaterThanOrEqual(3)
    for (const t of CUSTOMIZE_TEMPLATES) {
      expect(customizePatchSchema.safeParse(t.patch).success, t.id).toBe(true)
      expect(t.patch['layout.portrait'], t.id).toBeDefined()
      expect(t.patch['layout.landscape'], t.id).toBeDefined()
    }
    expect(CUSTOMIZE_TEMPLATES.map((t) => t.id)).toEqual(
      expect.arrayContaining(['map-dark', 'day-light', 'large-access']),
    )
  })
})

describe('终端定制：合并规则（五层覆盖）', () => {
  const layers = customizeLayers({
    templateId: 'day-light',
    project: { 'idle.homeSeconds': 90, 'theme.brandColor': '#2B5F92' },
    groups: [
      { id: '019a0000-0000-7000-8000-000000000002', patch: { 'theme.mode': 'dark' } },
      {
        id: '019a0000-0000-7000-8000-000000000001',
        patch: { 'theme.mode': 'timed', 'idle.attractSeconds': 240 },
      },
    ],
    device: { id: 'dev', patch: { 'idle.homeSeconds': 120 } },
  })

  it('按 模板 → 项目 → 设备组（ID 升序）→ 单台 排序', () => {
    expect(layers.map((l) => `${l.layer}:${l.ref ?? ''}`)).toEqual([
      'template:day-light',
      'project:',
      'group:019a0000-0000-7000-8000-000000000001',
      'group:019a0000-0000-7000-8000-000000000002',
      'device:dev',
    ])
  })

  it('下层覆盖上层，每个值说得清来自哪一层', () => {
    const { values, sources } = resolveCustomization(layers)
    expect(values['theme.mode']).toBe('dark')
    expect(sources['theme.mode']).toEqual({
      layer: 'group',
      ref: '019a0000-0000-7000-8000-000000000002',
    })
    expect(values['idle.homeSeconds']).toBe(120)
    expect(sources['idle.homeSeconds'].layer).toBe('device')
    expect(values['idle.attractSeconds']).toBe(240)
    expect(values['theme.brandColor']).toBe('#2B5F92')
    expect(sources['theme.brandColor'].layer).toBe('project')
    expect(values['layout.portrait']).toBe('map')
    expect(sources['layout.portrait']).toEqual({ layer: 'template', ref: 'day-light' })
    expect(sources['sound.keySound']).toEqual({ layer: 'platform', ref: null })
  })

  it('合并不改输入；没写的层不出现', () => {
    const patch = { modules: PLATFORM_CUSTOMIZATION.modules }
    const { values } = resolveCustomization([{ layer: 'project', patch }])
    values.modules[0] = { key: 'search', enabled: false }
    expect(patch.modules[0]?.enabled).toBe(true)
    expect(customizeLayers({})).toEqual([])
  })

  it('差异对比只列变了的叶子（最后又回到深色的主题不算变化）', () => {
    const a = resolveCustomization([]).values
    const b = resolveCustomization(layers).values
    expect(diffCustomization(a, b).map((c) => c.field)).toEqual([
      'theme.brandColor',
      'idle.homeSeconds',
      'idle.attractSeconds',
    ])
  })
})

describe('终端定制：校验', () => {
  it('品牌色：白字不到 4.5:1 拒收，并给同色相加深后达标的替代色', () => {
    expect(checkBrandColor('#B4412A')).toBeNull()
    const problem = checkBrandColor('#E8A33D')
    expect(problem?.ratio).toBeLessThan(4.5)
    expect(contrastRatio(problem?.suggestion as string, '#FFFFFF')).toBeGreaterThanOrEqual(4.5)
    const { issues } = validatePatch({ 'theme.brandColor': '#E8A33D' })
    expect(issues[0]).toMatchObject({ field: 'theme.brandColor', suggestion: problem?.suggestion })
  })

  it('未登记的键拒收；「您在这里」给出朱砂的原因', () => {
    const { patch, issues } = validatePatch({
      hereColor: '#2B5F92',
      foo: 1,
      'idle.homeSeconds': 90,
    })
    expect(patch).toEqual({ 'idle.homeSeconds': 90 })
    expect(issues.map((i) => i.field)).toEqual(['hereColor', 'foo'])
    expect(issues[0]?.message).toContain('朱砂')
    expect(customizePatchSchema.safeParse({ hereColor: '#000000' }).success).toBe(false)
  })

  it('叶子校验：取值范围、模块要列全', () => {
    const { issues } = validatePatch({
      'idle.homeSeconds': 5,
      modules: [{ key: 'search', enabled: true }],
      'power.on': '25:00',
    })
    expect(issues.map((i) => i.field)).toEqual(['idle.homeSeconds', 'modules', 'power.on'])
  })

  it('跨字段：未启用的语种、默认语言不在可选里、浅深色同一时刻', () => {
    const { values } = resolveCustomization([
      {
        layer: 'project',
        patch: {
          'languages.enabled': ['en', 'ko'],
          'languages.default': 'ja',
          'theme.mode': 'timed',
          'theme.lightFrom': '07:00',
          'theme.darkFrom': '07:00',
        },
      },
    ])
    expect(checkResolved(values, ['zh-Hans', 'en', 'ja']).map((i) => i.field)).toEqual([
      'theme.darkFrom',
      'languages.enabled',
      'languages.default',
    ])
  })
})

describe('终端定制 → 内容包 terminal 块', () => {
  it('平台默认 = 内容包默认的基础字段，并且通过清单校验', () => {
    const t = toPackageTerminal(PLATFORM_CUSTOMIZATION, CTX)
    expect(packageTerminalConfigSchema.safeParse(t).success).toBe(true)
    expect(t).toMatchObject({
      theme: 'dark',
      brandColor: null,
      layoutPortrait: 'map',
      layoutLandscape: 'map',
      modules: {
        search: true,
        categories: true,
        nearby: true,
        routes: false,
        time: true,
        weather: false,
        notices: false,
      },
      attractMode: 'drift',
      attractDriftMs: 50_000,
      idleHomeSeconds: 60,
      idleAttractSeconds: 180,
      themeSchedule: null,
      power: null,
    })
    expect(t.uiLanguages).toBeUndefined()
    expect(t.categories.map((c) => c.key)).toEqual(['scenic', 'toilet'])
  })

  it('时段主题、分类顺序与改名、模块顺序、语言与计划都写进去', () => {
    const { values } = resolveCustomization([
      {
        layer: 'project',
        patch: {
          'theme.mode': 'timed',
          'theme.brandColor': '#2b5f92',
          categories: [
            { key: 'toilet', enabled: true, name: '卫生间' },
            { key: 'scenic', enabled: false, name: null },
          ],
          modules: [...PLATFORM_CUSTOMIZATION.modules].reverse(),
          'languages.enabled': ['en'],
          'power.enabled': true,
          'power.offWeekdays': [1],
        },
      },
    ])
    const t = toPackageTerminal(values, CTX)
    expect(t.theme).toBe('dark')
    expect(t.themeSchedule).toEqual({ lightFrom: '07:00', darkFrom: '18:30' })
    expect(t.brandColor).toBe('#2B5F92')
    expect(t.categories).toEqual([
      {
        ...CATEGORIES[1],
        names: [
          { lang: 'zh-Hans', text: '卫生间' },
          { lang: 'en', text: 'Toilets' },
        ],
      },
    ])
    expect(t.moduleOrder?.[0]).toBe('notices')
    expect(t.uiLanguages).toEqual(['en'])
    expect(t.uiDefaultLanguage).toBe('en')
    expect(t.power).toEqual({ on: '07:30', off: '22:00', offWeekdays: [1] })
    expect(packageTerminalConfigSchema.safeParse(t).success).toBe(true)
  })
})
