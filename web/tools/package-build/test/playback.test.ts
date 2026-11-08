/**
 * 内容包 v1.4 点位图片视频播放编排：测试向量 vectors/poi-playback-v14.json（与
 * android/core/src/test/resources/poi-playback-v14.json 同一份字节，Kotlin 侧 PlaybackPlanTest 读那份）。
 */
import { readFileSync } from 'node:fs'
import { type PackagePoi, packagePoiSchema } from '@zhijing/contract'
import { type ChainSource, type PlaybackPlan, playbackPlan } from '@zhijing/pack'
import { describe, expect, it } from 'vitest'

const raw = readFileSync(new URL('./vectors/poi-playback-v14.json', import.meta.url))
const vec = JSON.parse(raw.toString('utf8')) as {
  manifest: ChainSource
  pois: unknown[]
  cases: Array<{ poiId: string; lang: string; plan: PlaybackPlan }>
}
const pois = new Map(
  vec.pois.map((p) => {
    const poi = packagePoiSchema.parse(p) as PackagePoi
    return [poi.id, poi]
  }),
)

describe('点位图片视频播放编排测试向量（v1.4，Node ↔ Kotlin 对拍）', () => {
  it('向量里的点位符合契约，Android 那份字节相同', () => {
    const android = readFileSync(
      new URL('../../../../android/core/src/test/resources/poi-playback-v14.json', import.meta.url),
    )
    expect(android.equals(raw)).toBe(true)
    expect(pois.size).toBe(7)
  })

  it.each(vec.cases)('$poiId / $lang', (c) => {
    expect(playbackPlan(vec.manifest, pois.get(c.poiId) as PackagePoi, c.lang)).toEqual(c.plan)
  })

  it('旧终端照常读：去掉 playback 的点位仍符合契约', () => {
    for (const poi of pois.values()) {
      const { playback: _, ...legacy } = poi
      expect(packagePoiSchema.safeParse(legacy).success).toBe(true)
    }
  })
})
