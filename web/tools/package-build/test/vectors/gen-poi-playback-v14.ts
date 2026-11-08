/**
 * 重新生成 poi-playback-v14.json（改了 @zhijing/pack playback.ts 的规则后跑一次，再复制到 android/core/src/test/resources/）：
 *   cd web/tools/package-build && node test/vectors/gen-poi-playback-v14.ts test/vectors/poi-playback-v14.json
 * 生成后 pnpm exec biome format --write 这个 json（仓库里是 biome 排版过的字节），人工核对 cases 里每一步，再提交。
 */
import { writeFileSync } from 'node:fs'
import { packagePoiSchema } from '@zhijing/contract'
import { playbackPlan } from '@zhijing/pack'

const manifest = {
  defaultLanguage: 'zh-Hans',
  fallbackLanguages: ['en', 'zh-Hans'],
  languageSettings: [
    { lang: 'zh-Hans', displayName: '简体中文', fallbackLang: null },
    { lang: 'en', displayName: 'English', fallbackLang: null },
    { lang: 'ja', displayName: '日本語', fallbackLang: 'en' },
  ],
}
const h = (c: string) => c.repeat(64)
const img = (c: string, role: 'cover' | 'gallery') => ({
  lang: null,
  file: `blobs/${h(c)}.webp`,
  sha256: h(c),
  durationMs: null,
  format: 'webp',
  size: 100,
  width: 1920,
  height: 1080,
  role,
  thumbFile: null,
  posterFile: null,
})
const vid = (c: string, durationMs: number | null) => ({
  lang: null,
  file: `blobs/${h(c)}.mp4`,
  sha256: h(c),
  durationMs,
  format: 'mp4',
  size: 1000,
  width: 1920,
  height: 1080,
  role: 'video',
  thumbFile: `blobs/${h('f')}.webp`,
  posterFile: `blobs/${h('f')}.webp`,
})
const base = (id: string) => ({
  id,
  spaceId: 's1',
  code: null,
  iconKey: 'ic_poi_scenic',
  x: 1,
  y: 2,
  displayLevel: 'far',
  labelPrinted: false,
  texts: [{ lang: 'zh-Hans', title: '测试文本：点位', summary: null, body: null }],
  aliases: [],
  searchKeys: [],
  openHours: [],
  audio: [],
})
const pois = [
  // v1.4：手排顺序（视频在前）、单张停留、循环、静音、说明
  {
    ...base('p-v14'),
    images: [img('a', 'cover'), img('b', 'gallery')],
    videos: [vid('c', 4000)],
    playback: {
      advance: 'auto',
      imageMs: 8000,
      narration: 'pause_narration',
      items: [
        {
          kind: 'video',
          file: `blobs/${h('c')}.mp4`,
          durationMs: 4000,
          videoEnd: 'next',
          muted: false,
          captions: [
            { lang: 'zh-Hans', text: '测试文本：视频' },
            { lang: 'en', text: 'Test text: video' },
          ],
        },
        {
          kind: 'image',
          file: `blobs/${h('b')}.webp`,
          durationMs: 9000,
          videoEnd: null,
          captions: [],
        },
        {
          kind: 'image',
          file: `blobs/${h('a')}.webp`,
          durationMs: null,
          videoEnd: null,
          captions: [{ lang: 'zh-Hans', text: '测试文本：封面' }],
        },
      ],
    },
  },
  // 讲解时视频静音 + 循环视频 + 手动翻页
  {
    ...base('p-manual'),
    images: [img('a', 'cover')],
    videos: [vid('c', null)],
    playback: {
      advance: 'manual',
      imageMs: 6000,
      narration: 'mute_video',
      items: [
        {
          kind: 'image',
          file: `blobs/${h('a')}.webp`,
          durationMs: 6000,
          videoEnd: null,
          captions: [],
        },
        {
          kind: 'video',
          file: `blobs/${h('c')}.mp4`,
          durationMs: null,
          videoEnd: 'loop',
          muted: false,
          captions: [],
        },
      ],
    },
  },
  // 自动轮播里的循环视频、静音视频（讲解不受影响）
  {
    ...base('p-loop'),
    images: [],
    videos: [vid('c', 3000), vid('d', 2000)],
    playback: {
      advance: 'auto',
      imageMs: 6000,
      narration: 'mute_video',
      items: [
        {
          kind: 'video',
          file: `blobs/${h('c')}.mp4`,
          durationMs: 3000,
          videoEnd: 'loop',
          muted: false,
          captions: [],
        },
        {
          kind: 'video',
          file: `blobs/${h('d')}.mp4`,
          durationMs: 2000,
          videoEnd: 'next',
          muted: true,
          captions: [],
        },
      ],
    },
  },
  // compact 档：playback 里的视频文件不在包里 → 去掉
  {
    ...base('p-compact'),
    images: [img('a', 'cover')],
    videos: [],
    playback: {
      advance: 'auto',
      imageMs: 5000,
      narration: 'pause_narration',
      items: [
        {
          kind: 'video',
          file: `blobs/${h('c')}.mp4`,
          durationMs: 4000,
          videoEnd: 'next',
          muted: false,
          captions: [],
        },
        {
          kind: 'image',
          file: `blobs/${h('a')}.webp`,
          durationMs: null,
          videoEnd: null,
          captions: [],
        },
      ],
    },
  },
  // 旧包（v1.1–v1.3）：没有 playback → 图片（封面在前）6 秒一张、再播视频
  {
    ...base('p-legacy'),
    images: [img('a', 'cover'), img('b', 'gallery')],
    videos: [vid('c', 4000)],
  },
  // 旧包、视频片长未知 → 总时长未知
  { ...base('p-legacy-unknown'), images: [], videos: [vid('c', null)] },
  // 没有图片视频
  { ...base('p-empty'), images: [], videos: [] },
].map((p) => packagePoiSchema.parse(p))

const cases = pois.flatMap((poi) =>
  ['zh-Hans', 'ja'].map((lang) => ({
    poiId: poi.id,
    lang,
    plan: playbackPlan(manifest, poi, lang),
  })),
)
const out = {
  description:
    '内容包 v1.4 点位图片视频播放编排：PackagePoi.playback（或旧包的 images / videos）展开成终端照着播的步骤。Node（@zhijing/pack playback.ts）与 Kotlin（PlaybackPlan）各自重算比对；两端是同一份字节。',
  manifest,
  pois,
  cases,
}
writeFileSync(process.argv[2] as string, `${JSON.stringify(out, null, 2)}\n`)
