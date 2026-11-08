/**
 * 内容包 v1.4 点位图片视频播放编排（docs/终端体验设计.md「点位图片视频播放」、docs/内容包格式.md）。
 *
 * 把一个点位的 playback（v1.4）或旧包里的 images / videos（v1.1–v1.3）展开成终端照着播的一串步骤。
 * 终端（android core/content/PlaybackPlan.kt）逐条照抄，两边用测试向量 poi-playback-v14.json 对拍。
 *
 * 规则：
 * 1. 有 playback 用它的顺序；没有（旧包）时按 images（封面在前）→ videos，图片每张 6 秒、视频播完下一项、自动轮播、播视频时暂停讲解。
 * 2. items 里指向包里不存在的文件的项丢掉（compact 档不带视频时，视频项就这样消失）。
 * 3. 图片停留：项自己的 durationMs → playback.imageMs → 6000。视频时长：项自己的 → videos[] 里的 → 未知（null）。
 * 4. 往下走的方式：手动翻页一律 manual；自动轮播时图片 timer、视频 video_end，视频设了循环就 loop（停在这一段）。
 * 5. 声音：视频静音 → 视频不出声、讲解不受影响；否则 pause_narration → 播这段视频时暂停讲解；
 *    mute_video → 讲解照常，讲解在播时视频静音（讲完再出声）。
 * 6. 说明：按语种回退链取（与点位文字同一规则），都没有为 null。
 * 7. 总时长：每项时长之和（循环视频按一遍算）；有任何一项时长未知则为 null。
 */

import type { PackagePoi, PackageText } from '@zhijing/contract'
import { type ChainSource, pickText } from './select.ts'

export const DEFAULT_IMAGE_MS = 6000

export type PlaybackAdvance = 'timer' | 'video_end' | 'loop' | 'manual'

export interface PlaybackStep {
  kind: 'image' | 'video'
  file: string
  /** 视频封面帧（加载前先显示）；图片为 null */
  posterFile: string | null
  /** 这一步播多久（毫秒）；视频时长未知为 null */
  durationMs: number | null
  advance: PlaybackAdvance
  /** 视频本身静音 */
  muted: boolean
  /** 播这段视频时暂停讲解 */
  pauseNarration: boolean
  /** 讲解在播时这段视频静音 */
  muteWhileNarrating: boolean
  caption: string | null
}

export interface PlaybackPlan {
  mode: 'auto' | 'manual'
  steps: PlaybackStep[]
  totalMs: number | null
}

type PoiMedia = Pick<PackagePoi, 'images' | 'videos' | 'playback'>

export function playbackPlan(source: ChainSource, poi: PoiMedia, lang: string): PlaybackPlan {
  const images = new Map(poi.images.map((r) => [r.file, r]))
  const videos = new Map((poi.videos ?? []).map((r) => [r.file, r]))
  const pb = poi.playback
  const mode = pb?.advance ?? 'auto'
  const narration = pb?.narration ?? 'pause_narration'
  const imageMs = pb?.imageMs ?? DEFAULT_IMAGE_MS
  type Item = {
    kind: 'image' | 'video'
    file: string
    durationMs: number | null
    videoEnd: 'next' | 'loop'
    muted: boolean
    captions: readonly PackageText[]
  }
  const items: Item[] = pb
    ? pb.items.map((i) => ({
        kind: i.kind,
        file: i.file,
        durationMs: i.durationMs,
        videoEnd: i.videoEnd ?? 'next',
        muted: i.muted ?? false,
        captions: i.captions ?? [],
      }))
    : [
        ...poi.images.map((r) => ({
          kind: 'image' as const,
          file: r.file,
          durationMs: null,
          videoEnd: 'next' as const,
          muted: false,
          captions: [],
        })),
        ...(poi.videos ?? []).map((r) => ({
          kind: 'video' as const,
          file: r.file,
          durationMs: null,
          videoEnd: 'next' as const,
          muted: false,
          captions: [],
        })),
      ]
  const steps: PlaybackStep[] = []
  for (const item of items) {
    if (item.kind === 'image') {
      if (!images.has(item.file)) continue
      steps.push({
        kind: 'image',
        file: item.file,
        posterFile: null,
        durationMs: item.durationMs ?? imageMs,
        advance: mode === 'manual' ? 'manual' : 'timer',
        muted: true,
        pauseNarration: false,
        muteWhileNarrating: false,
        caption: pickText(source, item.captions, lang)?.text ?? null,
      })
    } else {
      const ref = videos.get(item.file)
      if (!ref) continue
      steps.push({
        kind: 'video',
        file: item.file,
        posterFile: ref.posterFile ?? null,
        durationMs: item.durationMs ?? ref.durationMs ?? null,
        advance: mode === 'manual' ? 'manual' : item.videoEnd === 'loop' ? 'loop' : 'video_end',
        muted: item.muted,
        pauseNarration: !item.muted && narration === 'pause_narration',
        muteWhileNarrating: !item.muted && narration === 'mute_video',
        caption: pickText(source, item.captions, lang)?.text ?? null,
      })
    }
  }
  const totalMs = steps.every((s) => s.durationMs != null)
    ? steps.reduce((n, s) => n + (s.durationMs as number), 0)
    : null
  return { mode, steps, totalMs }
}
