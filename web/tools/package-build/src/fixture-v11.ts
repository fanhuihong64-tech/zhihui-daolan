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

const [input, output] = process.argv.slice(2)
if (!input || !output) throw new Error('用法：fixture-v11.ts <fixture-v1.zip> <输出 zip>')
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
  releaseSeq: 2,
  languages: ['zh-Hans', 'en', 'ja', 'ko'],
  labelPrinted: 'all',
  device: { ...here, headingDeg: 90, orientation: 'portrait' },
  deviceLayers: true,
  generatedAt: '2026-11-08T08:00:00.000Z',
})
writeFileSync(output, writeZip(pkg.entries))
console.log(
  `✓ ${output}：contentHash ${pkg.manifest.contentHash}，${pkg.manifest.files.length} 个文件，设备层 ${pkg.devices} 个`,
)
