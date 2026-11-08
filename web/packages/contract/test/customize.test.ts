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
  effectiveStandby,
  PLATFORM_CUSTOMIZATION,
  resolveCustomization,
  terminalCustomizationSchema,
  toPackageTerminal,
  validatePatch,
} from '../src/customize/index.js'
import { recenterSecondsOf } from '@zhijing/core'
import { IDLE_RECENTER_SECONDS_HINT, packageTerminalConfigSchema } from '../src/package/index.js'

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

describe('终端定制第二版：设备类型 / 设备位层、待机播放', () => {
  const ctx = { categories: CATEGORIES, languages: ['zh-Hans'], defaultLanguage: 'zh-Hans' }
  const img = (id: string, seconds: number | null = 8) => ({
    id,
    kind: 'image' as const,
    mediaId: '0194f3a0-0000-7000-8000-00000000000a',
    poiId: null,
    seconds,
    transition: 'fade' as const,
  })

  it('层级顺序：模板 → 项目 → 设备类型 → 设备组 → 单台（设备位），下层覆盖上层并标明来源', () => {
    const layers = customizeLayers({
      templateId: 'day-light',
      project: { 'theme.fontScale': 'large' },
      deviceType: { id: 'type-guide', patch: { 'theme.fontScale': 'xlarge', 'a11y.voice': true } },
      groups: [{ id: 'g1', patch: { 'a11y.voice': false } }],
      slot: { id: 'slot-1', patch: { 'theme.mode': 'dark' } },
    })
    expect(layers.map((l) => l.layer)).toEqual([
      'template',
      'project',
      'device_type',
      'group',
      'slot',
    ])
    const r = resolveCustomization(layers)
    expect(r.values['theme.fontScale']).toBe('xlarge')
    expect(r.sources['theme.fontScale']).toEqual({ layer: 'device_type', ref: 'type-guide' })
    expect(r.values['a11y.voice']).toBe(false)
    expect(r.sources['a11y.voice'].layer).toBe('group')
    expect(r.values['theme.mode']).toBe('dark')
    expect(r.sources['theme.mode']).toEqual({ layer: 'slot', ref: 'slot-1' })
  })

  it('待机播放项：图片要停留秒数、视频可播完为止、点位要选点位', () => {
    expect(
      validatePatch({ 'standby.playlist': { items: [img('a1b2')], periods: [] } }).issues,
    ).toEqual([])
    const video = { ...img('v123', null), kind: 'video' }
    expect(validatePatch({ 'standby.playlist': { items: [video], periods: [] } }).issues).toEqual(
      [],
    )
    const bad = validatePatch({
      'standby.playlist': {
        items: [img('x123', null), { ...img('p123'), kind: 'poi' }],
        periods: [],
      },
    })
    expect(bad.issues).toHaveLength(1)
    expect(bad.issues[0]?.message).toMatch(/停留几秒|选一个点位/)
  })

  it('开着待机播放但列表为空：跨字段检查提示', () => {
    const values = resolveCustomization(
      customizeLayers({ project: { 'standby.enabled': true } }),
    ).values
    expect(checkResolved(values, ['zh-Hans']).map((i) => i.field)).toContain('standby.playlist')
  })

  it('写进内容包：秒换算成毫秒、时段与星期保留；关着时不出 standby（旧终端照旧）', () => {
    const off = toPackageTerminal(PLATFORM_CUSTOMIZATION, ctx)
    expect(off.standby).toBeUndefined()
    const values = resolveCustomization(
      customizeLayers({
        project: {
          'standby.enabled': true,
          'standby.idleSeconds': 45,
          'standby.playlist': {
            items: [img('a1b2', 10)],
            periods: [
              {
                id: 'night1',
                from: '18:00',
                to: '08:00',
                weekdays: [6, 7],
                items: [{ ...img('v1v1', null), kind: 'video' }],
              },
            ],
          },
        },
      }),
    ).values
    const t = toPackageTerminal(values, ctx)
    expect(t.standby?.idleSeconds).toBe(45)
    expect(t.standby?.items[0]).toMatchObject({ kind: 'image', durationMs: 10_000, poiId: null })
    expect(t.standby?.periods[0]).toMatchObject({ from: '18:00', to: '08:00', weekdays: [6, 7] })
    expect(t.standby?.periods[0]?.items[0]?.durationMs).toBeNull()
    expect(packageTerminalConfigSchema.safeParse(t).success).toBe(true)
  })

  it('单台在上层列表基础上去掉、追加几项；也能整份替换；说明文字与地图回中写进内容包', () => {
    const base = {
      items: [img('aaaa'), img('bbbb'), img('cccc')],
      periods: [
        { id: 'p1p1', from: '18:00', to: '22:00', weekdays: [], items: [img('bbbb'), img('dddd')] },
      ],
    }
    const adjusted = resolveCustomization(
      customizeLayers({
        project: { 'standby.enabled': true, 'standby.playlist': base },
        slot: {
          id: 's1',
          patch: {
            'standby.remove': ['bbbb'],
            'standby.add': [img('eeee')],
            'standby.caption': '测试文本：一号',
          },
        },
      }),
    ).values
    const eff = effectiveStandby(adjusted)
    expect(eff.items.map((i) => i.id)).toEqual(['aaaa', 'cccc', 'eeee'])
    expect(eff.periods[0]?.items.map((i) => i.id)).toEqual(['dddd'])
    const replaced = resolveCustomization(
      customizeLayers({
        project: { 'standby.enabled': true, 'standby.playlist': base },
        slot: { id: 's2', patch: { 'standby.playlist': { items: [img('ffff')], periods: [] } } },
      }),
    ).values
    expect(effectiveStandby(replaced).items.map((i) => i.id)).toEqual(['ffff'])
    const t = toPackageTerminal({ ...adjusted, 'idle.recenterSeconds': 0 }, ctx)
    expect(t.standby?.caption).toBe('测试文本：一号')
    expect(t.attractCaption).toBe('测试文本：一号')
    expect(t.idleRecenterSeconds).toBe(0)
    expect(t.standby?.items).toHaveLength(3)
    expect(packageTerminalConfigSchema.safeParse(t).success).toBe(true)
  })
})

describe('地图自动回中秒数：0（关闭）或 5–600，与终端 recenterSecondsOf 一致', () => {
  const RAW = [0, 1, 4, 5, 15, 600, 601, 3600]
  it('定制项与内容包只收终端照用的值（终端原样执行的值 = 契约接受的值）', () => {
    for (const raw of RAW) {
      const accepted = validatePatch({ 'idle.recenterSeconds': raw }).issues.length === 0
      expect(accepted, String(raw)).toBe(recenterSecondsOf(raw) === raw)
      const t = toPackageTerminal({ ...PLATFORM_CUSTOMIZATION, 'idle.recenterSeconds': 0 }, CTX)
      expect(
        packageTerminalConfigSchema.safeParse({ ...t, idleRecenterSeconds: raw }).success,
        String(raw),
      ).toBe(accepted)
    }
  })
  it('不合法时提示通俗的取值范围', () => {
    for (const raw of [3, 601, 3600]) {
      expect(validatePatch({ 'idle.recenterSeconds': raw }).issues).toEqual([
        { field: 'idle.recenterSeconds', message: `地图自动回中：${IDLE_RECENTER_SECONDS_HINT}` },
      ])
    }
  })
  it('旧数据里超出范围的值打包时按终端规则规整（不让发布失败）', () => {
    for (const raw of RAW) {
      const t = toPackageTerminal({ ...PLATFORM_CUSTOMIZATION, 'idle.recenterSeconds': raw }, CTX)
      expect(t.idleRecenterSeconds).toBe(recenterSecondsOf(raw))
      expect(packageTerminalConfigSchema.safeParse(t).success).toBe(true)
    }
  })
})
