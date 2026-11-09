/**
 * 生成安卓测试夹具 fixture-v11.zip（内容包 v1.1）：
 *
 *   node --env-file-if-exists=../../.env src/fixture-v11.ts <fixture-v1.zip> <输出 zip>
 *
 * 以 fixture-v1.zip（从端到端测试项目真实生成：底图 = e2e/fixtures/space-basemap.png 切出的 PMTiles，
 * 点位 GATE A / HALL B / VIEW C 是底图上印着的地名）为底，走与发布服务同一个 collectPackage，补上 v1.1 的内容：
 * - 语言设置：简体中文（默认）、English、日本語（缺内容回退英文）、한국어（回退日文）；
 * - 已审核的多语言文本：标题沿用底图地名，简介 / 正文 / 讲解稿是为测试撰写的中性说明文字，不是任何真实场所的资料；
 * - 讲解音频：ffmpeg 生成的测试音调（中文 440 Hz、英文 660 Hz，3 秒），opus 与 mp3 各一份；
 * - 封面图：从测试底图 space-basemap.png 裁出 HALL B 周边，转 WebP（960 宽 + 320 宽缩略图）；
 * - 设备层：设备位「测试园区 1 号屏」（600, 480，朝向 90°，竖屏），另留包根 device.json 给单设备读法。
 * 用开发密钥（web/.env 的 ZJ_PACKAGE_SIGNING_SEED，keyId ef2bfba6b870c56f）签名。
 *
 * 加 `--routes` 生成 v1.2 夹具 fixture-v12.zip（releaseSeq 3）：在上述内容之外带一张路网——
 * 沿底图上印着的那条白色道路取中心线（逐列取白色像素的中点）画出 13 个道路节点，三个点位与设备位各用一段步道接到最近的路上。
 * 测试底图没有配准、也没有比例尺，所以路段都没有米数（unit = px）：终端只显示路线与相对长短，不出米数和步行时间。
 *
 * 再加 `--phrases` 生成 fixture-v13.zip（releaseSeq 4，同时带路网；短语库 v1.3 起有，修订号跟当前契约走，现为 v1.6 / formatRevision 6，
 * 有图片的点位带默认 playback）：带常用短语库 phrases.json，
 * 文字是平台预置的景区常用问答（apps/api 的 PHRASE_PRESETS，中英日韩，不含任何具体景区信息）；
 * 音频复用上面的测试音调：中文 opus + mp3、英文只有 opus，日文与韩文不给音频（终端「对话」页据此显示「请看屏幕」）。
 */
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { PackageDevice, PackagePoi, PackageSpaces } from '@zhijing/contract'
import {
  collectPackage,
  privateKeyFromSeed,
  type Queryable,
  readZip,
  writeZip,
} from '@zhijing/pack'
import type { ObjectStorage } from '@zhijing/storage'
import { PHRASE_PRESETS } from '../../../apps/api/src/modules/phrasebook/presets.ts'

const [input, output, ...flags] = process.argv.slice(2)
if (!input || !output)
  throw new Error('用法：fixture-v11.ts <fixture-v1.zip> <输出 zip> [--routes] [--phrases]')
const withPhrases = flags.includes('--phrases')
const withRoutes = flags.includes('--routes') || withPhrases
const seed = process.env.ZJ_PACKAGE_SIGNING_SEED
if (!seed) throw new Error('缺 ZJ_PACKAGE_SIGNING_SEED')

const base = new Map(readZip(readFileSync(input)).map((e) => [e.path, Buffer.from(e.data)]))
const v1 = (path: string) => JSON.parse((base.get(path) as Buffer).toString())
const manifest = v1('manifest.json')
const spaces = v1('spaces.json') as PackageSpaces
const pois = v1('pois.json').pois as PackagePoi[]
const space = spaces.spaces[0]
if (!space) throw new Error('夹具没有空间')
const byTitle = (t: string) => {
  const p = pois.find((x) => x.texts[0]?.title === t)
  if (!p) throw new Error(`夹具里没有 ${t}`)
  return p
}
const gate = byTitle('GATE A')
const hall = byTitle('HALL B')
const view = byTitle('VIEW C')
const SLOT = '01a1b800-0000-7000-8000-000000000001'

const work = mkdtempSync(join(tmpdir(), 'zj-fixture-'))
const ff = (args: string[]) => {
  const r = spawnSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', ...args])
  if (r.status !== 0) throw new Error(`ffmpeg 失败：${r.stderr}`)
}
const tone = (hz: number, format: 'opus' | 'mp3') => {
  const out = join(work, `tone-${hz}.${format}`)
  const codec =
    format === 'opus' ? ['-c:a', 'libopus', '-b:a', '24k'] : ['-c:a', 'libmp3lame', '-b:a', '48k']
  ff([
    '-f',
    'lavfi',
    '-i',
    `sine=frequency=${hz}:duration=3`,
    '-ac',
    '1',
    ...codec,
    '-fflags',
    '+bitexact',
    out,
  ])
  return readFileSync(out)
}
const basemapPng = join(import.meta.dirname, '../../../apps/admin/e2e/fixtures/space-basemap.png')
const crop = (width: number) => {
  const out = join(work, `cover-${width}.webp`)
  const x = Math.max(0, Math.round(hall.x - 320))
  const y = Math.max(0, Math.round(hall.y - 180))
  ff([
    '-i',
    basemapPng,
    '-vf',
    `crop=640:360:${x}:${y},scale=${width}:-2:flags=lanczos`,
    '-c:v',
    'libwebp',
    '-quality',
    '80',
    out,
  ])
  return readFileSync(out)
}

const objects: Record<string, Buffer> = {
  basemap: base.get(space.basemap.file) as Buffer,
  'zh.opus': tone(440, 'opus'),
  'zh.mp3': tone(440, 'mp3'),
  'en.opus': tone(660, 'opus'),
  'en.mp3': tone(660, 'mp3'),
  'cover-960': crop(960),
  'cover-320': crop(320),
}
rmSync(work, { recursive: true, force: true })

const text = (
  poi: string,
  lang: string,
  title: string,
  summary: string,
  body: string,
  script: string,
) => ({
  id: `${poi}-${lang}`,
  poi_id: poi,
  lang,
  title,
  summary,
  body,
  script,
})
const texts = [
  text(
    hall.id,
    'zh-Hans',
    'HALL B',
    '测试展厅（夹具示例）',
    '这是内容包 v1.1 测试夹具里的示例正文，用来检查详情页的多语言正文显示。\n\n第二段：正文可以有多段，终端按段落排版，过长时在详情栏内滚动。这里的文字是为测试撰写的中性说明，不对应任何真实场所。',
    '这是示例讲解稿，音频为测试音调。',
  ),
  text(
    hall.id,
    'en',
    'HALL B',
    'Test hall (fixture sample)',
    'This is sample body text in the v1.1 test fixture, used to check multilingual detail pages.\n\nSecond paragraph: bodies can have several paragraphs and scroll inside the panel when long. The wording is neutral test copy and does not describe any real place.',
    'This is a sample narration script. The audio is a test tone.',
  ),
  text(
    hall.id,
    'ja',
    'HALL B',
    'テスト展示室（サンプル）',
    'これは v1.1 テスト用フィクスチャのサンプル本文です。実在の場所の説明ではありません。',
    '',
  ),
  text(gate.id, 'zh-Hans', 'GATE A', '测试入口（夹具示例）', '示例正文：入口。', ''),
  text(gate.id, 'en', 'GATE A', 'Test gate (fixture sample)', 'Sample body: entrance.', ''),
  text(view.id, 'zh-Hans', 'VIEW C', '', '', ''),
]
const audio = [
  { poi_id: hall.id, lang: 'zh-Hans', format: 'mp3', duration_ms: 3000, storage_key: 'zh.mp3' },
  { poi_id: hall.id, lang: 'zh-Hans', format: 'opus', duration_ms: 3000, storage_key: 'zh.opus' },
  { poi_id: hall.id, lang: 'en', format: 'mp3', duration_ms: 3000, storage_key: 'en.mp3' },
  { poi_id: hall.id, lang: 'en', format: 'opus', duration_ms: 3000, storage_key: 'en.opus' },
]
const media = [
  {
    poi_id: hall.id,
    role: 'cover',
    kind: 'image',
    width: 960,
    height: 540,
    duration_ms: null,
    variants: [
      { format: 'webp', width: 320, height: 180, assetId: 'cover-320' },
      { format: 'webp', width: 960, height: 540, assetId: 'cover-960' },
    ],
    storage_key: 'cover-960',
    content_type: 'image/webp',
    poster_key: null,
  },
]
const here: PackageDevice = v1('device.json')

/** v1.2 路网（--routes）：道路中心线取自 space-basemap.png 上的白色道路（逐列白色像素中点），入口用步道接到最近的路上 */
const NETWORK = '01a1b801-0000-7000-8000-000000000000'
const nid = (i: number) => `01a1b801-0000-7000-8000-0000000001${String(i).padStart(2, '0')}`
const eid = (i: number) => `01a1b801-0000-7000-8000-0000000002${String(i).padStart(2, '0')}`
const ROAD: Array<[number, number]> = [
  [125, 696],
  [200, 650],
  [300, 595],
  [420, 535],
  [600, 455],
  [750, 393],
  [900, 330],
  [1010, 306],
  [1100, 320],
  [1200, 365],
  [1300, 435],
  [1400, 522],
  [1470, 590],
]
const network = (() => {
  type NodeRow = {
    id: string
    network_id: string
    x: number
    y: number
    lng: null
    lat: null
    poi_id: string | null
    slot_id: string | null
  }
  const nodes: NodeRow[] = []
  const road: string[] = []
  const add = (x: number, y: number, poi: string | null = null, slot: string | null = null) => {
    const id = nid(nodes.length + 1)
    nodes.push({ id, network_id: NETWORK, x, y, lng: null, lat: null, poi_id: poi, slot_id: slot })
    return id
  }
  // 入口挂到最近的道路点：先把路折线上离入口最近的垂足插进道路节点序列
  const entrances = [
    { poi: null, slot: SLOT, x: 600, y: 480 },
    { poi: gate.id, slot: null, x: gate.x, y: gate.y },
    { poi: hall.id, slot: null, x: hall.x, y: hall.y },
    { poi: view.id, slot: null, x: view.x, y: view.y },
  ]
  const inserts: Array<{
    seg: number
    t: number
    x: number
    y: number
    e: (typeof entrances)[number]
  }> = []
  for (const e of entrances) {
    let best = { seg: 0, t: 0, x: 0, y: 0, d: Number.POSITIVE_INFINITY }
    for (let i = 0; i < ROAD.length - 1; i++) {
      const [ax, ay] = ROAD[i] as [number, number]
      const [bx, by] = ROAD[i + 1] as [number, number]
      const dx = bx - ax
      const dy = by - ay
      const t = Math.max(0, Math.min(1, ((e.x - ax) * dx + (e.y - ay) * dy) / (dx * dx + dy * dy)))
      const x = ax + t * dx
      const y = ay + t * dy
      const d = Math.hypot(e.x - x, e.y - y)
      if (d < best.d) best = { seg: i, t, x: Math.round(x), y: Math.round(y), d }
    }
    inserts.push({ seg: best.seg, t: best.t, x: best.x, y: best.y, e })
  }
  const seq: Array<{ x: number; y: number; e?: (typeof entrances)[number] }> = []
  ROAD.forEach(([x, y], i) => {
    seq.push({ x, y })
    for (const ins of inserts.filter((k) => k.seg === i).sort((a, b) => a.t - b.t)) {
      const last = seq[seq.length - 1] as { x: number; y: number; e?: unknown }
      if (Math.hypot(last.x - ins.x, last.y - ins.y) < 4) last.e = ins.e as never
      else seq.push({ x: ins.x, y: ins.y, e: ins.e })
    }
  })
  type EdgeRow = {
    id: string
    network_id: string
    from_node: string
    to_node: string
    kind: string
    accessible: boolean
    oneway: boolean
    length_m: null
    open_from: null
    open_to: null
  }
  const edges: EdgeRow[] = []
  const link = (a: string, b: string, kind: string) =>
    edges.push({
      id: eid(edges.length + 1),
      network_id: NETWORK,
      from_node: a,
      to_node: b,
      kind,
      accessible: true,
      oneway: false,
      length_m: null,
      open_from: null,
      open_to: null,
    })
  for (const p of seq) road.push(add(p.x, p.y))
  for (let i = 1; i < road.length; i++) link(road[i - 1] as string, road[i] as string, 'road')
  seq.forEach((p, i) => {
    if (!p.e) return
    const entrance = add(p.e.x, p.e.y, p.e.poi, p.e.slot)
    link(road[i] as string, entrance, 'walkway')
  })
  return withRoutes ? { nodes, edges } : { nodes: [], edges: [] }
})()

/** v1.3 常用短语库（--phrases）：平台预置问答原样带进来；中文 opus + mp3、英文 opus 用测试音调，日文与韩文没有音频 */
const pid = (i: number) => `01a1b802-0000-7000-8000-${String(i).padStart(12, '0')}`
const phraseRows = (() => {
  const categories: Array<{ id: string; key: string; names: Record<string, string> }> = []
  const phrases: Array<{ id: string; category_id: string; intent: string }> = []
  const texts: Array<{
    phrase_id: string
    lang: string
    text: string
    audio_status: string
    duration_ms: number | null
    opus_key: string | null
    mp3_key: string | null
  }> = []
  if (!withPhrases) return { categories, phrases, texts }
  for (const c of PHRASE_PRESETS) {
    const cid = pid(categories.length + 1)
    categories.push({ id: cid, key: c.key, names: { ...c.names } })
    for (const p of c.phrases) {
      const id = pid(1000 + phrases.length + 1)
      phrases.push({ id, category_id: cid, intent: p.intent })
      for (const [lang, text] of Object.entries(p.texts)) {
        const keys =
          lang === 'zh-Hans'
            ? { opus_key: 'zh.opus', mp3_key: 'zh.mp3' }
            : lang === 'en'
              ? { opus_key: 'en.opus', mp3_key: null }
              : { opus_key: null, mp3_key: null }
        const voiced = keys.opus_key !== null
        texts.push({
          phrase_id: id,
          lang,
          text,
          audio_status: voiced ? 'ready' : 'none',
          duration_ms: voiced ? 3000 : null,
          ...keys,
        })
      }
    }
  }
  return { categories, phrases, texts }
})()

const db: Queryable = {
  async query<R extends object>(sql: string) {
    const rows = (r: unknown[]) => ({ rows: r as R[] })
    if (sql.includes('from projects'))
      return rows([
        {
          id: manifest.projectId,
          name: Object.fromEntries(
            (manifest.projectNames as Array<{ lang: string; text: string }>).map((n) => [
              n.lang,
              n.text,
            ]),
          ),
          time_zone: manifest.timeZone,
          languages: ['zh-Hans', 'en', 'ja', 'ko'],
        },
      ])
    if (sql.includes('from project_languages'))
      return rows([
        { lang: 'zh-Hans', is_default: true, fallback_lang: null, display_name: '简体中文' },
        { lang: 'en', is_default: false, fallback_lang: null, display_name: 'English' },
        { lang: 'ja', is_default: false, fallback_lang: 'en', display_name: '日本語' },
        { lang: 'ko', is_default: false, fallback_lang: 'ja', display_name: '한국어' },
      ])
    if (sql.includes('from spaces s'))
      return rows([
        {
          id: space.id,
          name: Object.fromEntries(space.names.map((n) => [n.lang, n.text])),
          georef: null,
          width: space.basemap.width,
          height: space.basemap.height,
          max_level: space.basemap.maxLevel,
          zoom_offset: space.basemap.zoomOffset,
          tile_size: space.basemap.tileSize,
          storage_key: 'basemap',
        },
      ])
    if (sql.includes('from pois'))
      return rows(
        pois.map((p) => ({
          id: p.id,
          space_id: p.spaceId,
          code: p.code,
          icon_key: p.iconKey,
          x: p.x,
          y: p.y,
          display_level: p.displayLevel,
          name: { 'zh-Hans': p.texts[0]?.title ?? '' },
          intro: null,
          aliases: p.aliases,
        })),
      )
    if (sql.includes('from poi_texts')) return rows(texts)
    if (sql.includes('from audio_assets')) return rows(audio)
    if (sql.includes('from poi_media')) return rows(media)
    if (sql.includes('from poi_playback')) return rows([])
    if (sql.includes('from assets where id = any'))
      return rows(['cover-320', 'cover-960'].map((id) => ({ id, storage_key: id })))
    if (sql.includes('from device_slots'))
      return rows([
        {
          id: SLOT,
          name: here.slotName,
          space_id: space.id,
          x: here.hereX,
          y: here.hereY,
          heading: 90,
          orientation: 'portrait',
          screen: { diagonalInches: 55, bottomHeightMm: 800 },
          device_ids: [],
        },
      ])
    if (sql.includes('from route_networks'))
      return rows(
        withRoutes
          ? [
              {
                id: NETWORK,
                space_id: space.id,
                walk_speed: 1.1,
                accessible_speed: 0.8,
                stairs_penalty: 3,
              },
            ]
          : [],
      )
    if (sql.includes('from phrase_categories')) return rows(phraseRows.categories)
    if (sql.includes('from phrases p')) return rows(phraseRows.phrases)
    if (sql.includes('from phrase_texts')) return rows(phraseRows.texts)
    if (sql.includes('from route_nodes')) return rows(network.nodes)
    if (sql.includes('from route_edges')) return rows(network.edges)
    throw new Error(`夹具没有模拟这条查询：${sql.slice(0, 60)}`)
  },
}
const storage = {
  async get(key: string) {
    const body = objects[key]
    return body ? { body, contentType: 'application/octet-stream', size: body.length } : null
  },
} as unknown as ObjectStorage

const pkg = await collectPackage(db, storage, {
  projectId: manifest.projectId,
  privateKey: privateKeyFromSeed(Buffer.from(seed, 'base64')),
  releaseSeq: withPhrases ? 4 : withRoutes ? 3 : 2,
  languages: ['zh-Hans', 'en', 'ja', 'ko'],
  labelPrinted: 'all',
  device: { ...here, headingDeg: 90, orientation: 'portrait' },
  deviceLayers: true,
  generatedAt: '2026-11-08T08:00:00.000Z',
})
writeFileSync(output, writeZip(pkg.entries))
console.log(
  `✓ ${output}：contentHash ${pkg.manifest.contentHash}，${pkg.manifest.files.length} 个文件，设备层 ${pkg.devices} 个，路网节点 ${network.nodes.length} 个，短语 ${phraseRows.phrases.length} 条`,
)
