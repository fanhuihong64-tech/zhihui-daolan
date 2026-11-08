import type { DevicePreviewContent } from '@zhijing/contract'
import { describe, expect, it } from 'vitest'
import {
  fitScreen,
  fontCoefficient,
  GuideModel,
  highlightRange,
  idlePhase,
  layoutFor,
  roundMeters,
  routeSteps,
} from '../src/pages/device-preview/model.ts'
import { recenterSecondsOf, shouldRecenter } from '../src/pages/device-preview/recenter.ts'
import { initialSession, isClean, replaceContent } from '../src/pages/device-preview/session.ts'
import fixtureJson from './fixtures/device-preview-content.json' with { type: 'json' }

/**
 * 夹具是本地韶山底图数据集上整理出的草稿内容（3 个「测试文本：……」点位、1 个设备位、连通路网），
 * 去掉了文件清单。规则与安卓 GuideContent / GuideState 对齐。
 */
const fixture = fixtureJson as unknown as DevicePreviewContent
const model = () => new GuideModel(structuredClone(fixture), '/files/')

describe('GuideModel', () => {
  it('读出「您在这里」、语言与定制', () => {
    const m = model()
    expect(m.here).toEqual({ x: fixture.device?.hereX, y: fixture.device?.hereY })
    expect(m.languages).toEqual(['zh-Hans', 'en'])
    expect(m.uiDefaultLanguage).toBe('zh-Hans')
    expect(m.runtime.modules[0]).toBe('search')
    expect(m.hasRoutes).toBe(true)
  })

  it('搜索：首字母、全拼、英文都能命中，标题前缀排在前面', () => {
    const m = model()
    expect(m.search('ylzg', 'zh-Hans')[0]?.title.text).toBe('测试文本：预览展馆')
    expect(m.search('yulanrukou', 'zh-Hans')[0]?.title.text).toBe('测试文本：预览入口')
    expect(m.search('test text', 'en').length).toBeGreaterThanOrEqual(2)
    expect(m.search('', 'zh-Hans')).toEqual([])
  })

  it('标题缺语种时回退并标出实际语种', () => {
    const m = model()
    const poi = m.pois[0]
    if (!poi) throw new Error('夹具没有点位')
    expect(m.title(poi, 'ja').lang).toBe('en')
    expect(m.summary(poi, 'en')?.lang).toBe('zh-Hans')
  })

  it('附近按直线远近排序，方位 8 向', () => {
    const m = model()
    const near = m.nearby()
    expect(near.length).toBe(3)
    expect(near[0]?.pixels).toBeLessThanOrEqual(near[1]?.pixels ?? 0)
    const dir = m.mapDirection(near[0]?.poi as never)
    expect(dir).not.toBeNull()
  })

  it('到这去：从设备位出发可达，有步骤与耗时；无台阶也可达', () => {
    const m = model()
    const hall = m.pois.find((p) => p.texts[0]?.title.includes('展馆'))
    if (!hall) throw new Error('夹具没有展馆')
    const nav = m.plan([hall.id], 'recommended', false)
    expect(nav.start).toEqual({ slotId: fixture.device?.slotId })
    expect(nav.plan.reachable).toBe(true)
    expect(nav.steps.at(-1)?.kind).toBe('arrive')
    expect(nav.ms).toBeGreaterThanOrEqual(0)
    expect(m.plan([hall.id], 'step_free', false).plan.reachable).toBe(true)
  })

  it('没有设备层时起点不在路网上', () => {
    const m = new GuideModel({ ...structuredClone(fixture), device: null }, '/files/')
    const id = m.pois[0]?.id as string
    const nav = m.plan([id], 'recommended', false)
    expect(nav.plan.reachable).toBe(false)
  })

  it('文件地址拼在签名前缀后', () => {
    expect(model().fileUrl('blobs/abc.webp')).toBe('/files/abc.webp')
  })

  it('待机播放读这台设备最终生效的定制：单台覆盖优先，按项目时区挑时段', () => {
    const c = structuredClone(fixture)
    const poiId = c.pois[0]?.id ?? ''
    const item = (file: string, durationMs: number | null, kind: 'image' | 'video' = 'image') => ({
      kind,
      mediaId: 'm',
      poiId: null,
      file,
      posterFile: null,
      durationMs,
      transition: 'fade',
    })
    // 项目通用的待机列表
    c.manifest.terminal = {
      ...c.manifest.terminal,
      standby: { idleSeconds: 60, items: [item('blobs/project.webp', 8000)], periods: [] },
    } as never
    expect(new GuideModel(structuredClone(c), '/f/').standbyAt(0)?.items).toEqual([
      { kind: 'image', url: '/f/project.webp', poster: null, ms: 8000 },
    ])
    // 设备层 devices/<设备位>.json 的单台覆盖：整份配置替换项目的
    const terminal = {
      ...c.manifest.terminal,
      idleRecenterSeconds: 30,
      standby: {
        idleSeconds: 45,
        caption: '测试文本：触摸屏幕看看',
        items: [
          item('blobs/a.mp4', null, 'video'),
          { ...item('', 6000), kind: 'poi', mediaId: null, poiId, file: null },
          item('', 5000), // 缺文件跳过
        ],
        periods: [
          { from: '18:00', to: '06:00', weekdays: [], items: [item('blobs/night.webp', 9000)] },
        ],
      },
    }
    c.device = { ...(c.device as NonNullable<typeof c.device>), terminal } as never
    const m = new GuideModel(c, '/f/')
    const day = Date.UTC(2026, 10, 9, 4, 0) // 北京时间 12:00
    const night = Date.UTC(2026, 10, 9, 14, 30) // 北京时间 22:30，跨午夜时段
    const d = m.standbyAt(day)
    expect(d?.idleSeconds).toBe(45)
    expect(d?.periodLabel).toBeNull()
    expect(d?.items.map((i) => i.kind)).toEqual(['video', 'poi'])
    expect(d?.items[0]).toMatchObject({ url: '/f/a.mp4', ms: 15000 })
    expect(m.standbyAt(night)?.items).toEqual([
      { kind: 'image', url: '/f/night.webp', poster: null, ms: 9000 },
    ])
    expect(m.standbyAt(night)?.periodLabel).toBe('18:00–06:00')
    // 限星期的跨午夜时段：午夜后那段按前一天算（2026-11-09 是周一，周一 22:30 与周二 02:00 命中，周一 02:00 不命中）
    const monNight = structuredClone(c)
    const monTerminal = monNight.device?.terminal as unknown as {
      standby: { periods: { weekdays: number[] }[] }
    }
    for (const p of monTerminal.standby.periods) p.weekdays = [1]
    const mm = new GuideModel(monNight, '/f/')
    expect(mm.standbyAt(night)?.periodLabel).toBe('18:00–06:00')
    expect(mm.standbyAt(Date.UTC(2026, 10, 9, 18, 0))?.periodLabel).toBe('18:00–06:00') // 周二 02:00
    expect(mm.standbyAt(Date.UTC(2026, 10, 8, 18, 0))?.periodLabel).toBeNull() // 周一 02:00
    expect(m.attractCaption()).toBe('测试文本：触摸屏幕看看')
    expect(recenterSecondsOf(m.terminal)).toBe(30)
    expect(model().standbyAt(day)).toBeNull()
  })

  it('项目 Logo：深色主题优先深底版，顶栏与屏保用各自尺寸', () => {
    const c = structuredClone(fixture)
    const logo = (n: string) => ({
      file: `blobs/${n}.png`,
      width: 400,
      height: 100,
      topbarFile: `blobs/${n}-top.png`,
      screensaverFile: `blobs/${n}-ss.png`,
    })
    ;(c.manifest as unknown as { brand: unknown }).brand = {
      logos: {
        horizontalLight: logo('hl'),
        horizontalDark: null,
        squareLight: null,
        squareDark: logo('sd'),
      },
      brandColor: null,
      welcome: [{ lang: 'zh-Hans', text: '测试文本：欢迎' }],
    }
    const m = new GuideModel(c, '/f/')
    expect(m.brandLogo('light', 'topbar')).toBe('/f/hl-top.png')
    expect(m.brandLogo('dark', 'screensaver')).toBe('/f/hl-ss.png')
    expect(m.welcome('en')?.text).toBe('测试文本：欢迎')
    expect(model().brandLogo('light', 'topbar')).toBeNull()
  })
})

describe('规则', () => {
  it('高亮区间：直接包含与首字母', () => {
    expect(highlightRange('GATE A', 'ga', [])).toEqual([0, 1])
    expect(highlightRange('预览展馆', 'zg', ['ylzg'])).toEqual([2, 3])
  })

  it('路线步骤：转角大于 35° 记左右转（y 向下，叉积为正是右转）', () => {
    const plan = {
      reachable: true as const,
      legs: [
        {
          points: [
            [0, 0],
            [100, 0],
            [100, 100],
          ] as [number, number][],
          nodeIds: [],
          edgeIds: [],
          length: 200,
          cost: 200,
          hasStairs: false,
          from: { nodeId: 'a' },
          to: { poiId: 'b' },
          meters: 100,
          seconds: 90,
        },
      ],
      order: [0],
      meters: 100,
      seconds: 90,
      lengthPx: 200,
      hasStairs: false,
      accessible: false,
    }
    const steps = routeSteps(plan, true)
    expect(steps.map((s) => s.kind)).toEqual(['start', 'right', 'arrive'])
    expect(steps[0]?.meters).toBe(50)
  })

  it('屏幕等比缩放：竖屏 1080×1920 放进 540×960', () => {
    const f = fitScreen({ widthPx: 1080, heightPx: 1920 }, 'portrait', { w: 540, h: 960 })
    expect(f).toMatchObject({ w: 1080, h: 1920, u: 0.5 })
    const l = fitScreen({ widthPx: 2160, heightPx: 3840 }, 'landscape', { w: 1920, h: 2000 })
    expect(l.w).toBeCloseTo(1920)
    expect(l.h).toBe(1080)
    expect(layoutFor(1080, 1920)).toBe('portrait')
    expect(layoutFor(1920, 1080)).toBe('landscape')
  })

  it('字号系数按对角线插值并钳制', () => {
    expect(fontCoefficient(null)).toBe(1)
    expect(fontCoefficient(43)).toBe(1)
    expect(fontCoefficient(86)).toBe(0.85)
    expect(fontCoefficient(10)).toBe(1.25)
  })

  it('米数取整与闲置阶段', () => {
    expect(roundMeters(42)).toBe(40)
    expect(roundMeters(147)).toBe(150)
    expect(idlePhase(55_000, 60, 180, false)).toEqual({ kind: 'countdown', left: 5 })
    expect(idlePhase(61_000, 60, 180, false)).toEqual({ kind: 'reset' })
    expect(idlePhase(239_000, 60, 180, true)).toEqual({ kind: 'active' })
    expect(idlePhase(240_000, 60, 180, true)).toEqual({ kind: 'attract' })
  })

  it('自动回中：默认 15 秒，每段闲置只一次', () => {
    expect(recenterSecondsOf(fixture.manifest.terminal)).toBe(15)
    expect(
      recenterSecondsOf({ ...fixture.manifest.terminal, idle: { recenterSeconds: 30 } } as never),
    ).toBe(30)
    expect(
      recenterSecondsOf({ ...fixture.manifest.terminal, idleRecenterSeconds: 0 } as never),
    ).toBe(0)
    expect(
      recenterSecondsOf({ ...fixture.manifest.terminal, idleRecenterSeconds: 2 } as never),
    ).toBe(15)
    expect(shouldRecenter({ seconds: 15, idleMs: 16_000, home: true, alreadyDone: false })).toBe(
      true,
    )
    expect(shouldRecenter({ seconds: 15, idleMs: 16_000, home: true, alreadyDone: true })).toBe(
      false,
    )
    expect(shouldRecenter({ seconds: 15, idleMs: 9_000, home: true, alreadyDone: false })).toBe(
      false,
    )
  })

  it('换内容保留会话，去掉已删的点位', () => {
    const a = model()
    const id = a.pois[0]?.id as string
    const s = { ...initialSession(a), mode: 'detail' as const, selectedId: id, trip: [id] }
    expect(isClean(s, a)).toBe(false)
    const c = structuredClone(fixture)
    c.pois = c.pois.filter((p) => p.id !== id)
    const next = replaceContent(s, a, new GuideModel(c, '/files/'))
    expect(next.selectedId).toBeNull()
    expect(next.mode).toBe('home')
    expect(next.trip).toEqual([])
  })
})
