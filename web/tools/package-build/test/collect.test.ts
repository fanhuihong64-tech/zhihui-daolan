/**
 * 内容包 v1.1 收集规则：多语言文本、语种设置与回退、讲解音频（opus / mp3）、图片与视频档位、设备层、差分。
 * 用假的数据库（按 SQL 片段返回固定行）与内存对象存储，不连库；端到端的真实数据见 api 集成测试与 @release e2e。
 * 点位名用中性示例名，音频与图片是测试字节，不是业务数据。
 */
import {
  PACKAGE_FORMAT_REVISION,
  type PackageDevice,
  type PackageManifest,
  type PackagePoi,
  packageDeviceSchema,
  packageManifestSchema,
  packageNoticesSchema,
  packagePhrasebookSchema,
  packagePoisSchema,
  packageRoutesSchema,
} from '@zhijing/contract'
import { deriveSummary, POI_CATEGORY_GROUPS } from '@zhijing/core'
import {
  type CollectOptions,
  collectPackage,
  DEFAULT_CATEGORIES,
  languageChain,
  makeDelta,
  pickAudio,
  pickDeviceLayer,
  pickPhraseAudio,
  pickText,
  planPackageRoute,
  privateKeyFromSeed,
  type Queryable,
  sha256Hex,
} from '@zhijing/pack'
import type { ObjectStorage } from '@zhijing/storage'
import { describe, expect, it } from 'vitest'

const KEY = privateKeyFromSeed(Buffer.alloc(32, 1))
const P = '00000000-0000-7000-8000-000000000001'
const S = '00000000-0000-7000-8000-0000000000a1'
const POI_A = '00000000-0000-7000-8000-0000000000b1'
const POI_B = '00000000-0000-7000-8000-0000000000b2'
const SLOT_1 = '00000000-0000-7000-8000-0000000000c1'
const SLOT_2 = '00000000-0000-7000-8000-0000000000c2'
const DEV_1 = '00000000-0000-7000-8000-0000000000d1'

interface Fixture {
  languages: Array<{
    lang: string
    is_default: boolean
    fallback_lang: string | null
    display_name: string
  }>
  texts: Array<Record<string, string>>
  audio: Array<{
    poi_id: string
    lang: string
    format: 'opus' | 'mp3'
    duration_ms: number
    storage_key: string
  }>
  media: Array<Record<string, unknown>>
  /** v1.4 点位播放设置（poi_playback 行；缺省为空 = 默认设置） */
  playback?: Array<Record<string, unknown>>
  slots: Array<Record<string, unknown>>
  /** v1.2 路网：route_networks / route_nodes / route_edges 三张表的行 */
  networks: Array<Record<string, unknown>>
  nodes: Array<Record<string, unknown>>
  edges: Array<Record<string, unknown>>
  /** v1.3 常用短语库：phrase_categories / phrases / phrase_texts（缺省为空，不出 phrases.json） */
  phraseCategories?: Array<Record<string, unknown>>
  phrases?: Array<Record<string, unknown>>
  phraseTexts?: Array<Record<string, unknown>>
  /** 迁移 0016 项目自定义点位图标（缺省为空，pois.json 不带 icons） */
  poiIcons?: Array<{ icon_key: string; format: 'svg' | 'png'; storage_key: string }>
  /** v1.5 公告：notices 行与 device_groups 行（缺省为空，不出 notices.json、设备层不带 notices） */
  notices?: Array<Record<string, unknown>>
  groups?: Array<Record<string, unknown>>
  /** v1.6 现场求助：assist_settings 的救援电话（缺省为没配过） */
  rescuePhone?: string | null
  objects: Record<string, Buffer>
}

function fixture(): Fixture {
  return {
    languages: [
      { lang: 'zh-Hans', is_default: true, fallback_lang: null, display_name: '简体中文' },
      { lang: 'en', is_default: false, fallback_lang: null, display_name: 'English' },
      { lang: 'ja', is_default: false, fallback_lang: 'en', display_name: '日本語' },
      { lang: 'ko', is_default: false, fallback_lang: 'ja', display_name: '한국어' },
    ],
    texts: [
      text(POI_A, 'zh-Hans', '东门', '入口与售票', '正文：东门。', '讲解稿：欢迎从东门进入。'),
      text(POI_A, 'en', 'East Gate', 'Entrance', 'Body: East Gate.', ''),
      text(POI_A, 'fr', 'Porte Est', '', '', ''),
      text(POI_B, 'zh-Hans', '展厅', '', '正文：展厅。', ''),
    ],
    audio: [
      {
        poi_id: POI_A,
        lang: 'zh-Hans',
        format: 'opus',
        duration_ms: 1000,
        storage_key: 'a/zh.opus',
      },
      { poi_id: POI_A, lang: 'zh-Hans', format: 'mp3', duration_ms: 1000, storage_key: 'a/zh.mp3' },
      { poi_id: POI_A, lang: 'en', format: 'mp3', duration_ms: 1200, storage_key: 'a/en.mp3' },
      // 同一段音频复用在另一个点位：只存一份
      {
        poi_id: POI_B,
        lang: 'zh-Hans',
        format: 'opus',
        duration_ms: 1000,
        storage_key: 'a/zh.opus',
      },
    ],
    media: [
      {
        poi_id: POI_A,
        role: 'cover',
        kind: 'image',
        width: 4000,
        height: 3000,
        duration_ms: null,
        variants: [
          { format: 'webp', width: 320, height: 240, assetId: 'v320' },
          { format: 'webp', width: 960, height: 720, assetId: 'v960' },
          { format: 'webp', width: 1920, height: 1440, assetId: 'v1920' },
          { format: 'avif', width: 320, height: 240, assetId: 'a320' },
        ],
        storage_key: 'm/orig.jpg',
        content_type: 'image/jpeg',
        poster_key: null,
      },
      {
        poi_id: POI_A,
        role: 'video',
        kind: 'video',
        width: 1280,
        height: 720,
        duration_ms: 5000,
        variants: [],
        storage_key: 'm/clip.mp4',
        content_type: 'video/mp4',
        poster_key: 'm/poster.webp',
      },
    ],
    slots: [
      slot(SLOT_1, '入口机', 600, 480, 90, 'portrait', [DEV_1]),
      slot(SLOT_2, '未落位机', null, null, null, 'landscape', []),
    ],
    networks: [{ id: NET, space_id: S, walk_speed: 1.1, accessible_speed: 0.8, stairs_penalty: 3 }],
    // 入口机 → 东门（步道）→ 展厅（台阶）；另有一个挂着不在包里的点位的节点
    nodes: [
      node('n1', 600, 480, null, SLOT_1),
      node('n2', 100, 200, POI_A, null),
      node('n3', 200, 200, POI_B, null),
      node('n4', 300, 260, '00000000-0000-7000-8000-0000000000bf', null),
    ],
    edges: [
      edgeRow('e1', 'n1', 'n2', 'walkway', true, 120.5),
      edgeRow('e2', 'n2', 'n3', 'stairs', false, 30),
      edgeRow('e3', 'n3', 'n4', 'road', true, 40, '08:00', '18:00'),
    ],
    objects: {
      'basemap.pmtiles': Buffer.from('PMTiles-test'),
      'a/zh.opus': Buffer.from('OggS-opus-zh'),
      'a/zh.mp3': Buffer.from('ID3-mp3-zh'),
      'a/en.mp3': Buffer.from('ID3-mp3-en'),
      'm/orig.jpg': Buffer.from('jpeg-original'),
      'm/clip.mp4': Buffer.from('mp4-video'),
      'm/poster.webp': Buffer.from('webp-poster'),
      'k/v320': Buffer.from('webp-320'),
      'k/v960': Buffer.from('webp-960'),
      'k/v1920': Buffer.from('webp-1920'),
      'k/a320': Buffer.from('avif-320'),
    },
  }
}

function text(
  poi: string,
  lang: string,
  title: string,
  summary: string,
  body: string,
  script: string,
) {
  return { id: `${poi}-${lang}`, poi_id: poi, lang, title, summary, body, script }
}

const NET = '00000000-0000-7000-8000-0000000000e1'

function node(id: string, x: number, y: number, poi: string | null, slot: string | null) {
  return { id, network_id: NET, x, y, lng: null, lat: null, poi_id: poi, slot_id: slot }
}

function edgeRow(
  id: string,
  from: string,
  to: string,
  kind: string,
  accessible: boolean,
  lengthM: number | null,
  openFrom: string | null = null,
  openTo: string | null = null,
) {
  return {
    id,
    network_id: NET,
    from_node: from,
    to_node: to,
    kind,
    accessible,
    oneway: false,
    length_m: lengthM,
    open_from: openFrom,
    open_to: openTo,
  }
}

function slot(
  id: string,
  name: string,
  x: number | null,
  y: number | null,
  heading: number | null,
  orientation: string,
  deviceIds: string[],
) {
  return {
    id,
    name,
    space_id: x == null ? null : S,
    x,
    y,
    heading,
    orientation,
    screen: { diagonalInches: 55, bottomHeightMm: 800 },
    device_ids: deviceIds,
  }
}

function fakeDb(f: Fixture): Queryable {
  return {
    async query<R extends object>(sql: string) {
      const rows = (r: unknown[]) => ({ rows: r as R[] })
      if (sql.includes('from projects'))
        return rows([
          { id: P, name: { zh: '示例景区' }, time_zone: 'Asia/Shanghai', languages: ['zh'] },
        ])
      if (sql.includes('from project_languages')) return rows(f.languages)
      if (sql.includes('from spaces s'))
        return rows([
          {
            id: S,
            name: { zh: '主图' },
            georef: null,
            width: 1600,
            height: 900,
            max_level: 2,
            zoom_offset: 10,
            tile_size: 512,
            storage_key: 'basemap.pmtiles',
          },
        ])
      if (sql.includes('from pois'))
        return rows(
          [POI_A, POI_B].map((id, i) => ({
            id,
            space_id: S,
            code: `P${i + 1}`,
            icon_key: i === 0 ? 'ic_poi_scenic' : null,
            x: 100 + i * 100,
            y: 200,
            display_level: 'far',
            name: { zh: i === 0 ? '东门' : '展厅' },
            intro: null,
            aliases: [],
          })),
        )
      if (sql.includes('from poi_texts')) return rows(f.texts)
      if (sql.includes('from audio_assets')) return rows(f.audio)
      if (sql.includes('from poi_media')) return rows(f.media)
      if (sql.includes('from poi_playback')) return rows(f.playback ?? [])
      if (sql.includes('from assets where id = any'))
        return rows(['v320', 'v960', 'v1920', 'a320'].map((id) => ({ id, storage_key: `k/${id}` })))
      if (sql.includes('from device_slots')) return rows(f.slots)
      if (sql.includes('from route_networks')) return rows(f.networks)
      if (sql.includes('from route_nodes')) return rows(f.nodes)
      if (sql.includes('from route_edges')) return rows(f.edges)
      if (sql.includes('from phrase_categories')) return rows(f.phraseCategories ?? [])
      if (sql.includes('from phrases p')) return rows(f.phrases ?? [])
      if (sql.includes('from phrase_texts')) return rows(f.phraseTexts ?? [])
      if (sql.includes('from project_poi_icons')) return rows(f.poiIcons ?? [])
      if (sql.includes('from poi_types')) return rows([])
      if (sql.includes('from notices')) return rows(f.notices ?? [])
      if (sql.includes('from device_groups')) return rows(f.groups ?? [])
      if (sql.includes('from project_brands')) return rows([])
      if (sql.includes('from assist_settings'))
        return rows(f.rescuePhone === undefined ? [] : [{ rescue_phone: f.rescuePhone }])
      throw new Error(`没有模拟的查询：${sql.slice(0, 60)}`)
    },
  }
}

function memoryStorage(objects: Record<string, Buffer>): ObjectStorage {
  return {
    driver: 'fs',
    async get(key: string) {
      const body = objects[key]
      return body
        ? ({ body, contentType: 'application/octet-stream', size: body.length } as never)
        : null
    },
  } as unknown as ObjectStorage
}

const collect = (f: Fixture, extra: Partial<CollectOptions> = {}) =>
  collectPackage(fakeDb(f), memoryStorage(f.objects), {
    projectId: P,
    privateKey: KEY,
    releaseSeq: 1,
    labelPrinted: 'all',
    deviceLayers: true,
    generatedAt: '2026-11-08T00:00:00.000Z',
    ...extra,
  })

const poisOf = (pkg: Awaited<ReturnType<typeof collect>>) =>
  packagePoisSchema.parse(
    JSON.parse(Buffer.from(pkg.entries.find((e) => e.path === 'pois.json')?.data ?? []).toString()),
  ).pois
const fileOf = (pkg: Awaited<ReturnType<typeof collect>>, path: string) =>
  pkg.entries.find((e) => e.path === path)?.data

describe('内容包 v1.1：多语言文本与语种设置', () => {
  it('清单带修订号、语种设置（显示名、逐语种回退），schema 通过', async () => {
    const pkg = await collect(fixture())
    const m = packageManifestSchema.parse(pkg.manifest)
    expect(m.formatVersion).toBe(1)
    expect(m.formatRevision).toBe(PACKAGE_FORMAT_REVISION)
    expect(m.languages).toEqual(['zh-Hans', 'en', 'ja', 'ko'])
    expect(m.defaultLanguage).toBe('zh-Hans')
    expect(m.languageSettings).toEqual([
      { lang: 'zh-Hans', displayName: '简体中文', fallbackLang: null },
      { lang: 'en', displayName: 'English', fallbackLang: null },
      { lang: 'ja', displayName: '日本語', fallbackLang: 'en' },
      { lang: 'ko', displayName: '한국어', fallbackLang: 'ja' },
    ])
  })

  it('点位文本取自已发布的 poi_texts（含讲解稿），未启用的语种不进包', async () => {
    const [a, b] = poisOf(await collect(fixture())) as [PackagePoi, PackagePoi]
    expect(a.texts.map((t) => t.lang)).toEqual(['zh-Hans', 'en'])
    expect(a.texts[0]).toEqual({
      lang: 'zh-Hans',
      title: '东门',
      summary: '入口与售票',
      body: '正文：东门。',
      script: '讲解稿：欢迎从东门进入。',
    })
    expect(a.texts[1]?.script).toBeNull()
    // 简介留空时从介绍自动摘（二期 2C）
    expect(b.texts[0]?.summary).toBe('正文：展厅。')
    expect(a.searchKeys).toEqual(expect.arrayContaining(['dongmen', 'dm', 'eastgate', 'eg']))
  })

  it('服务端自动补的简介按列表口径重摘成开头一两句', async () => {
    const body = '东门在园区北侧。从这里进园最近。往南走五分钟是游客中心。'
    const f = fixture()
    f.texts = [text(POI_A, 'zh-Hans', '东门', deriveSummary(body), body, '')]
    const [a] = poisOf(await collect(f)) as [PackagePoi]
    expect(a.texts[0]?.summary).toBe('东门在园区北侧。从这里进园最近。')
    expect(a.texts[0]?.body).toBe(body)
  })

  it('简介：手写的原样保留；空的从介绍自动摘；介绍也空则 null', async () => {
    const f = fixture()
    f.texts = [
      text(POI_A, 'zh-Hans', '东门', '手写简介', '东门在园区北侧。从这里进园最近。', ''),
      text(POI_A, 'en', 'East Gate', '', 'The gate opens at nine.', ''),
      text(POI_B, 'zh-Hans', '展厅', '', '', ''),
    ]
    const [a, b] = poisOf(await collect(f)) as [PackagePoi, PackagePoi]
    expect(a.texts[0]?.summary).toBe('手写简介')
    expect(a.texts[1]?.summary).toBe('The gate opens at nine.')
    expect(b.texts[0]?.summary).toBeNull()
  })

  it('没选图标的点位按名称配图标（展厅 → 展馆），编号可搜', async () => {
    const [a, b] = poisOf(await collect(fixture())) as [PackagePoi, PackagePoi]
    expect(a.iconKey).toBe('ic_poi_scenic')
    expect(b.iconKey).toBe('ic_poi_exhibition')
    expect(a.searchKeys).toContain('p1')
  })

  it('默认分类与后台分类分组是同一组', () => {
    expect(DEFAULT_CATEGORIES.map((c) => [c.key, c.iconKey, c.poiIconKeys])).toEqual(
      POI_CATEGORY_GROUPS.map((g) => [g.key, g.iconKey, [...g.poiIconKeys]]),
    )
  })

  it('没有 poi_texts 的点位回退到 pois.name（M0 数据照常进包）', async () => {
    const f = fixture()
    f.texts = []
    const [a] = poisOf(await collect(f)) as [PackagePoi]
    expect(a.texts).toEqual([
      { lang: 'zh-Hans', title: '东门', summary: null, body: null, script: null },
    ])
  })

  it('回退链：请求语种 → 逐级回退语种 → 清单回退链 → 默认语种（防环）', async () => {
    const m = (await collect(fixture())).manifest
    expect(languageChain(m, 'ko')).toEqual(['ko', 'ja', 'en', 'zh-Hans'])
    expect(languageChain(m, 'ja')).toEqual(['ja', 'en', 'zh-Hans'])
    expect(languageChain(m, 'zh-Hans')).toEqual(['zh-Hans', 'en'])
    const loop = {
      ...m,
      languageSettings: [
        { lang: 'ja', displayName: 'ja', fallbackLang: 'ko' },
        { lang: 'ko', displayName: 'ko', fallbackLang: 'ja' },
      ],
    }
    expect(languageChain(loop, 'ko')).toEqual(['ko', 'ja', 'en', 'zh-Hans'])
  })
})

describe('内容包 v1.1：讲解音频', () => {
  it('opus 与 mp3 都进包且哈希寻址；同一段音频跨点位只存一份', async () => {
    const pkg = await collect(fixture())
    const [a, b] = poisOf(pkg) as [PackagePoi, PackagePoi]
    const zhOpus = `blobs/${sha256Hex('OggS-opus-zh')}.opus`
    expect(a.audio.map((x) => [x.lang, x.format, x.file])).toEqual([
      ['zh-Hans', 'opus', zhOpus],
      ['zh-Hans', 'mp3', `blobs/${sha256Hex('ID3-mp3-zh')}.mp3`],
      ['en', 'mp3', `blobs/${sha256Hex('ID3-mp3-en')}.mp3`],
    ])
    expect(b.audio[0]?.file).toBe(zhOpus)
    expect(pkg.manifest.files.filter((f) => f.path === zhOpus)).toHaveLength(1)
    expect(pkg.manifest.files.find((f) => f.path === zhOpus)?.role).toBe('audio')
    expect(a.audio[0]?.size).toBe(Buffer.byteLength('OggS-opus-zh'))
  })

  it('终端选 opus、H5 选 mp3；缺首选格式用另一种；缺语种按回退链并标注', async () => {
    const pkg = await collect(fixture())
    const [a] = poisOf(pkg) as [PackagePoi]
    const m = pkg.manifest
    expect(pickAudio(m, a, 'zh-Hans')?.ref.format).toBe('opus')
    expect(pickAudio(m, a, 'zh-Hans', 'h5')?.ref.format).toBe('mp3')
    expect(pickAudio(m, a, 'en')).toMatchObject({
      lang: 'en',
      fallback: false,
      ref: { format: 'mp3' },
    })
    // ko → ja → en：取英文，标注回退
    expect(pickAudio(m, a, 'ko')).toMatchObject({ lang: 'en', fallback: true })
    expect(pickAudio(m, { audio: [] }, 'ko')).toBeNull()
  })

  it('--audio-formats opus：只带 opus', async () => {
    const pkg = await collect(fixture(), { audioFormats: ['opus'] })
    const [a] = poisOf(pkg) as [PackagePoi]
    expect(a.audio.map((x) => x.format)).toEqual(['opus'])
    expect(pkg.manifest.files.some((f) => f.path.endsWith('.mp3'))).toBe(false)
  })
})

describe('内容包 v1.1：图片与视频档位', () => {
  it('standard：1920 宽 WebP + 320 缩略图 + 视频与封面帧', async () => {
    const [a] = poisOf(await collect(fixture())) as [PackagePoi]
    expect(a.images).toHaveLength(1)
    expect(a.images[0]).toMatchObject({
      file: `blobs/${sha256Hex('webp-1920')}.webp`,
      thumbFile: `blobs/${sha256Hex('webp-320')}.webp`,
      width: 1920,
      role: 'cover',
      format: 'webp',
    })
    expect(a.videos?.[0]).toMatchObject({
      file: `blobs/${sha256Hex('mp4-video')}.mp4`,
      posterFile: `blobs/${sha256Hex('webp-poster')}.webp`,
      durationMs: 5000,
      role: 'video',
    })
  })

  it('compact：只带 960 宽 WebP，不带视频；full：原图', async () => {
    const [c] = poisOf(await collect(fixture(), { mediaTier: 'compact' })) as [PackagePoi]
    expect(c.images[0]).toMatchObject({
      file: `blobs/${sha256Hex('webp-960')}.webp`,
      thumbFile: null,
    })
    expect(c.videos).toEqual([])
    const full = await collect(fixture(), { mediaTier: 'full' })
    const [f] = poisOf(full) as [PackagePoi]
    expect(f.images[0]).toMatchObject({
      file: `blobs/${sha256Hex('jpeg-original')}.jpg`,
      format: 'jpg',
    })
    expect(full.manifest.mediaTier).toBe('full')
  })
})

describe('内容包 v1.4：点位图片视频播放编排', () => {
  it('没设置过：按播放顺序出 playback，图片默认 6 秒、视频播完下一项、自动轮播、播视频时暂停讲解', async () => {
    const pkg = await collect(fixture())
    expect(pkg.manifest.formatRevision).toBe(PACKAGE_FORMAT_REVISION)
    const [a, b] = poisOf(pkg) as [PackagePoi, PackagePoi]
    expect(a.playback).toEqual({
      advance: 'auto',
      imageMs: 6000,
      narration: 'pause_narration',
      items: [
        {
          kind: 'image',
          file: `blobs/${sha256Hex('webp-1920')}.webp`,
          durationMs: 6000,
          videoEnd: null,
          captions: [],
        },
        {
          kind: 'video',
          file: `blobs/${sha256Hex('mp4-video')}.mp4`,
          durationMs: 5000,
          videoEnd: 'next',
          muted: false,
          captions: [],
        },
      ],
    })
    // 没有图片视频的点位不出 playback（旧点位的包内容不变）
    expect(b.playback).toBeUndefined()
  })

  it('按 sort 的顺序、每张停留、循环与静音、说明只带启用语种；转好的 H.264 优先；compact 档去掉视频项', async () => {
    const f = fixture()
    const [cover, video] = f.media as [Record<string, unknown>, Record<string, unknown>]
    f.media = [
      {
        ...video,
        video_end: 'loop',
        muted: true,
        caption: { 'zh-Hans': '测试文本：视频', fr: '测试文本：不启用', en: ' ' },
        playback_key: 'm/clip-h264.mp4',
      },
      { ...cover, dwell_ms: 9000, caption: { zh: '测试文本：封面' } },
    ]
    f.objects['m/clip-h264.mp4'] = Buffer.from('mp4-h264')
    f.playback = [{ poi_id: POI_A, advance: 'manual', image_ms: 8000, narration: 'mute_video' }]
    const [a] = poisOf(await collect(f)) as [PackagePoi]
    const h264 = `blobs/${sha256Hex('mp4-h264')}.mp4`
    expect(a.videos?.[0]).toMatchObject({ file: h264, format: 'mp4' })
    expect(a.playback).toEqual({
      advance: 'manual',
      imageMs: 8000,
      narration: 'mute_video',
      items: [
        {
          kind: 'video',
          file: h264,
          durationMs: 5000,
          videoEnd: 'loop',
          muted: true,
          captions: [{ lang: 'zh-Hans', text: '测试文本：视频' }],
        },
        {
          kind: 'image',
          file: `blobs/${sha256Hex('webp-1920')}.webp`,
          durationMs: 9000,
          videoEnd: null,
          captions: [{ lang: 'zh-Hans', text: '测试文本：封面' }],
        },
      ],
    })
    // images[] 仍把封面放第一张（旧终端按 images[0] 当头图）
    expect(a.images[0]?.role).toBe('cover')
    const [c] = poisOf(await collect(f, { mediaTier: 'compact' })) as [PackagePoi]
    expect(c.playback?.items.map((i) => i.kind)).toEqual(['image'])
  })
})

describe('内容包 v1.5：公告', () => {
  const GROUP_1 = '00000000-0000-7000-8000-0000000000b1'
  const N_ALL = '00000000-0000-7000-8000-0000000000f1'
  const N_GROUP = '00000000-0000-7000-8000-0000000000f2'
  const N_SLOT = '00000000-0000-7000-8000-0000000000f3'
  const N_OLD = '00000000-0000-7000-8000-0000000000f4'
  const N_FOREVER = '00000000-0000-7000-8000-0000000000f5'
  const noticeRow = (
    id: string,
    scopeKind: 'all' | 'group' | 'slot',
    extra: Record<string, unknown> = {},
  ) => ({
    id,
    title: { 'zh-Hans': '示例标题', en: 'Sample title', fr: 'Titre' },
    body: { 'zh-Hans': '示例正文', en: 'Sample body' },
    level: 'normal',
    starts_at: '2026-11-01T01:00:00.000Z',
    ends_at: '2026-12-01T01:00:00.000Z',
    scope_kind: scopeKind,
    scope_group_id: scopeKind === 'group' ? GROUP_1 : null,
    scope_slot_id: scopeKind === 'slot' ? SLOT_2 : null,
    ...extra,
  })
  const withNotices = () => {
    const f = fixture()
    f.notices = [
      noticeRow(N_ALL, 'all', { level: 'important' }),
      noticeRow(N_GROUP, 'group'),
      noticeRow(N_SLOT, 'slot'),
      // 一直有效（ends_at 为空）：照常进包，endsAt 为 null
      noticeRow(N_FOREVER, 'all', { ends_at: null }),
      // 已过期超过 30 天（生成时间 2026-11-08）：不进包
      noticeRow(N_OLD, 'all', { ends_at: '2026-09-01T00:00:00.000Z' }),
    ]
    f.groups = [{ id: GROUP_1, device_ids: [DEV_1] }]
    return f
  }

  it('notices.json 装未删除公告（过期 30 天剔除），时间带项目时区偏移，未启用语种不进包', async () => {
    const pkg = await collect(withNotices())
    const parsed = packageNoticesSchema.parse(
      JSON.parse(Buffer.from(fileOf(pkg, 'notices.json') ?? []).toString()),
    )
    expect(parsed.notices.map((n) => n.id)).toEqual([N_ALL, N_GROUP, N_SLOT, N_FOREVER])
    expect(parsed.notices.find((n) => n.id === N_FOREVER)?.endsAt).toBeNull()
    expect(parsed.notices[0]).toMatchObject({
      level: 'important',
      startsAt: '2026-11-01T09:00:00+08:00',
      endsAt: '2026-12-01T09:00:00+08:00',
    })
    expect(parsed.notices[0]?.titles.map((t) => t.lang)).toEqual(['zh-Hans', 'en'])
    expect(pkg.manifest.files.find((f) => f.path === 'notices.json')?.role).toBe('pois')
    expect(pkg.manifest.formatRevision).toBe(PACKAGE_FORMAT_REVISION)
  })

  it('设备层按设备位预过滤：全部 + 所在设备组 + 单个设备位', async () => {
    const pkg = await collect(withNotices())
    const layerOf = (slotId: string) =>
      packageDeviceSchema.parse(
        JSON.parse(Buffer.from(fileOf(pkg, `devices/${slotId}.json`) ?? []).toString()),
      )
    expect(layerOf(SLOT_1).notices?.map((n) => n.id)).toEqual([N_ALL, N_GROUP, N_FOREVER])
    expect(layerOf(SLOT_2).notices?.map((n) => n.id)).toEqual([N_ALL, N_SLOT, N_FOREVER])
  })

  it('没有公告：不出 notices.json，设备层不带 notices（老项目内容哈希不变）', async () => {
    const pkg = await collect(fixture())
    expect(fileOf(pkg, 'notices.json')).toBeUndefined()
    const d1 = packageDeviceSchema.parse(
      JSON.parse(Buffer.from(fileOf(pkg, `devices/${SLOT_1}.json`) ?? []).toString()),
    )
    expect(d1.notices).toBeUndefined()
  })

  it('公告与现场求助同时存在（v1.6）：notices.json、设备层公告与 manifest.assist 都在，清单整体过校验', async () => {
    const pkg = await collect({ ...withNotices(), rescuePhone: '0731-0000000' })
    const m = packageManifestSchema.parse(pkg.manifest)
    expect(m.formatRevision).toBe(PACKAGE_FORMAT_REVISION)
    expect(m.assist).toEqual({ emergencyPhone: '120', rescuePhone: '0731-0000000' })
    const parsed = packageNoticesSchema.parse(
      JSON.parse(Buffer.from(fileOf(pkg, 'notices.json') ?? []).toString()),
    )
    expect(parsed.notices.map((n) => n.id)).toEqual([N_ALL, N_GROUP, N_SLOT, N_FOREVER])
    const d1 = packageDeviceSchema.parse(
      JSON.parse(Buffer.from(fileOf(pkg, `devices/${SLOT_1}.json`) ?? []).toString()),
    )
    expect(d1.notices?.map((n) => n.id)).toEqual([N_ALL, N_GROUP, N_FOREVER])
    // 公告与求助电话互不影响：去掉救援电话只改清单的 assist，公告文件字节不变
    const plain = await collect(withNotices())
    expect(fileOf(plain, 'notices.json')).toEqual(fileOf(pkg, 'notices.json'))
    expect(plain.manifest.assist).toEqual({ emergencyPhone: '120', rescuePhone: null })
  })
})

describe('内容包 v1.1：设备层', () => {
  it('每个设备位一份 devices/<设备位>.json，清单登记，签名覆盖', async () => {
    const pkg = await collect(fixture())
    expect(pkg.manifest.deviceLayers).toEqual([
      { slotId: SLOT_1, file: `devices/${SLOT_1}.json`, deviceIds: [DEV_1] },
      { slotId: SLOT_2, file: `devices/${SLOT_2}.json`, deviceIds: [] },
    ])
    const d1 = packageDeviceSchema.parse(
      JSON.parse(Buffer.from(fileOf(pkg, `devices/${SLOT_1}.json`) ?? []).toString()),
    )
    expect(d1).toMatchObject({
      slotId: SLOT_1,
      hereSpaceId: S,
      hereX: 600,
      hereY: 480,
      headingDeg: 90,
      orientation: 'portrait',
      diagonalInches: 55,
      bottomHeightMm: 800,
    })
    const d2 = JSON.parse(
      Buffer.from(fileOf(pkg, `devices/${SLOT_2}.json`) ?? []).toString(),
    ) as PackageDevice
    expect([d2.hereX, d2.hereY, d2.orientation]).toEqual([null, null, 'landscape'])
    // v1.4：发布时预计算这台设备到每个点位的路线（与终端本地寻路同一规则：入口机 → 展厅要下台阶）
    const toB = d1.routes?.find((r) => r.poiId === POI_B)
    expect(toB).toMatchObject({ reachable: true, hasStairs: true, minutes: 3 })
    expect(toB?.meters).toBeCloseTo(150.5)
    expect(d1.routes?.map((r) => r.poiId).sort()).toEqual([POI_A, POI_B].sort())
    // 没放到地图上的设备位没有「从这里出发」的路线
    expect(d2.routes).toBeUndefined()
    expect(pkg.manifest.files.find((f) => f.path === `devices/${SLOT_1}.json`)?.role).toBe('device')
  })

  it('选用：指令指定的设备位 → 登记了本机的设备位 → 包根 device.json → 无', async () => {
    const m = (await collect(fixture())).manifest
    expect(pickDeviceLayer(m, SLOT_2, DEV_1)).toBe(`devices/${SLOT_2}.json`)
    expect(pickDeviceLayer(m, null, DEV_1)).toBe(`devices/${SLOT_1}.json`)
    expect(pickDeviceLayer(m, 'nope', 'other')).toBeNull()
    const single: Pick<PackageManifest, 'files'> = {
      files: [{ path: 'device.json', sha256: '0'.repeat(64), size: 1, role: 'device' }],
    }
    expect(pickDeviceLayer(single, SLOT_1, DEV_1)).toBe('device.json')
  })

  it('不开设备层时清单不带 deviceLayers（与 v1.0 一样）', async () => {
    const pkg = await collect(fixture(), { deviceLayers: false })
    expect(pkg.manifest.deviceLayers).toBeUndefined()
    expect(pkg.manifest.files.some((f) => f.path.startsWith('devices/'))).toBe(false)
  })
})

describe('内容包 v1.2：路网', () => {
  const routesOf = (pkg: Awaited<ReturnType<typeof collect>>) =>
    packageRoutesSchema.parse(JSON.parse(Buffer.from(fileOf(pkg, 'routes.json') ?? []).toString()))

  it('节点、路段属性、米制长度、点位与设备位挂接都进 routes.json；不在包里的点位去掉挂接', async () => {
    const r = routesOf(await collect(fixture()))
    expect(r.networks).toEqual([
      { spaceId: S, walkSpeed: 1.1, accessibleSpeed: 0.8, stairsPenalty: 3, unit: 'm' },
    ])
    expect(r.nodes.map((n) => [n.id, n.poiId, n.slotId])).toEqual([
      ['n1', null, SLOT_1],
      ['n2', POI_A, null],
      ['n3', POI_B, null],
      ['n4', null, null],
    ])
    expect(r.edges[1]).toEqual({
      id: 'e2',
      from: 'n2',
      to: 'n3',
      path: [100, 200, 200, 200],
      lengthMeters: 30,
      accessible: false,
      kind: 'stairs',
      oneway: false,
      openHours: null,
    })
    expect(r.edges[2]?.openHours).toEqual({ from: '08:00', to: '18:00' })
    // 与终端同一规则寻路：入口机 → 展厅要下台阶（普通模式可走），无障碍模式不可达
    const plan = planPackageRoute(r, S, { slotId: SLOT_1 }, [{ poiId: POI_B }])
    expect(plan.reachable && plan.meters).toBeCloseTo(150.5)
    expect(
      planPackageRoute(r, S, { slotId: SLOT_1 }, [{ poiId: POI_B }], { accessible: true }),
    ).toMatchObject({ reachable: false, reason: 'no_path' })
  })

  it('有一条路段没有米数：整张按像素，不报米数与用时', async () => {
    const f = fixture()
    ;(f.edges[0] as { length_m: number | null }).length_m = null
    const r = routesOf(await collect(f))
    expect(r.networks?.[0]?.unit).toBe('px')
    const plan = planPackageRoute(r, S, { slotId: SLOT_1 }, [{ poiId: POI_A }])
    expect(plan.reachable && plan.meters).toBeNull()
    expect(plan.reachable && plan.seconds).toBeNull()
  })

  it('没有路网：routes.json 为空且 networks 为空数组（终端显示「路网发布后可在这里导航」）', async () => {
    const f = fixture()
    f.networks = []
    expect(routesOf(await collect(f))).toEqual({ nodes: [], edges: [], networks: [] })
  })
})

describe('内容包 v1.1：确定性与差分', () => {
  it('同样的数据两次收集字节相同', async () => {
    const a = await collect(fixture())
    const b = await collect(fixture())
    expect(Buffer.compare(a.manifestBytes, b.manifestBytes)).toBe(0)
  })

  it('只挪一个设备位：差分只带那个设备层（加清单与签名）', async () => {
    const base = await collect(fixture())
    const f = fixture()
    ;(f.slots[0] as { x: number }).x = 640
    const target = await collect(f, { releaseSeq: 2 })
    expect(target.manifest.contentHash).not.toBe(base.manifest.contentHash)
    const { delta, entries } = makeDelta(
      base.manifest,
      target.manifest,
      new Map(target.entries.map((e) => [e.path, e.data])),
    )
    expect(delta.added.map((x) => x.path)).toEqual([`devices/${SLOT_1}.json`])
    expect(entries.map((e) => e.path)).toEqual([
      'delta.json',
      'manifest.json',
      'manifest.sig',
      `devices/${SLOT_1}.json`,
    ])
  })

  it('换一段音频：差分带新音频与 pois.json，旧音频列入删除', async () => {
    const base = await collect(fixture())
    const f = fixture()
    f.objects['a/en2.mp3'] = Buffer.from('ID3-mp3-en-v2')
    ;(f.audio[2] as { storage_key: string }).storage_key = 'a/en2.mp3'
    const target = await collect(f, { releaseSeq: 2 })
    const { delta } = makeDelta(
      base.manifest,
      target.manifest,
      new Map(target.entries.map((e) => [e.path, e.data])),
    )
    expect(delta.added.map((x) => x.path).sort()).toEqual(
      [`blobs/${sha256Hex('ID3-mp3-en-v2')}.mp3`, 'pois.json'].sort(),
    )
    expect(delta.removed).toEqual([`blobs/${sha256Hex('ID3-mp3-en')}.mp3`])
  })
})

describe('内容包 v1.3：常用短语库 phrases.json', () => {
  const C1 = '00000000-0000-7000-8000-0000000000f1'
  const C2 = '00000000-0000-7000-8000-0000000000f2'
  const PH1 = '00000000-0000-7000-8000-0000000000f3'
  const PH2 = '00000000-0000-7000-8000-0000000000f4'
  const withPhrases = (): Fixture => ({
    ...fixture(),
    phraseCategories: [
      { id: C1, key: 'facilities', names: { 'zh-Hans': '设施', en: 'Facilities', fr: 'Services' } },
      { id: C2, key: 'empty', names: { 'zh-Hans': '空分类' } },
    ],
    phrases: [
      { id: PH1, category_id: C1, intent: 'toilet' },
      { id: PH2, category_id: C1, intent: 'no_text' },
    ],
    phraseTexts: [
      phraseText(PH1, 'en', 'Where is the restroom?', 'ready', 'p/en.opus', 'p/en.mp3'),
      phraseText(PH1, 'zh-Hans', '请问洗手间在哪里？', 'ready', 'p/zh.opus', 'p/zh.mp3'),
      phraseText(PH1, 'ja', 'トイレはどこですか？', 'pending', null, null),
      phraseText(PH1, 'fr', 'Où sont les toilettes ?', 'ready', 'p/fr.opus', null),
    ],
    objects: {
      ...fixture().objects,
      'p/zh.opus': Buffer.from('OggS-phrase-zh'),
      'p/zh.mp3': Buffer.from('ID3-phrase-zh'),
      'p/en.opus': Buffer.from('OggS-phrase-en'),
      'p/en.mp3': Buffer.from('ID3-phrase-en'),
      'p/fr.opus': Buffer.from('OggS-phrase-fr'),
    },
  })
  const bookOf = (pkg: Awaited<ReturnType<typeof collect>>) =>
    packagePhrasebookSchema.parse(
      JSON.parse(Buffer.from(fileOf(pkg, 'phrases.json') ?? []).toString()),
    )

  it('没有短语时不出 phrases.json（老项目内容哈希不变），清单修订号为 6（v1.6 起）', async () => {
    const pkg = await collect(fixture())
    expect(pkg.manifest.formatRevision).toBe(PACKAGE_FORMAT_REVISION)
    expect(pkg.manifest.files.some((f) => f.path === 'phrases.json')).toBe(false)
  })

  it('phrases.json 登记为 role = pois（不扩 v1.0 的封闭枚举），音频 role = audio，签名覆盖', async () => {
    const pkg = await collect(withPhrases())
    const file = pkg.manifest.files.find((f) => f.path === 'phrases.json')
    expect(file?.role).toBe('pois')
    const book = bookOf(pkg)
    const audio = book.phrases[0]?.audio ?? []
    for (const a of audio)
      expect(pkg.manifest.files.find((f) => f.path === a.file)?.role).toBe('audio')
    expect(packageManifestSchema.parse(pkg.manifest).files).toHaveLength(pkg.manifest.files.length)
  })

  it('只含启用语种（按项目语种顺序）、只含有文字的短语与有短语的分类；音频只取 ready 的', async () => {
    const book = bookOf(await collect(withPhrases()))
    expect(book.categories.map((c) => c.key)).toEqual(['facilities'])
    expect(book.categories[0]?.names.map((n) => n.lang)).toEqual(['zh-Hans', 'en'])
    expect(book.phrases.map((p) => p.intent)).toEqual(['toilet'])
    const toilet = book.phrases[0]
    expect(toilet?.texts.map((t) => t.lang)).toEqual(['zh-Hans', 'en', 'ja'])
    expect(toilet?.audio.map((a) => `${a.lang}.${a.format}`)).toEqual([
      'zh-Hans.opus',
      'zh-Hans.mp3',
      'en.opus',
      'en.mp3',
    ])
  })

  it('选取：日文有字没音频时不播别的语种；韩文回退到日文文字', async () => {
    const pkg = await collect(withPhrases())
    const toilet = bookOf(pkg).phrases[0]
    if (!toilet) throw new Error('缺短语')
    expect(pickPhraseAudio(pkg.manifest, toilet, 'ja')).toBeNull()
    expect(pickText(pkg.manifest, toilet.texts, 'ko')).toEqual({
      text: 'トイレはどこですか？',
      lang: 'ja',
      fallback: true,
    })
    expect(pickPhraseAudio(pkg.manifest, toilet, 'en', 'h5')?.ref.format).toBe('mp3')
  })

  it('--audio-formats opus：短语音频也只带 opus', async () => {
    const book = bookOf(await collect(withPhrases(), { audioFormats: ['opus'] }))
    expect(book.phrases[0]?.audio.every((a) => a.format === 'opus')).toBe(true)
  })
})

function phraseText(
  phraseId: string,
  lang: string,
  textValue: string,
  status: string,
  opusKey: string | null,
  mp3Key: string | null,
) {
  return {
    phrase_id: phraseId,
    lang,
    text: textValue,
    audio_status: status,
    duration_ms: status === 'ready' ? 900 : null,
    opus_key: opusKey,
    mp3_key: mp3Key,
  }
}

describe('内容包：项目自定义点位图标', () => {
  const SVG = Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M2 2h20v20H2z"/></svg>',
  )
  const PNG = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.from('png-icon'),
  ])
  const withIcons = (): Fixture => ({
    ...fixture(),
    poiIcons: [
      { icon_key: 'ic_poi_food', format: 'svg', storage_key: 'icon/a.svg' },
      { icon_key: 'ic_poi_scenic', format: 'svg', storage_key: 'icon/a.svg' },
      { icon_key: 'ic_poi_toilet', format: 'png', storage_key: 'icon/b.png' },
    ],
    objects: { ...fixture().objects, 'icon/a.svg': SVG, 'icon/b.png': PNG },
  })
  const iconsOf = (pkg: Awaited<ReturnType<typeof collect>>) =>
    packagePoisSchema.parse(JSON.parse(Buffer.from(fileOf(pkg, 'pois.json') ?? []).toString()))
      .icons

  it('没有上传图标时 pois.json 不带 icons（老项目内容哈希不变）', async () => {
    const a = await collect(fixture())
    expect(iconsOf(a)).toBeUndefined()
    const b = await collect({ ...fixture(), poiIcons: [] })
    expect(b.manifest.contentHash).toBe(a.manifest.contentHash)
  })

  it('原件与终端位图按内容哈希去重进 blobs，role = image；PNG 也缩成终端小图', async () => {
    let calls = 0
    const pkg = await collect(withIcons(), {
      rasterizeIcon: async (bytes, format) => {
        calls++
        return Buffer.concat([Buffer.from(`raster-${format}:`), Buffer.from(bytes)])
      },
    })
    const icons = iconsOf(pkg) ?? []
    expect(icons.map((i) => i.iconKey)).toEqual(['ic_poi_food', 'ic_poi_scenic', 'ic_poi_toilet'])
    // 同一张 SVG 给两个图标位只转一次；PNG 也缩成小图
    expect(calls).toBe(2)
    const [food, scenic, toilet] = icons
    expect(food?.file).toBe(`blobs/${sha256Hex(SVG)}.svg`)
    expect(scenic?.file).toBe(food?.file)
    expect(scenic?.rasterFile).toBe(food?.rasterFile)
    expect(food?.rasterFile).toMatch(/^blobs\/[0-9a-f]{64}\.png$/)
    expect(toilet?.format).toBe('png')
    expect(toilet?.rasterFile).toBe(
      `blobs/${sha256Hex(Buffer.concat([Buffer.from('raster-png:'), PNG]))}.png`,
    )
    const paths = pkg.manifest.files.map((f) => f.path)
    expect(paths.filter((p) => p === food?.file)).toHaveLength(1)
    for (const i of icons) {
      expect(pkg.manifest.files.find((f) => f.path === i.file)?.role).toBe('image')
      expect(fileOf(pkg, i.file)).toBeDefined()
    }
  })

  it('没有转换器：PNG 原件当位图、SVG 没有位图；转换出错：rasterFile 为 null，终端回到内置图标，整包照常', async () => {
    const plain = iconsOf(await collect(withIcons())) ?? []
    expect(plain[0]?.rasterFile).toBeNull()
    expect(plain[2]?.rasterFile).toBe(plain[2]?.file)
    const broken = iconsOf(
      await collect(withIcons(), {
        rasterizeIcon: async () => {
          throw new Error('坏图')
        },
      }),
    )
    expect(broken?.[0]?.rasterFile).toBeNull()
  })
})

describe('内容包 v1.6：现场求助电话', () => {
  it('没配过求助设置：assist 带 120，救援电话为 null', async () => {
    const pkg = await collect(fixture())
    const m = packageManifestSchema.parse(pkg.manifest)
    expect(m.formatRevision).toBe(PACKAGE_FORMAT_REVISION)
    expect(m.assist).toEqual({ emergencyPhone: '120', rescuePhone: null })
  })

  it('项目设置了救援电话：随清单下发，签名覆盖', async () => {
    const pkg = await collect({ ...fixture(), rescuePhone: '0731-0000000' })
    const m = packageManifestSchema.parse(pkg.manifest)
    expect(m.assist).toEqual({ emergencyPhone: '120', rescuePhone: '0731-0000000' })
  })
})
